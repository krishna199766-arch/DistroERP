import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { PermissionsService } from '../auth/permissions.service';
import { CurrentUser, SessionUser } from '../auth/auth.types';
import { VoucherService } from '../accounts/voucher.service';

const MENU = 'master.loyalty';
const REDEEM_MENU = 'accounts.loyalty';
const D = (n: number | string) => new Prisma.Decimal(String(n));
const n = (v: unknown) => Number(v ?? 0);
const r2 = (x: number) => Math.round(x * 100) / 100;
const day = (s?: string | null) => {
  if (!s) return null;
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
};
const todayUtc = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
};
export interface Slab { from: number; pointsPer100: number }

/** Points for a bill: the rate of the highest slab the bill amount reaches, per ₹ 100. */
export function pointsFor(slabs: Slab[], amount: number) {
  const s = [...slabs].sort((a, b) => b.from - a.from).find((x) => amount >= x.from);
  return s ? r2((amount / 100) * s.pointsPer100) : 0;
}

/**
 * Loyalty programme (module 30): customers with a card earn points on every saved bill (by amount slabs),
 * redeem them as a discount (a credit note on their account) or for a gift, and unused points lapse after the
 * expiry period. Points earned on a bill follow the bill: changed or cancelled bills re-work them.
 */
@Injectable()
export class LoyaltyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
    private readonly vouchers: VoucherService,
  ) {}

  async program(user: SessionUser) {
    await this.permissions.require(user, MENU, 'view');
    const p = await this.prisma.loyaltyProgram.findUnique({ where: { companyId: user.companyId } });
    return p ?? { companyId: user.companyId, name: 'Loyalty points', slabs: [{ from: 0, pointsPer100: 1 }], pointValue: '0.25', minRedeemPoints: 100, expiryDays: 365, isActive: false, isNew: true };
  }

  async saveProgram(user: SessionUser, input: { name?: string; slabs?: Slab[]; pointValue?: number | string; minRedeemPoints?: number | string; expiryDays?: number | string; isActive?: boolean }) {
    await this.permissions.require(user, MENU, 'edit');
    const errors: string[] = [];
    const slabs = (input?.slabs ?? []).map((s) => ({ from: n(s.from), pointsPer100: n(s.pointsPer100) })).sort((a, b) => a.from - b.from);
    if (!slabs.length) errors.push('Add at least one slab (from ₹ 0).');
    if (slabs.some((s) => s.from < 0 || s.pointsPer100 < 0 || !Number.isFinite(s.from) || !Number.isFinite(s.pointsPer100))) errors.push('Slab amounts and points cannot be negative.');
    if (new Set(slabs.map((s) => s.from)).size !== slabs.length) errors.push('Two slabs start at the same amount.');
    const pointValue = n(input?.pointValue);
    if (!(pointValue > 0)) errors.push('Value of a point must be more than 0.');
    const minRedeem = Math.round(n(input?.minRedeemPoints));
    const expiry = Math.round(n(input?.expiryDays));
    if (minRedeem < 0 || expiry < 0) errors.push('Minimum points and expiry days cannot be negative.');
    if (errors.length) throw new BadRequestException(errors);
    const data = { name: input.name?.trim() || 'Loyalty points', slabs: slabs as unknown as Prisma.InputJsonValue, pointValue: D(pointValue), minRedeemPoints: minRedeem, expiryDays: expiry, isActive: input.isActive !== false };
    const row = await this.prisma.loyaltyProgram.upsert({ where: { companyId: user.companyId }, create: { companyId: user.companyId, ...data }, update: data });
    await this.audit.log(user, 'Loyalty programme', String(row.id), 'UPDATE', undefined, { slabs, pointValue, expiry });
    return row;
  }

  // ───────────── members ─────────────

  private async balances(companyId: number, partyIds?: number[]) {
    const rows = await this.prisma.loyaltyEntry.groupBy({
      by: ['partyId', 'kind'],
      where: { companyId, ...(partyIds ? { partyId: { in: partyIds } } : {}) },
      _sum: { points: true },
    });
    const m = new Map<number, { earned: number; redeemed: number; expired: number; adjusted: number; balance: number }>();
    for (const r of rows) {
      const b = m.get(r.partyId) ?? { earned: 0, redeemed: 0, expired: 0, adjusted: 0, balance: 0 };
      const p = n(r._sum.points);
      if (r.kind === 'EARN') b.earned = r2(b.earned + p);
      else if (r.kind === 'REDEEM') b.redeemed = r2(b.redeemed - p);
      else if (r.kind === 'EXPIRE') b.expired = r2(b.expired - p);
      else b.adjusted = r2(b.adjusted + p);
      b.balance = r2(b.balance + p);
      m.set(r.partyId, b);
    }
    return m;
  }

  async members(user: SessionUser, q?: string) {
    await this.permissions.require(user, MENU, 'view');
    const cards = await this.prisma.loyaltyCard.findMany({ where: { companyId: user.companyId }, orderBy: { cardNo: 'asc' } });
    const parties = await this.prisma.party.findMany({ where: { id: { in: cards.map((c) => c.partyId) } }, select: { id: true, code: true, name: true, mobile: true, city: true } });
    const bal = await this.balances(user.companyId);
    const program = await this.prisma.loyaltyProgram.findUnique({ where: { companyId: user.companyId } });
    const value = n(program?.pointValue);
    return cards
      .map((c) => {
        const p = parties.find((x) => x.id === c.partyId);
        const b = bal.get(c.partyId) ?? { earned: 0, redeemed: 0, expired: 0, adjusted: 0, balance: 0 };
        return { ...c, partyCode: p?.code, partyName: p?.name ?? '?', mobile: p?.mobile, city: p?.city, ...b, worth: r2(b.balance * value) };
      })
      .filter((m) => !q || `${m.cardNo} ${m.partyName} ${m.partyCode} ${m.mobile ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  }

  async enroll(user: SessionUser, input: { partyId: number; cardNo?: string; enrolledOn?: string }) {
    await this.permissions.require(user, MENU, 'add');
    const party = await this.prisma.party.findFirst({ where: { id: Number(input?.partyId), companyId: user.companyId, type: 'CUSTOMER' } });
    if (!party) throw new BadRequestException('Choose a customer.');
    if (await this.prisma.loyaltyCard.findUnique({ where: { partyId: party.id } })) throw new BadRequestException(`${party.name} already has a card.`);
    let cardNo = String(input?.cardNo ?? '').trim().toUpperCase();
    if (!cardNo) {
      const count = await this.prisma.loyaltyCard.count({ where: { companyId: user.companyId } });
      for (let i = count + 1; ; i++) {
        cardNo = `LC${String(i).padStart(5, '0')}`;
        if (!(await this.prisma.loyaltyCard.findFirst({ where: { companyId: user.companyId, cardNo } }))) break;
      }
    } else if (await this.prisma.loyaltyCard.findFirst({ where: { companyId: user.companyId, cardNo } })) {
      throw new BadRequestException(`Card ${cardNo} is already given to someone else.`);
    }
    const enrolledOn = day(input?.enrolledOn) ?? todayUtc();
    const card = await this.prisma.loyaltyCard.create({ data: { companyId: user.companyId, partyId: party.id, cardNo, enrolledOn } });
    await this.audit.log(user, 'Loyalty card', String(card.id), 'CREATE', undefined, { cardNo, party: party.name });
    return card;
  }

  async setCardActive(user: SessionUser, id: number, isActive: boolean) {
    await this.permissions.require(user, MENU, 'edit');
    const c = await this.prisma.loyaltyCard.findFirst({ where: { id, companyId: user.companyId } });
    if (!c) throw new NotFoundException('Card not found');
    return this.prisma.loyaltyCard.update({ where: { id }, data: { isActive } });
  }

  async statement(user: SessionUser, partyId: number) {
    await this.permissions.require(user, MENU, 'view');
    const card = await this.prisma.loyaltyCard.findFirst({ where: { companyId: user.companyId, partyId } });
    if (!card) throw new NotFoundException('This customer has no loyalty card.');
    const party = await this.prisma.party.findUniqueOrThrow({ where: { id: partyId }, select: { id: true, code: true, name: true, mobile: true } });
    const entries = await this.prisma.loyaltyEntry.findMany({ where: { companyId: user.companyId, partyId }, orderBy: [{ date: 'asc' }, { id: 'asc' }] });
    const docs = await this.prisma.sale.findMany({ where: { id: { in: entries.filter((e) => e.sourceType === 'SALE').map((e) => e.sourceId!) } }, select: { id: true, docNo: true } });
    const notes = await this.prisma.voucher.findMany({ where: { id: { in: entries.filter((e) => e.sourceType === 'CREDIT_NOTE').map((e) => e.sourceId!) } }, select: { id: true, docNo: true } });
    const gifts = await this.prisma.loyaltyGift.findMany({ where: { companyId: user.companyId } });
    let run = 0;
    const rows = entries.map((e) => {
      run = r2(run + n(e.points));
      return {
        id: e.id, date: e.date, kind: e.kind, points: n(e.points), amount: n(e.amount), balance: run, note: e.note,
        sourceType: e.sourceType, sourceId: e.sourceId,
        docNo: e.sourceType === 'SALE' ? docs.find((d) => d.id === e.sourceId)?.docNo : e.sourceType === 'CREDIT_NOTE' ? notes.find((d) => d.id === e.sourceId)?.docNo : null,
        gift: e.giftId ? gifts.find((g) => g.id === e.giftId)?.name ?? null : null,
      };
    });
    const program = await this.prisma.loyaltyProgram.findUnique({ where: { companyId: user.companyId } });
    return { card, party, rows, balance: run, pointValue: n(program?.pointValue), minRedeemPoints: program?.minRedeemPoints ?? 0, worth: r2(run * n(program?.pointValue)) };
  }

  // ───────────── earning (called by the sales bill) ─────────────

  /** Re-works the points of one bill: none when cancelled, not a member, or the programme is off. */
  async syncSale(saleId: number) {
    const s = await this.prisma.sale.findUnique({ where: { id: saleId }, select: { id: true, companyId: true, customerId: true, docDate: true, netAmount: true, status: true, docNo: true } });
    if (!s) return;
    const [program, card] = await Promise.all([
      this.prisma.loyaltyProgram.findUnique({ where: { companyId: s.companyId } }),
      this.prisma.loyaltyCard.findUnique({ where: { partyId: s.customerId } }),
    ]);
    const existing = await this.prisma.loyaltyEntry.findFirst({ where: { sourceType: 'SALE', sourceId: s.id, kind: 'EARN' } });
    const eligible = s.status === 'SAVED' && program?.isActive && card?.isActive && card.enrolledOn <= s.docDate;
    const points = eligible ? pointsFor(program!.slabs as unknown as Slab[], n(s.netAmount)) : 0;
    if (!points) {
      if (existing) await this.prisma.loyaltyEntry.delete({ where: { id: existing.id } });
      return;
    }
    const data = { companyId: s.companyId, partyId: s.customerId, date: s.docDate, kind: 'EARN', points: D(points), amount: s.netAmount, sourceType: 'SALE', sourceId: s.id, note: `Bill ${s.docNo}` };
    if (existing) await this.prisma.loyaltyEntry.update({ where: { id: existing.id }, data });
    else await this.prisma.loyaltyEntry.create({ data });
  }

  /** Points for bills saved since the card was given (e.g. after enrolling an existing customer or switching the programme on). */
  async recalc(user: SessionUser, partyId?: number) {
    await this.permissions.require(user, MENU, 'edit');
    const cards = await this.prisma.loyaltyCard.findMany({ where: { companyId: user.companyId, ...(partyId ? { partyId } : {}) } });
    let bills = 0;
    for (const c of cards) {
      const sales = await this.prisma.sale.findMany({ where: { companyId: user.companyId, customerId: c.partyId, docDate: { gte: c.enrolledOn } }, select: { id: true } });
      for (const s of sales) { await this.syncSale(s.id); bills++; }
    }
    return { cards: cards.length, bills };
  }

  // ───────────── redemption ─────────────

  async redeem(user: SessionUser, input: { partyId: number; mode: 'DISCOUNT' | 'GIFT'; points?: number | string; giftId?: number; date?: string; note?: string }) {
    await this.permissions.require(user, REDEEM_MENU, 'add');
    const program = await this.prisma.loyaltyProgram.findUnique({ where: { companyId: user.companyId } });
    if (!program?.isActive) throw new BadRequestException('The loyalty programme is switched off.');
    const card = await this.prisma.loyaltyCard.findFirst({ where: { companyId: user.companyId, partyId: Number(input?.partyId) } });
    if (!card) throw new BadRequestException('This customer has no loyalty card.');
    if (!card.isActive) throw new BadRequestException(`Card ${card.cardNo} is blocked.`);
    const date = day(input?.date) ?? todayUtc();
    const bal = (await this.balances(user.companyId, [card.partyId])).get(card.partyId)?.balance ?? 0;
    let points: number, gift: { id: number; name: string } | null = null;
    if (input?.mode === 'GIFT') {
      const g = await this.prisma.loyaltyGift.findFirst({ where: { id: Number(input.giftId), companyId: user.companyId, isActive: true } });
      if (!g) throw new BadRequestException('Choose a gift.');
      points = g.points;
      gift = g;
    } else {
      points = r2(n(input?.points));
      if (!(points > 0)) throw new BadRequestException('Enter the points to redeem.');
    }
    if (points < program.minRedeemPoints) throw new BadRequestException(`At least ${program.minRedeemPoints} points must be redeemed at a time.`);
    if (points > bal + 0.001) throw new BadRequestException(`Only ${bal} points available.`);
    const value = gift ? 0 : r2(points * n(program.pointValue));
    let noteId: number | null = null;
    if (!gift) {
      // The discount is a credit note on the customer's account (Discount allowed), usable against any bill.
      const v = await this.vouchers.create(user, 'CREDIT_NOTE', {
        docDate: date.toISOString().slice(0, 10), partyId: card.partyId, accountId: 0, mode: 'NOTE', amount: value,
        reason: `Loyalty points redeemed (${points} points, card ${card.cardNo})`, narration: input.note, allocations: [],
      });
      noteId = v.id;
    }
    const e = await this.prisma.loyaltyEntry.create({
      data: {
        companyId: user.companyId, partyId: card.partyId, date, kind: 'REDEEM', points: D(-points), amount: D(value),
        sourceType: gift ? 'GIFT' : 'CREDIT_NOTE', sourceId: noteId, giftId: gift?.id ?? null, note: input.note?.trim() || (gift ? `Gift: ${gift.name}` : null), createdBy: user.userId,
      },
    });
    await this.audit.log(user, 'Loyalty', String(e.id), 'REDEEM', undefined, { card: card.cardNo, points, value, gift: gift?.name });
    return { entryId: e.id, points, value, creditNoteId: noteId, balance: r2(bal - points) };
  }

  async cancelRedemption(user: SessionUser, entryId: number) {
    await this.permissions.require(user, REDEEM_MENU, 'delete');
    const e = await this.prisma.loyaltyEntry.findFirst({ where: { id: entryId, companyId: user.companyId, kind: 'REDEEM' } });
    if (!e) throw new NotFoundException('Redemption not found');
    if (e.sourceType === 'CREDIT_NOTE' && e.sourceId) {
      const v = await this.prisma.voucher.findUnique({ where: { id: e.sourceId } });
      if (v?.status === 'SAVED') await this.vouchers.cancel(user, e.sourceId);
    }
    await this.prisma.loyaltyEntry.delete({ where: { id: entryId } });
    await this.audit.log(user, 'Loyalty', String(entryId), 'CANCEL', { points: n(e.points) }, undefined);
    return { ok: true };
  }

  /**
   * Points lapse: what was earned before (today − expiry days) and has not been used or lapsed already
   * (oldest points are used first).
   */
  async runExpiry(user: SessionUser, asOf?: string) {
    await this.permissions.require(user, MENU, 'edit');
    const program = await this.prisma.loyaltyProgram.findUnique({ where: { companyId: user.companyId } });
    if (!program?.expiryDays) return { expired: 0, members: 0 };
    const d = day(asOf) ?? todayUtc();
    const cutoff = new Date(d.getTime() - program.expiryDays * 86400000);
    const cards = await this.prisma.loyaltyCard.findMany({ where: { companyId: user.companyId } });
    let total = 0, members = 0;
    for (const c of cards) {
      const [earnedOld, used] = await Promise.all([
        this.prisma.loyaltyEntry.aggregate({ where: { companyId: user.companyId, partyId: c.partyId, kind: { in: ['EARN', 'ADJUST'] }, points: { gt: 0 }, date: { lt: cutoff } }, _sum: { points: true } }),
        this.prisma.loyaltyEntry.aggregate({ where: { companyId: user.companyId, partyId: c.partyId, points: { lt: 0 } }, _sum: { points: true } }),
      ]);
      const lapse = r2(n(earnedOld._sum.points) + n(used._sum.points)); // used is negative
      if (lapse > 0.004) {
        await this.prisma.loyaltyEntry.create({ data: { companyId: user.companyId, partyId: c.partyId, date: d, kind: 'EXPIRE', points: D(-lapse), note: `Points earned before ${cutoff.toISOString().slice(0, 10)} not used`, createdBy: user.userId } });
        total = r2(total + lapse);
        members++;
      }
    }
    await this.audit.log(user, 'Loyalty', String(user.companyId), 'EXPIRE', undefined, { points: total, members });
    return { expired: total, members };
  }
}

@Controller('loyalty')
export class LoyaltyController {
  constructor(private readonly loyalty: LoyaltyService) {}

  @Get('program')
  program(@CurrentUser() user: SessionUser) {
    return this.loyalty.program(user);
  }

  @Put('program')
  saveProgram(@CurrentUser() user: SessionUser, @Body() body: Parameters<LoyaltyService['saveProgram']>[1]) {
    return this.loyalty.saveProgram(user, body);
  }

  @Get('members')
  members(@CurrentUser() user: SessionUser, @Query('q') q?: string) {
    return this.loyalty.members(user, q);
  }

  @Post('members')
  enroll(@CurrentUser() user: SessionUser, @Body() body: { partyId: number; cardNo?: string; enrolledOn?: string }) {
    return this.loyalty.enroll(user, body);
  }

  @Post('cards/:id/active')
  active(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() body: { isActive: boolean }) {
    return this.loyalty.setCardActive(user, id, body?.isActive !== false);
  }

  @Get('statement/:partyId')
  statement(@CurrentUser() user: SessionUser, @Param('partyId', ParseIntPipe) partyId: number) {
    return this.loyalty.statement(user, partyId);
  }

  @Post('recalc')
  recalc(@CurrentUser() user: SessionUser, @Body() body: { partyId?: number }) {
    return this.loyalty.recalc(user, body?.partyId ? Number(body.partyId) : undefined);
  }

  @Post('redeem')
  redeem(@CurrentUser() user: SessionUser, @Body() body: Parameters<LoyaltyService['redeem']>[1]) {
    return this.loyalty.redeem(user, body);
  }

  @Post('redemptions/:id/cancel')
  cancelRedemption(@CurrentUser() user: SessionUser, @Param('id', ParseIntPipe) id: number) {
    return this.loyalty.cancelRedemption(user, id);
  }

  @Post('expire')
  expire(@CurrentUser() user: SessionUser, @Body() body: { asOf?: string }) {
    return this.loyalty.runExpiry(user, body?.asOf);
  }
}
