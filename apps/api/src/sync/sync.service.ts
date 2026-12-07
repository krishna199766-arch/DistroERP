import {
  BadRequestException, Body, Controller, ForbiddenException, Get, Headers, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Param,
  ParseIntPipe, Post, Query, UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { PermissionsService } from '../auth/permissions.service';
import { CurrentUser, Public, SessionUser } from '../auth/auth.types';
import { OutstandingService } from '../accounts/outstanding.service';
import { applyMasters, buildMasters, MasterPayload } from './sync-masters';

/**
 * Module 32: branch / head-office sync.
 *
 * Every outlet runs its own DistroERP on its own database, so billing never waits for the network. A company is
 * STANDALONE, the head office (HQ) or a BRANCH of one. A branch syncs every few minutes (or on "Sync now"):
 *  1. collects its sales bills and sales returns changed since the last run into the sync queue (SyncOutbox);
 *  2. pulls head office's masters (products, GST rates, brands, categories, price levels, schemes) when their version
 *     changed, and applies them by code with the conflict rules in sync-masters.ts;
 *  3. sends the queue in batches with its stock and outstanding as of now. What head office acknowledged leaves the
 *     queue; when head office cannot be reached the queue simply waits for the next run.
 * Head office keeps a copy of each branch document (an older version never replaces a newer one) and shows
 * consolidated sales, item sales, stock and outstanding across all outlets and itself.
 *
 * Branch → head office calls carry the branch code and its key (head office keeps only a hash of the key).
 */

const MENU = 'tools.sync';
const REPORT_MENU = 'reports.branches';
const BATCH = 100;
const num = (v: unknown) => (v == null ? 0 : Number(v));
const r2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const todayUtc = () => {
  const t = new Date();
  return new Date(Date.UTC(t.getFullYear(), t.getMonth(), t.getDate()));
};
const day = (s?: string | null) => {
  if (!s) return null;
  const x = new Date(`${String(s).slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(x.getTime()) ? null : x;
};

export interface PushDoc {
  type: 'SALE' | 'SALES_RETURN'; docNo: string; docDate: string; partyCode: string | null; partyName: string; partyGstin: string | null; billType: string | null;
  taxable: number; tax: number; net: number; status: string; version: string;
  lines: { productCode: string; productName: string; qty: number; freeQty: number; taxable: number; tax: number; total: number }[];
}
export interface PushBody {
  pullVersion?: string | null;
  queueLength?: number;
  docs?: PushDoc[];
  stock?: { asOf: string; rows: { productCode: string; productName: string; qty: number; value: number }[] };
  outstanding?: { asOf: string; rows: { partyCode: string; partyName: string; balance: number; overdue: number }[] };
}

@Injectable()
export class SyncService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Sync');
  private timer: NodeJS.Timeout | null = null;
  private running = new Set<number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly permissions: PermissionsService,
    private readonly outstanding: OutstandingService,
  ) {}

  // Branches sync by themselves every few minutes (SyncConfig.autoMinutes; 0 = only when asked).
  onModuleInit() {
    if (process.env.SYNC_AUTO === 'false') return;
    this.timer = setInterval(() => this.autoTick().catch((e) => this.log.warn(String(e))), 60_000);
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
  private async autoTick() {
    const due = await this.prisma.syncConfig.findMany({ where: { role: 'BRANCH', autoMinutes: { gt: 0 } } });
    for (const c of due) {
      if (c.lastAttemptAt && Date.now() - c.lastAttemptAt.getTime() < c.autoMinutes * 60_000) continue;
      await this.run(c.companyId).catch(() => {});
    }
  }

  // ───────────── set-up (staff) ─────────────

  private async config(companyId: number) {
    return (await this.prisma.syncConfig.findUnique({ where: { companyId } })) ?? (await this.prisma.syncConfig.create({ data: { companyId } }));
  }

  /** Everything the sync page shows, for whichever role this company has. */
  async status(user: SessionUser) {
    await this.permissions.require(user, MENU, 'view');
    const cfg = await this.config(user.companyId);
    const logs = await this.prisma.syncLog.findMany({ where: { companyId: user.companyId }, orderBy: { at: 'desc' }, take: 30 });
    const base = { role: cfg.role, logs };
    if (cfg.role === 'HQ') {
      const [branches, m] = await Promise.all([
        this.prisma.syncBranch.findMany({ where: { companyId: user.companyId }, orderBy: { code: 'asc' }, include: { _count: { select: { docs: true } } } }),
        buildMasters(this.prisma, user.companyId),
      ]);
      return {
        ...base, masterVersion: m.version, masterCounts: m.counts,
        branches: branches.map(({ keyHash: _k, _count, ...b }) => ({ ...b, docs: _count.docs, mastersUpToDate: b.pullVersion === m.version })),
      };
    }
    if (cfg.role === 'BRANCH') {
      const [pending, failing, sent] = await Promise.all([
        this.prisma.syncOutbox.count({ where: { companyId: user.companyId, status: 'PENDING' } }),
        this.prisma.syncOutbox.count({ where: { companyId: user.companyId, status: 'PENDING', attempts: { gt: 0 } } }),
        this.prisma.syncOutbox.count({ where: { companyId: user.companyId, status: 'SENT' } }),
      ]);
      const { branchKey: _k, ...rest } = cfg;
      return { ...base, ...rest, hasKey: !!cfg.branchKey, queue: { pending, failing, sent } };
    }
    return base;
  }

  /** Head office ↔ standalone. A branch leaves with disconnect. */
  async setRole(user: SessionUser, role: string) {
    await this.permissions.require(user, MENU, 'edit');
    if (!['HQ', 'STANDALONE'].includes(role)) throw new BadRequestException('Choose head office or standalone.');
    const cfg = await this.config(user.companyId);
    if (cfg.role === 'BRANCH') throw new BadRequestException('This company is a branch. Disconnect from head office first.');
    if (role === 'STANDALONE' && (await this.prisma.syncBranch.count({ where: { companyId: user.companyId, isActive: true } }))) {
      throw new BadRequestException('Branches are still connected. Switch them off first.');
    }
    await this.prisma.syncConfig.update({ where: { id: cfg.id }, data: { role } });
    await this.audit.log(user, 'Sync', String(cfg.id), 'ROLE', { role: cfg.role }, { role });
    return this.status(user);
  }

  /** Head office: allow an outlet to sync. Its key is shown once, to type in at the branch. */
  async addBranch(user: SessionUser, body: { code?: string; name?: string }) {
    await this.permissions.require(user, MENU, 'edit');
    const cfg = await this.config(user.companyId);
    if (cfg.role !== 'HQ') throw new BadRequestException('Make this company the head office first.');
    const code = String(body?.code ?? '').trim().toUpperCase();
    const name = String(body?.name ?? '').trim();
    if (!/^[A-Z0-9_-]{2,20}$/.test(code)) throw new BadRequestException('Branch code: 2 to 20 letters or digits, e.g. ADYAR.');
    if (!name) throw new BadRequestException('Give the branch a name.');
    if (await this.prisma.syncBranch.findUnique({ where: { code } })) throw new BadRequestException(`Branch code ${code} is already used.`);
    const key = randomBytes(24).toString('base64url');
    const b = await this.prisma.syncBranch.create({ data: { companyId: user.companyId, code, name, keyHash: sha(key), createdBy: user.userId } });
    await this.audit.log(user, 'Sync branch', String(b.id), 'CREATE', undefined, { code, name });
    return { id: b.id, code, name, key };
  }

  async newKey(user: SessionUser, id: number) {
    await this.permissions.require(user, MENU, 'edit');
    const b = await this.prisma.syncBranch.findFirst({ where: { id, companyId: user.companyId } });
    if (!b) throw new NotFoundException('Branch not found');
    const key = randomBytes(24).toString('base64url');
    await this.prisma.syncBranch.update({ where: { id }, data: { keyHash: sha(key) } });
    await this.audit.log(user, 'Sync branch', String(id), 'NEW_KEY');
    return { code: b.code, key };
  }

  async setBranchActive(user: SessionUser, id: number, active: boolean) {
    await this.permissions.require(user, MENU, 'edit');
    const b = await this.prisma.syncBranch.findFirst({ where: { id, companyId: user.companyId } });
    if (!b) throw new NotFoundException('Branch not found');
    await this.prisma.syncBranch.update({ where: { id }, data: { isActive: !!active } });
    await this.audit.log(user, 'Sync branch', String(id), active ? 'ON' : 'OFF');
    return { ok: true };
  }

  /**
   * Branch: connect to head office. Checks the address and key, then makes the first sync. Documents dated before
   * `sendFrom` are not sent (a branch set up from a copy of head office's data would otherwise send head office's own).
   */
  async connect(user: SessionUser, body: { hqUrl?: string; branchCode?: string; branchKey?: string; sendFrom?: string; autoMinutes?: number }) {
    await this.permissions.require(user, MENU, 'edit');
    const cfg = await this.config(user.companyId);
    if (cfg.role === 'HQ') throw new BadRequestException('This company is the head office. A branch is a separate DistroERP at the outlet.');
    const hqUrl = String(body?.hqUrl ?? '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s]+$/.test(hqUrl)) throw new BadRequestException('Head office address: the API address, e.g. https://hq.example.com/api or http://192.168.1.10:3000/api.');
    const branchCode = String(body?.branchCode ?? '').trim().toUpperCase();
    const branchKey = String(body?.branchKey ?? '').trim() || cfg.branchKey || '';
    if (!branchCode || !branchKey) throw new BadRequestException('Enter the branch code and key head office gave you.');
    const hello = await this.call<{ company: string; branch: string }>({ hqUrl, branchCode, branchKey }, 'GET', '/sync/hq/hello').catch((e: Error) => {
      throw new BadRequestException(`Could not connect to head office: ${e.message}`);
    });
    const from = day(body?.sendFrom) ?? todayUtc();
    await this.prisma.syncConfig.update({
      where: { id: cfg.id },
      data: {
        role: 'BRANCH', hqUrl, branchCode, branchKey, autoMinutes: Math.max(0, Math.min(1440, Number(body?.autoMinutes ?? cfg.autoMinutes) || 0)),
        collectedUpto: cfg.role === 'BRANCH' && cfg.collectedUpto ? cfg.collectedUpto : new Date(from.getTime() - 1), lastError: null,
      },
    });
    await this.audit.log(user, 'Sync', String(cfg.id), 'CONNECT', undefined, { hqUrl, branchCode });
    const first = await this.run(user.companyId);
    return { connectedTo: hello.company, branch: hello.branch, first };
  }

  async disconnect(user: SessionUser) {
    await this.permissions.require(user, MENU, 'edit');
    const cfg = await this.config(user.companyId);
    if (cfg.role !== 'BRANCH') throw new BadRequestException('This company is not a branch.');
    await this.prisma.syncConfig.update({ where: { id: cfg.id }, data: { role: 'STANDALONE', branchKey: null } });
    await this.audit.log(user, 'Sync', String(cfg.id), 'DISCONNECT');
    return this.status(user);
  }

  async setAuto(user: SessionUser, minutes: number) {
    await this.permissions.require(user, MENU, 'edit');
    const cfg = await this.config(user.companyId);
    await this.prisma.syncConfig.update({ where: { id: cfg.id }, data: { autoMinutes: Math.max(0, Math.min(1440, Number(minutes) || 0)) } });
    return this.status(user);
  }

  async syncNow(user: SessionUser) {
    await this.permissions.require(user, MENU, 'view');
    const cfg = await this.config(user.companyId);
    if (cfg.role !== 'BRANCH') throw new BadRequestException('Only a branch syncs; head office waits for its branches.');
    return this.run(user.companyId);
  }

  /** Branch: the sync queue (waiting first). */
  async queue(user: SessionUser, show?: string) {
    await this.permissions.require(user, MENU, 'view');
    return this.prisma.syncOutbox.findMany({
      where: { companyId: user.companyId, ...(show === 'all' ? {} : { status: 'PENDING' }) },
      orderBy: [{ status: 'asc' }, { id: 'desc' }], take: 300,
    });
  }

  // ───────────── branch: one sync run ─────────────

  /** Collect → pull → push. Never throws: what failed is in the result, the log and SyncConfig.lastError. */
  async run(companyId: number) {
    if (this.running.has(companyId)) return { ok: false, message: 'A sync is already running.' };
    this.running.add(companyId);
    const result: { ok: boolean; queued: number; pulled: string; sent: number; stale: number; pending: number; message?: string } = { ok: true, queued: 0, pulled: 'not checked', sent: 0, stale: 0, pending: 0 };
    try {
      const cfg = await this.config(companyId);
      if (cfg.role !== 'BRANCH' || !cfg.hqUrl || !cfg.branchCode || !cfg.branchKey) throw new Error('Not connected to head office.');
      await this.prisma.syncConfig.update({ where: { id: cfg.id }, data: { lastAttemptAt: new Date() } });
      result.queued = await this.collect(companyId, cfg.collectedUpto);
      const errors: string[] = [];
      try { result.pulled = await this.pull(companyId); } catch (e) { errors.push(`Masters: ${(e as Error).message}`); }
      try { Object.assign(result, await this.push(companyId)); } catch (e) { errors.push(`Sending: ${(e as Error).message}`); }
      result.pending = await this.prisma.syncOutbox.count({ where: { companyId, status: 'PENDING' } });
      if (errors.length) { result.ok = false; result.message = errors.join(' · '); }
      await this.prisma.syncConfig.update({ where: { id: cfg.id }, data: { lastError: errors.length ? errors.join(' · ').slice(0, 500) : null } });
    } catch (e) {
      result.ok = false;
      result.message = (e as Error).message;
    } finally {
      this.running.delete(companyId);
    }
    return result;
  }

  /** Bills and returns changed since the last collection join the queue (a re-changed document is queued again). */
  private async collect(companyId: number, since: Date | null) {
    // Look a little further back than the last run: a save that started before it may have committed after it.
    const from = since ? new Date(since.getTime() - 120_000) : new Date(0);
    const [sales, rets] = await Promise.all([
      this.prisma.sale.findMany({ where: { companyId, updatedAt: { gt: from } }, select: { id: true, docNo: true, updatedAt: true }, orderBy: { updatedAt: 'asc' }, take: 5000 }),
      this.prisma.returnDoc.findMany({ where: { companyId, kind: 'SALES', updatedAt: { gt: from } }, select: { id: true, docNo: true, updatedAt: true }, orderBy: { updatedAt: 'asc' }, take: 5000 }),
    ]);
    const rows = [
      ...sales.map((s) => ({ companyId, type: 'SALE', refId: s.id, docNo: s.docNo, version: s.updatedAt })),
      ...rets.map((s) => ({ companyId, type: 'SALES_RETURN', refId: s.id, docNo: s.docNo, version: s.updatedAt })),
    ];
    if (!rows.length) return 0;
    const r = await this.prisma.syncOutbox.createMany({ data: rows, skipDuplicates: true });
    const upto = new Date(Math.max(...rows.map((x) => x.version.getTime()), since?.getTime() ?? 0));
    await this.prisma.syncConfig.update({ where: { companyId }, data: { collectedUpto: upto } });
    return r.count;
  }

  private async pull(companyId: number) {
    const cfg = await this.config(companyId);
    const res = await this.call<{ version: string; unchanged?: boolean; masters?: MasterPayload }>(cfg, 'GET', `/sync/hq/masters?have=${encodeURIComponent(cfg.pullVersion ?? '')}`);
    if (res.unchanged || !res.masters) {
      await this.prisma.syncConfig.update({ where: { companyId }, data: { lastPullAt: new Date() } });
      return 'masters up to date';
    }
    const applied = await applyMasters(this.prisma, companyId, res.masters, cfg.lastPullAt);
    await this.prisma.syncConfig.update({ where: { companyId }, data: { pullVersion: res.version, lastPullAt: new Date() } });
    const summary = `Masters from head office: ${applied.created} new, ${applied.updated} changed, ${applied.switchedOff} switched off`;
    await this.prisma.syncLog.create({ data: { companyId, direction: 'PULL', summary, conflicts: applied.conflicts.length ? (applied.conflicts as unknown as Prisma.InputJsonValue) : Prisma.JsonNull } });
    return summary;
  }

  private async push(companyId: number) {
    const cfg = await this.config(companyId);
    let sent = 0;
    let stale = 0;
    // A document queued more than once goes once, as it is now.
    const pending = await this.prisma.syncOutbox.findMany({ where: { companyId, status: 'PENDING' }, orderBy: { id: 'asc' } });
    const latest = new Map<string, (typeof pending)[number]>();
    for (const p of pending) latest.set(`${p.type}:${p.refId}`, p);
    const older = pending.filter((p) => latest.get(`${p.type}:${p.refId}`)!.id !== p.id).map((p) => p.id);
    if (older.length) await this.prisma.syncOutbox.updateMany({ where: { id: { in: older } }, data: { status: 'SKIPPED', sentAt: new Date() } });
    const items = [...latest.values()];
    const snapshots = await this.snapshots(companyId);
    let first = true;
    for (let i = 0; i < Math.max(1, items.length) && i < BATCH * 50; i += BATCH) {
      const chunk = items.slice(i, i + BATCH);
      const docs = await this.documents(companyId, chunk);
      const body: PushBody = { pullVersion: cfg.pullVersion, queueLength: items.length - i - chunk.length, docs, ...(first ? snapshots : {}) };
      let res: { results: { type: string; docNo: string; result: string }[] };
      try {
        res = await this.call(cfg, 'POST', '/sync/hq/push', body);
      } catch (e) {
        if (chunk.length) await this.prisma.syncOutbox.updateMany({ where: { id: { in: chunk.map((c) => c.id) } }, data: { attempts: { increment: 1 }, lastError: (e as Error).message.slice(0, 300) } });
        throw e;
      }
      first = false;
      if (chunk.length) await this.prisma.syncOutbox.updateMany({ where: { id: { in: chunk.map((c) => c.id) } }, data: { status: 'SENT', sentAt: new Date(), lastError: null } });
      sent += res.results.filter((r) => r.result !== 'STALE').length;
      stale += res.results.filter((r) => r.result === 'STALE').length;
    }
    await this.prisma.syncConfig.update({ where: { companyId }, data: { lastPushAt: new Date() } });
    await this.prisma.syncLog.create({ data: { companyId, direction: 'PUSH', summary: `Sent ${sent} document${sent === 1 ? '' : 's'}${stale ? ` (${stale} older than head office's copy, ignored there)` : ''}, stock (${snapshots.stock.rows.length} items) and outstanding (${snapshots.outstanding.rows.length} customers)` } });
    return { sent, stale };
  }

  /** The queued documents as they are now, keyed by product code (ids mean nothing at head office). */
  private async documents(companyId: number, items: { type: string; refId: number }[]): Promise<PushDoc[]> {
    const saleIds = items.filter((i) => i.type === 'SALE').map((i) => i.refId);
    const retIds = items.filter((i) => i.type === 'SALES_RETURN').map((i) => i.refId);
    const [sales, rets] = await Promise.all([
      saleIds.length
        ? this.prisma.sale.findMany({ where: { companyId, id: { in: saleIds } }, include: { customer: { select: { code: true, gstin: true } }, lines: { include: { product: { select: { code: true, name: true } } } } } })
        : Promise.resolve([]),
      retIds.length
        ? this.prisma.returnDoc.findMany({ where: { companyId, id: { in: retIds } }, include: { party: { select: { code: true, gstin: true } }, lines: { include: { product: { select: { code: true, name: true } } } } } })
        : Promise.resolve([]),
    ]);
    const line = (l: { product: { code: string; name: string }; qty: Prisma.Decimal; freeQty: Prisma.Decimal; taxableAmount: Prisma.Decimal; cgstAmount: Prisma.Decimal; sgstAmount: Prisma.Decimal; igstAmount: Prisma.Decimal; cessAmount: Prisma.Decimal; lineTotal: Prisma.Decimal }) => ({
      productCode: l.product.code, productName: l.product.name, qty: num(l.qty), freeQty: num(l.freeQty), taxable: num(l.taxableAmount),
      tax: r2(num(l.cgstAmount) + num(l.sgstAmount) + num(l.igstAmount) + num(l.cessAmount)), total: num(l.lineTotal),
    });
    return [
      ...sales.map((s) => ({
        type: 'SALE' as const, docNo: s.docNo, docDate: s.docDate.toISOString().slice(0, 10), partyCode: s.customer?.code ?? null, partyName: s.customerName, partyGstin: s.customer?.gstin ?? null,
        billType: s.billType, taxable: num(s.taxableAmount), tax: r2(num(s.cgstAmount) + num(s.sgstAmount) + num(s.igstAmount) + num(s.cessAmount)), net: num(s.netAmount),
        status: s.status, version: s.updatedAt.toISOString(), lines: s.lines.map(line),
      })),
      ...rets.map((s) => ({
        type: 'SALES_RETURN' as const, docNo: s.docNo, docDate: s.docDate.toISOString().slice(0, 10), partyCode: s.party?.code ?? null, partyName: s.partyName, partyGstin: s.party?.gstin ?? null,
        billType: null, taxable: num(s.taxableAmount), tax: r2(s.lines.reduce((a, l) => a + num(l.cgstAmount) + num(l.sgstAmount) + num(l.igstAmount) + num(l.cessAmount), 0)), net: num(s.netAmount),
        status: s.status, version: s.updatedAt.toISOString(), lines: s.lines.map(line),
      })),
    ];
  }

  /** Stock (all godowns, at batch cost) and customer outstanding, as of now. */
  private async snapshots(companyId: number): Promise<Required<Pick<PushBody, 'stock' | 'outstanding'>>> {
    const asOf = new Date().toISOString();
    const stock = await this.stockByProduct(companyId);
    const o = await this.outstanding.forParties(this.prisma, companyId, 'CUSTOMER', todayUtc());
    const parties = await this.prisma.party.findMany({ where: { companyId, id: { in: [...o.keys()] } }, select: { id: true, code: true } });
    const codeOf = new Map(parties.map((p) => [p.id, p.code]));
    return {
      stock: { asOf, rows: stock.map((s) => ({ productCode: s.code, productName: s.name, qty: s.qty, value: s.value })) },
      outstanding: {
        asOf,
        rows: [...o.values()].filter((x) => Math.abs(x.balance) > 0.004).map((x) => ({ partyCode: codeOf.get(x.partyId) ?? String(x.partyId), partyName: x.partyName, balance: r2(x.balance), overdue: r2(x.overdueAmount) })),
      },
    };
  }

  private async stockByProduct(companyId: number) {
    const [moves, products] = await Promise.all([
      this.prisma.stockMovement.groupBy({ by: ['productId', 'batchId'], where: { companyId }, _sum: { qtyIn: true, freeIn: true, qtyOut: true, freeOut: true } }),
      this.prisma.product.findMany({ where: { companyId }, select: { id: true, code: true, name: true } }),
    ]);
    const batches = await this.prisma.batch.findMany({ where: { id: { in: moves.map((m) => m.batchId).filter((x): x is number => x != null) } }, select: { id: true, costRate: true } });
    const cost = new Map(batches.map((b) => [b.id, num(b.costRate)]));
    const acc = new Map<number, { qty: number; value: number }>();
    for (const m of moves) {
      const q = num(m._sum.qtyIn) + num(m._sum.freeIn) - num(m._sum.qtyOut) - num(m._sum.freeOut);
      const a = acc.get(m.productId) ?? { qty: 0, value: 0 };
      a.qty += q;
      a.value += q * (m.batchId ? cost.get(m.batchId) ?? 0 : 0);
      acc.set(m.productId, a);
    }
    return products
      .map((p) => ({ productId: p.id, code: p.code, name: p.name, qty: r3(acc.get(p.id)?.qty ?? 0), value: r2(acc.get(p.id)?.value ?? 0) }))
      .filter((p) => Math.abs(p.qty) > 0.0005);
  }

  /** A call to head office with this branch's code and key; 20 s timeout; head office's message on refusal. */
  private async call<T>(cfg: { hqUrl: string | null; branchCode: string | null; branchKey: string | null }, method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 20_000);
    try {
      const res = await fetch(`${cfg.hqUrl}${path}`, {
        method, signal: ctl.signal,
        headers: { Accept: 'application/json', 'X-Branch-Code': cfg.branchCode ?? '', 'X-Branch-Key': cfg.branchKey ?? '', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      const data = text ? JSON.parse(text) : null;
      if (!res.ok) throw new Error(Array.isArray(data?.message) ? data.message.join('; ') : data?.message || `head office answered ${res.status}`);
      return data as T;
    } catch (e) {
      const err = e as Error & { cause?: { code?: string } };
      if (err.name === 'AbortError') throw new Error('head office did not answer in 20 seconds');
      if (err.message === 'fetch failed') throw new Error(`head office cannot be reached${err.cause?.code ? ` (${err.cause.code})` : ''}; working offline, the queue will be sent later`);
      throw err;
    } finally {
      clearTimeout(t);
    }
  }

  // ───────────── head office: what branches call ─────────────

  private async branchFrom(code?: string, key?: string) {
    const b = code ? await this.prisma.syncBranch.findUnique({ where: { code: String(code).toUpperCase() } }) : null;
    const ok = !!b && !!key && timingSafeEqual(Buffer.from(sha(String(key))), Buffer.from(b.keyHash));
    if (!b || !ok) throw new UnauthorizedException('Branch code or key is not right. Check them with head office.');
    if (!b.isActive) throw new ForbiddenException('Head office has switched this branch off.');
    const cfg = await this.prisma.syncConfig.findUnique({ where: { companyId: b.companyId } });
    if (cfg?.role !== 'HQ') throw new ForbiddenException('That company is not set up as a head office any more.');
    await this.prisma.syncBranch.update({ where: { id: b.id }, data: { lastSeenAt: new Date() } });
    return b;
  }

  async hqHello(code?: string, key?: string) {
    const b = await this.branchFrom(code, key);
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: b.companyId }, select: { name: true } });
    return { company: company.name, branch: b.name };
  }

  async hqMasters(code?: string, key?: string, have?: string) {
    const b = await this.branchFrom(code, key);
    const m = await buildMasters(this.prisma, b.companyId);
    if (have && have === m.version) return { version: m.version, unchanged: true };
    await this.prisma.syncLog.create({ data: { companyId: b.companyId, direction: 'SERVE', branchCode: b.code, summary: `Masters sent to ${b.code} (${m.counts.products} products, ${m.counts.schemes} schemes)` } });
    return { version: m.version, masters: m.masters };
  }

  /** A branch's documents and snapshots. Same document again: newer replaces, older is ignored (STALE). */
  async hqPush(code: string | undefined, key: string | undefined, body: PushBody) {
    const b = await this.branchFrom(code, key);
    const docs = Array.isArray(body?.docs) ? body.docs : [];
    if (docs.length > 500) throw new BadRequestException('At most 500 documents at a time.');
    const results: { type: string; docNo: string; result: string }[] = [];
    const conflicts: { entity: string; key: string; rule: string }[] = [];
    const hqProducts = new Set((await this.prisma.product.findMany({ where: { companyId: b.companyId }, select: { code: true } })).map((p) => p.code));
    for (const d of docs) {
      const type = d.type === 'SALES_RETURN' ? 'SALES_RETURN' : 'SALE';
      const version = new Date(d.version);
      const docDate = day(d.docDate);
      if (!d.docNo || !docDate || Number.isNaN(version.getTime())) { results.push({ type, docNo: d.docNo, result: 'INVALID' }); continue; }
      const data = {
        docDate, partyCode: d.partyCode ?? null, partyName: String(d.partyName ?? ''), partyGstin: d.partyGstin ?? null, billType: d.billType ?? null,
        taxable: num(d.taxable), tax: num(d.tax), net: num(d.net), status: d.status === 'CANCELLED' ? 'CANCELLED' : 'SAVED', version,
        lines: (Array.isArray(d.lines) ? d.lines : []) as unknown as Prisma.InputJsonValue, receivedAt: new Date(),
      };
      const have = await this.prisma.branchDoc.findUnique({ where: { branchId_type_docNo: { branchId: b.id, type, docNo: d.docNo } } });
      if (have && have.version >= version) {
        results.push({ type, docNo: d.docNo, result: have.version.getTime() === version.getTime() ? 'SAME' : 'STALE' });
        if (have.version > version) conflicts.push({ entity: type === 'SALE' ? 'Bill' : 'Sales return', key: d.docNo, rule: 'An older version arrived after a newer one: the newer one is kept' });
        continue;
      }
      if (have) await this.prisma.branchDoc.update({ where: { id: have.id }, data });
      else await this.prisma.branchDoc.create({ data: { ...data, branchId: b.id, type, docNo: d.docNo } });
      results.push({ type, docNo: d.docNo, result: have ? 'UPDATED' : 'NEW' });
      const unknown = [...new Set((d.lines ?? []).map((l) => l.productCode).filter((c) => !hqProducts.has(c)))];
      if (unknown.length) conflicts.push({ entity: 'Product', key: unknown.join(', '), rule: `Sold at ${b.code} (${d.docNo}) but not in the head-office master: kept under the branch's code` });
    }
    if (body?.stock?.rows) {
      const asOf = new Date(body.stock.asOf);
      await this.prisma.$transaction([
        this.prisma.branchStock.deleteMany({ where: { branchId: b.id } }),
        this.prisma.branchStock.createMany({ data: body.stock.rows.slice(0, 20000).map((r) => ({ branchId: b.id, productCode: String(r.productCode), productName: String(r.productName ?? ''), qty: num(r.qty), value: num(r.value), asOf })), skipDuplicates: true }),
      ]);
    }
    if (body?.outstanding?.rows) {
      const asOf = new Date(body.outstanding.asOf);
      await this.prisma.$transaction([
        this.prisma.branchOutstanding.deleteMany({ where: { branchId: b.id } }),
        this.prisma.branchOutstanding.createMany({ data: body.outstanding.rows.slice(0, 20000).map((r) => ({ branchId: b.id, partyCode: String(r.partyCode), partyName: String(r.partyName ?? ''), balance: num(r.balance), overdue: num(r.overdue), asOf })), skipDuplicates: true }),
      ]);
    }
    await this.prisma.syncBranch.update({ where: { id: b.id }, data: { lastPushAt: new Date(), pullVersion: body?.pullVersion ?? b.pullVersion, queueLength: Math.max(0, Number(body?.queueLength) || 0) } });
    const fresh = results.filter((r) => r.result === 'NEW' || r.result === 'UPDATED').length;
    if (docs.length || conflicts.length) {
      await this.prisma.syncLog.create({ data: { companyId: b.companyId, direction: 'RECEIVE', branchCode: b.code, summary: `${b.code}: ${fresh} of ${docs.length} document${docs.length === 1 ? '' : 's'} taken${body?.stock ? ', stock' : ''}${body?.outstanding ? ', outstanding' : ''}`, conflicts: conflicts.length ? (conflicts as unknown as Prisma.InputJsonValue) : Prisma.JsonNull } });
    }
    return { results };
  }

  // ───────────── head office: consolidated reports ─────────────

  private async hqOnly(user: SessionUser) {
    await this.permissions.require(user, REPORT_MENU, 'view');
    const cfg = await this.config(user.companyId);
    if (cfg.role !== 'HQ') throw new BadRequestException('Consolidated reports are at the head office (Tools → Branch sync).');
    return this.prisma.syncBranch.findMany({ where: { companyId: user.companyId }, orderBy: { code: 'asc' } });
  }
  private range(from?: string, to?: string) {
    const t = day(to) ?? todayUtc();
    const f = day(from) ?? new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1));
    if (f > t) throw new BadRequestException('"From" is after "to".');
    return { f, t };
  }

  /** Sales, returns and net sales per outlet (head office's own first) for a period, and per day. */
  async salesReport(user: SessionUser, from?: string, to?: string) {
    const branches = await this.hqOnly(user);
    const { f, t } = this.range(from, to);
    const c = user.companyId;
    const [sales, rets, docs] = await Promise.all([
      this.prisma.sale.findMany({ where: { companyId: c, status: 'SAVED', docDate: { gte: f, lte: t } }, select: { docDate: true, taxableAmount: true, netAmount: true, cgstAmount: true, sgstAmount: true, igstAmount: true, cessAmount: true } }),
      this.prisma.returnDoc.findMany({ where: { companyId: c, kind: 'SALES', status: 'SAVED', docDate: { gte: f, lte: t } }, select: { docDate: true, netAmount: true } }),
      this.prisma.branchDoc.findMany({ where: { branchId: { in: branches.map((b) => b.id) }, status: 'SAVED', docDate: { gte: f, lte: t } }, select: { branchId: true, type: true, docDate: true, taxable: true, tax: true, net: true } }),
    ]);
    const rows = [
      {
        outlet: 'Head office', code: 'HQ', bills: sales.length, taxable: r2(sales.reduce((a, s) => a + num(s.taxableAmount), 0)),
        tax: r2(sales.reduce((a, s) => a + num(s.cgstAmount) + num(s.sgstAmount) + num(s.igstAmount) + num(s.cessAmount), 0)),
        sales: r2(sales.reduce((a, s) => a + num(s.netAmount), 0)), returns: r2(rets.reduce((a, s) => a + num(s.netAmount), 0)), lastSync: null as Date | null,
      },
      ...branches.map((b) => {
        const mine = docs.filter((d) => d.branchId === b.id);
        const s = mine.filter((d) => d.type === 'SALE');
        const rt = mine.filter((d) => d.type === 'SALES_RETURN');
        return {
          outlet: b.name, code: b.code, bills: s.length, taxable: r2(s.reduce((a, x) => a + num(x.taxable), 0)), tax: r2(s.reduce((a, x) => a + num(x.tax), 0)),
          sales: r2(s.reduce((a, x) => a + num(x.net), 0)), returns: r2(rt.reduce((a, x) => a + num(x.net), 0)), lastSync: b.lastPushAt,
        };
      }),
    ].map((r) => ({ ...r, netSales: r2(r.sales - r.returns) }));
    // Net sales per day and outlet (for the trend).
    const byDay = new Map<string, Record<string, number>>();
    const add = (dt: Date, code: string, v: number) => {
      const k = dt.toISOString().slice(0, 10);
      const m = byDay.get(k) ?? {};
      m[code] = r2((m[code] ?? 0) + v);
      byDay.set(k, m);
    };
    for (const s of sales) add(s.docDate, 'HQ', num(s.netAmount));
    for (const s of rets) add(s.docDate, 'HQ', -num(s.netAmount));
    const codeOf = new Map(branches.map((b) => [b.id, b.code]));
    for (const d of docs) add(d.docDate, codeOf.get(d.branchId)!, d.type === 'SALE' ? num(d.net) : -num(d.net));
    const total = rows.reduce((a, r) => ({ bills: a.bills + r.bills, taxable: r2(a.taxable + r.taxable), tax: r2(a.tax + r.tax), sales: r2(a.sales + r.sales), returns: r2(a.returns + r.returns), netSales: r2(a.netSales + r.netSales) }), { bills: 0, taxable: 0, tax: 0, sales: 0, returns: 0, netSales: 0 });
    return { from: f, to: t, rows, total, days: [...byDay.entries()].sort().map(([date, v]) => ({ date, ...v })) };
  }

  /** Quantity and value sold (less returns) per product and outlet. */
  async itemsReport(user: SessionUser, from?: string, to?: string) {
    const branches = await this.hqOnly(user);
    const { f, t } = this.range(from, to);
    const c = user.companyId;
    const acc = new Map<string, { code: string; name: string; byOutlet: Record<string, { qty: number; value: number }> }>();
    const add = (code: string, name: string, outlet: string, qty: number, value: number) => {
      const row = acc.get(code) ?? { code, name, byOutlet: {} };
      const o = row.byOutlet[outlet] ?? { qty: 0, value: 0 };
      o.qty = r3(o.qty + qty);
      o.value = r2(o.value + value);
      row.byOutlet[outlet] = o;
      acc.set(code, row);
    };
    const [saleLines, retLines, docs] = await Promise.all([
      this.prisma.saleLine.findMany({ where: { sale: { companyId: c, status: 'SAVED', docDate: { gte: f, lte: t } } }, select: { qty: true, taxableAmount: true, product: { select: { code: true, name: true } } } }),
      this.prisma.returnLine.findMany({ where: { doc: { companyId: c, kind: 'SALES', status: 'SAVED', docDate: { gte: f, lte: t } } }, select: { qty: true, taxableAmount: true, product: { select: { code: true, name: true } } } }),
      this.prisma.branchDoc.findMany({ where: { branchId: { in: branches.map((b) => b.id) }, status: 'SAVED', docDate: { gte: f, lte: t } }, select: { branchId: true, type: true, lines: true } }),
    ]);
    for (const l of saleLines) add(l.product.code, l.product.name, 'HQ', num(l.qty), num(l.taxableAmount));
    for (const l of retLines) add(l.product.code, l.product.name, 'HQ', -num(l.qty), -num(l.taxableAmount));
    const codeOf = new Map(branches.map((b) => [b.id, b.code]));
    for (const d of docs) {
      const sign = d.type === 'SALE' ? 1 : -1;
      for (const l of (d.lines as unknown as PushDoc['lines']) ?? []) add(l.productCode, l.productName, codeOf.get(d.branchId)!, sign * num(l.qty), sign * num(l.taxable));
    }
    const outlets = ['HQ', ...branches.map((b) => b.code)];
    const rows = [...acc.values()]
      .map((r) => ({ ...r, qty: r3(Object.values(r.byOutlet).reduce((a, o) => a + o.qty, 0)), value: r2(Object.values(r.byOutlet).reduce((a, o) => a + o.value, 0)) }))
      .sort((a, b) => b.value - a.value);
    return { from: f, to: t, outlets, rows };
  }

  /** Stock per product and outlet: head office now, branches as of their last sync. */
  async stockReport(user: SessionUser) {
    const branches = await this.hqOnly(user);
    const own = await this.stockByProduct(user.companyId);
    const stock = await this.prisma.branchStock.findMany({ where: { branchId: { in: branches.map((b) => b.id) } } });
    const acc = new Map<string, { code: string; name: string; byOutlet: Record<string, { qty: number; value: number }> }>();
    for (const s of own) acc.set(s.code, { code: s.code, name: s.name, byOutlet: { HQ: { qty: s.qty, value: s.value } } });
    const codeOf = new Map(branches.map((b) => [b.id, b.code]));
    for (const s of stock) {
      const row = acc.get(s.productCode) ?? { code: s.productCode, name: s.productName, byOutlet: {} };
      row.byOutlet[codeOf.get(s.branchId)!] = { qty: num(s.qty), value: num(s.value) };
      acc.set(s.productCode, row);
    }
    const rows = [...acc.values()]
      .map((r) => ({ ...r, qty: r3(Object.values(r.byOutlet).reduce((a, o) => a + o.qty, 0)), value: r2(Object.values(r.byOutlet).reduce((a, o) => a + o.value, 0)) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { outlets: ['HQ', ...branches.map((b) => b.code)], asOf: Object.fromEntries(branches.map((b) => [b.code, b.lastPushAt])), rows };
  }

  /** What customers owe at each outlet, with the largest balances. */
  async outstandingReport(user: SessionUser) {
    const branches = await this.hqOnly(user);
    const own = await this.outstanding.forParties(this.prisma, user.companyId, 'CUSTOMER', todayUtc());
    const ownRows = [...own.values()].filter((x) => Math.abs(x.balance) > 0.004);
    const theirs = await this.prisma.branchOutstanding.findMany({ where: { branchId: { in: branches.map((b) => b.id) } } });
    const outlets = [
      { code: 'HQ', outlet: 'Head office', customers: ownRows.length, balance: r2(ownRows.reduce((a, x) => a + x.balance, 0)), overdue: r2(ownRows.reduce((a, x) => a + x.overdueAmount, 0)), asOf: new Date() as Date | null },
      ...branches.map((b) => {
        const m = theirs.filter((x) => x.branchId === b.id);
        return { code: b.code, outlet: b.name, customers: m.length, balance: r2(m.reduce((a, x) => a + num(x.balance), 0)), overdue: r2(m.reduce((a, x) => a + num(x.overdue), 0)), asOf: m[0]?.asOf ?? b.lastPushAt };
      }),
    ];
    const codeOf = new Map(branches.map((b) => [b.id, b.code]));
    const top = [
      ...ownRows.map((x) => ({ outlet: 'HQ', partyName: x.partyName, balance: r2(x.balance), overdue: r2(x.overdueAmount) })),
      ...theirs.map((x) => ({ outlet: codeOf.get(x.branchId)!, partyName: x.partyName, balance: num(x.balance), overdue: num(x.overdue) })),
    ].sort((a, b) => b.balance - a.balance).slice(0, 50);
    return { outlets, total: { balance: r2(outlets.reduce((a, o) => a + o.balance, 0)), overdue: r2(outlets.reduce((a, o) => a + o.overdue, 0)) }, top };
  }
}

/** Staff pages: set-up, status, queue, consolidated reports. */
@Controller('sync')
export class SyncController {
  constructor(private readonly svc: SyncService) {}

  @Get('status') status(@CurrentUser() u: SessionUser) { return this.svc.status(u); }
  @Post('role') role(@CurrentUser() u: SessionUser, @Body() b: { role?: string }) { return this.svc.setRole(u, String(b?.role ?? '')); }
  @Post('branches') addBranch(@CurrentUser() u: SessionUser, @Body() b: { code?: string; name?: string }) { return this.svc.addBranch(u, b); }
  @Post('branches/:id/key') newKey(@CurrentUser() u: SessionUser, @Param('id', ParseIntPipe) id: number) { return this.svc.newKey(u, id); }
  @Post('branches/:id/active') active(@CurrentUser() u: SessionUser, @Param('id', ParseIntPipe) id: number, @Body() b: { active?: boolean }) { return this.svc.setBranchActive(u, id, !!b?.active); }
  @Post('connect') connect(@CurrentUser() u: SessionUser, @Body() b: { hqUrl?: string; branchCode?: string; branchKey?: string; sendFrom?: string; autoMinutes?: number }) { return this.svc.connect(u, b); }
  @Post('disconnect') disconnect(@CurrentUser() u: SessionUser) { return this.svc.disconnect(u); }
  @Post('auto') auto(@CurrentUser() u: SessionUser, @Body() b: { minutes?: number }) { return this.svc.setAuto(u, Number(b?.minutes ?? 0)); }
  @Post('now') now(@CurrentUser() u: SessionUser) { return this.svc.syncNow(u); }
  @Get('queue') queue(@CurrentUser() u: SessionUser, @Query('show') show?: string) { return this.svc.queue(u, show); }
  @Get('reports/sales') sales(@CurrentUser() u: SessionUser, @Query('from') f?: string, @Query('to') t?: string) { return this.svc.salesReport(u, f, t); }
  @Get('reports/items') items(@CurrentUser() u: SessionUser, @Query('from') f?: string, @Query('to') t?: string) { return this.svc.itemsReport(u, f, t); }
  @Get('reports/stock') stock(@CurrentUser() u: SessionUser) { return this.svc.stockReport(u); }
  @Get('reports/outstanding') outstanding(@CurrentUser() u: SessionUser) { return this.svc.outstandingReport(u); }
}

/** What branches call at head office (branch code + key, no staff sign-in). */
@Controller('sync/hq')
export class SyncHqController {
  constructor(private readonly svc: SyncService) {}

  @Public() @Get('hello') hello(@Headers('x-branch-code') code?: string, @Headers('x-branch-key') key?: string) { return this.svc.hqHello(code, key); }
  @Public() @Get('masters') masters(@Headers('x-branch-code') code?: string, @Headers('x-branch-key') key?: string, @Query('have') have?: string) { return this.svc.hqMasters(code, key, have); }
  @Public() @Post('push') push(@Headers('x-branch-code') code: string | undefined, @Headers('x-branch-key') key: string | undefined, @Body() body: PushBody) { return this.svc.hqPush(code, key, body); }
}
