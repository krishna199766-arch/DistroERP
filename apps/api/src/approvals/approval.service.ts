import { BadRequestException, Body, ConflictException, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { PermissionsService } from '../auth/permissions.service';
import { CurrentUser, SessionUser } from '../auth/auth.types';

const MENU = 'tools.approvals';
type Db = Prisma.TransactionClient | PrismaService;
export type ApprovalKind = 'SALE' | 'PAYMENT' | 'PURCHASE_ORDER';
export const KIND_LABEL: Record<string, string> = { SALE: 'Sales bill', PAYMENT: 'Payment', PURCHASE_ORDER: 'Purchase order' };

/**
 * Owner approvals (module 35). A document that breaks a rule set to "ask the owner" (credit limit, discount above the
 * allowed %, a large payment or purchase order) is not refused: an approval request is raised and the save answers
 * APPROVAL_NEEDED. The owner approves or rejects it (from the phone); saving again with the approval goes through.
 * An approval fits only the exact thing asked (same party, amount and lines) and is used once.
 */
@Injectable()
export class ApprovalService {
  constructor(private readonly prisma: PrismaService, private readonly permissions: PermissionsService, private readonly audit: AuditService) {}

  /**
   * Returns the approval to use when one fits, or raises a request (or points at the pending one) and throws
   * APPROVAL_NEEDED / APPROVAL_PENDING with its id.
   */
  async check(user: SessionUser, kind: ApprovalKind, fingerprint: string, info: { title: string; detail: string; amount: number }, approvalId?: number | null): Promise<number> {
    const base = { companyId: user.companyId, kind, fingerprint };
    if (approvalId) {
      const a = await this.prisma.approvalRequest.findFirst({ where: { id: Number(approvalId), companyId: user.companyId } });
      if (a && a.kind === kind && a.fingerprint === fingerprint) {
        if (a.status === 'APPROVED') return a.id;
        if (a.status === 'REJECTED') throw new BadRequestException(`The owner rejected this${a.decisionNote ? `: ${a.decisionNote}` : '.'} Change the ${KIND_LABEL[kind].toLowerCase()} and save again.`);
        if (a.status === 'PENDING') throw new ConflictException({ code: 'APPROVAL_PENDING', requestId: a.id, message: `Still waiting for the owner to approve request #${a.id}.` });
      }
    }
    // Same thing already asked: use it if approved, wait if pending.
    const open = await this.prisma.approvalRequest.findFirst({ where: { ...base, status: { in: ['PENDING', 'APPROVED'] } }, orderBy: { id: 'desc' } });
    if (open?.status === 'APPROVED') return open.id;
    if (open) throw new ConflictException({ code: 'APPROVAL_PENDING', requestId: open.id, message: `Waiting for the owner to approve request #${open.id}: ${open.title}.` });
    const r = await this.prisma.approvalRequest.create({
      data: { ...base, title: info.title, detail: info.detail, amount: new Prisma.Decimal(Math.round(info.amount * 100) / 100), requestedBy: user.userId },
    });
    await this.audit.log(user, 'Approval', String(r.id), 'REQUEST', undefined, { kind, title: info.title });
    throw new ConflictException({ code: 'APPROVAL_NEEDED', requestId: r.id, message: `${info.title}. Sent to the owner for approval (request #${r.id}); save again once it is approved.` });
  }

  async markUsed(db: Db, id: number, ref: string) {
    await db.approvalRequest.update({ where: { id }, data: { status: 'USED', usedAt: new Date(), usedRef: ref } });
  }

  async list(user: SessionUser, status?: string) {
    const canDecide = await this.can(user);
    const rows = await this.prisma.approvalRequest.findMany({
      where: { companyId: user.companyId, ...(status && status !== 'ALL' ? { status } : {}), ...(canDecide ? {} : { requestedBy: user.userId }) },
      orderBy: [{ status: 'asc' }, { requestedAt: 'desc' }],
      take: 300,
    });
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => [r.requestedBy, r.decidedBy ?? 0]))] } }, select: { id: true, fullName: true } });
    const name = (id: number | null) => users.find((u) => u.id === id)?.fullName ?? '';
    return {
      canDecide,
      rows: rows.map((r) => ({ ...r, amount: Number(r.amount), kindLabel: KIND_LABEL[r.kind] ?? r.kind, requestedByName: name(r.requestedBy), decidedByName: name(r.decidedBy) })),
    };
  }

  async get(user: SessionUser, id: number) {
    const r = await this.prisma.approvalRequest.findFirst({ where: { id, companyId: user.companyId } });
    if (!r) throw new NotFoundException('Request not found');
    if (r.requestedBy !== user.userId && !(await this.can(user))) throw new NotFoundException('Request not found');
    return { id: r.id, status: r.status, kind: r.kind, title: r.title, decisionNote: r.decisionNote, decidedAt: r.decidedAt };
  }

  private async can(user: SessionUser) {
    try {
      await this.permissions.require(user, MENU, 'edit');
      return true;
    } catch {
      return false;
    }
  }

  async pendingCount(user: SessionUser) {
    if (!(await this.can(user))) return { canDecide: false, pending: 0 };
    return { canDecide: true, pending: await this.prisma.approvalRequest.count({ where: { companyId: user.companyId, status: 'PENDING' } }) };
  }

  async decide(user: SessionUser, id: number, approve: boolean, note?: string) {
    await this.permissions.require(user, MENU, 'edit');
    const r = await this.prisma.approvalRequest.findFirst({ where: { id, companyId: user.companyId } });
    if (!r) throw new NotFoundException('Request not found');
    if (r.status !== 'PENDING') throw new BadRequestException(`Request #${id} is already ${r.status.toLowerCase()}.`);
    if (r.requestedBy === user.userId && !user.isSystemRole) throw new BadRequestException('You cannot approve your own request.');
    if (!approve && !note?.trim()) throw new BadRequestException('Say why it is rejected, so the counter can tell the customer.');
    const row = await this.prisma.approvalRequest.update({
      where: { id },
      data: { status: approve ? 'APPROVED' : 'REJECTED', decidedBy: user.userId, decidedAt: new Date(), decisionNote: note?.trim() || null },
    });
    await this.audit.log(user, 'Approval', String(id), approve ? 'APPROVE' : 'REJECT', { status: 'PENDING' }, { status: row.status, note: row.decisionNote });
    return row;
  }
}

@Controller('approvals')
export class ApprovalController {
  constructor(private readonly approvals: ApprovalService) {}

  @Get()
  list(@CurrentUser() user: SessionUser, @Query('status') status?: string) {
    return this.approvals.list(user, status);
  }

  @Get('count')
  count(@CurrentUser() user: SessionUser) {
    return this.approvals.pendingCount(user);
  }

  @Get(':id')
  get(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.approvals.get(user, id);
  }

  @Post(':id/approve')
  approve(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: { note?: string }) {
    return this.approvals.decide(user, id, true, body?.note);
  }

  @Post(':id/reject')
  reject(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: { note?: string }) {
    return this.approvals.decide(user, id, false, body?.note);
  }
}
