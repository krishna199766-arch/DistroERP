import { StockService } from '../stock/stock.service';
import { BadRequestException, Body, Controller, Delete, Get, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Param, Post, Query, Res } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync, createReadStream } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Response } from 'express';
import { PrismaService } from '../prisma.service';
import { PermissionsService } from '../auth/permissions.service';
import { AuditService } from '../common/audit.service';
import { CurrentUser, SessionUser } from '../auth/auth.types';
import { BooksService } from '../accounts/books.service';

const r2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;
const n = (v: unknown) => Number(v ?? 0);
/** Backup files are named distro_erp_YYYYMMDD_HHMMSS[_note].dump; nothing else can be read or restored. */
const SAFE_NAME = /^distro_erp_\d{8}_\d{6}(_[a-z0-9-]{1,30})?\.dump$/;
const DAY = 86400000;

/**
 * Admin tools: the change log (who changed what, before and after), a data check that the books, stock and bills
 * agree with each other, and database backups (manual, daily automatic, download, restore).
 */
@Injectable()
export class AdminService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Backup');
  private timer: NodeJS.Timeout | null = null;
  readonly dir = resolve(process.env.BACKUP_DIR || join(process.cwd(), 'backups'));
  private readonly bin = process.env.PG_BIN || (existsSync('C:\\Program Files\\PostgreSQL\\18\\bin') ? 'C:\\Program Files\\PostgreSQL\\18\\bin' : '');
  private readonly keep = Math.max(3, Number(process.env.BACKUP_KEEP) || 14);

  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
    private readonly audit: AuditService,
    private readonly books: BooksService,
    private readonly stock: StockService,
  ) {}

  // ───────────── Daily automatic backup ─────────────

  onModuleInit() {
    if (process.env.BACKUP_AUTO === 'false') return;
    // Check every hour; back up when the newest backup is more than a day old.
    const tick = () => this.autoBackup().catch((e) => this.log.warn(`Automatic backup failed: ${(e as Error).message}`));
    this.timer = setInterval(tick, 3600_000);
    setTimeout(tick, 60_000);
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }
  private async autoBackup() {
    const newest = this.files()[0];
    if (newest && Date.now() - newest.at.getTime() < DAY) return;
    const f = await this.dump('auto');
    this.log.log(`Automatic backup ${f.name} (${Math.round(f.size / 1024)} KB)`);
    this.prune();
  }
  /** Keep the newest N automatic backups; manual ones are kept until deleted. */
  private prune() {
    const autos = this.files().filter((f) => f.name.endsWith('_auto.dump'));
    for (const f of autos.slice(this.keep)) unlinkSync(join(this.dir, f.name));
  }

  // ───────────── Backups ─────────────

  private db() {
    const url = process.env.DATABASE_URL;
    if (!url) throw new BadRequestException('DATABASE_URL is not set.');
    const u = new URL(url);
    return { host: u.hostname, port: u.port || '5432', user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), database: u.pathname.replace(/^\//, '').split('?')[0] };
  }
  private tool(name: 'pg_dump' | 'pg_restore') {
    const exe = this.bin ? join(this.bin, process.platform === 'win32' ? `${name}.exe` : name) : name;
    if (this.bin && !existsSync(exe)) throw new BadRequestException(`${name} not found in ${this.bin}. Set PG_BIN in apps/api/.env to PostgreSQL's bin folder.`);
    return exe;
  }
  private run(exe: string, args: string[]) {
    const d = this.db();
    return new Promise<void>((ok, fail) => {
      execFile(exe, args, { env: { ...process.env, PGPASSWORD: d.password }, timeout: 10 * 60_000, windowsHide: true, maxBuffer: 10 * 1024 * 1024 }, (err, _out, stderr) => {
        if (err) fail(new BadRequestException(`${exe.split(/[\\/]/).pop()} failed: ${String(stderr || err.message).trim().slice(0, 400)}`));
        else ok();
      });
    });
  }
  files() {
    if (!existsSync(this.dir)) return [];
    return readdirSync(this.dir)
      .filter((f) => SAFE_NAME.test(f))
      .map((f) => { const s = statSync(join(this.dir, f)); return { name: f, size: s.size, at: s.mtime, auto: f.endsWith('_auto.dump') }; })
      .sort((a, b) => b.at.getTime() - a.at.getTime());
  }
  private async dump(note?: string) {
    mkdirSync(this.dir, { recursive: true });
    // Local time in the name, as people read it: distro_erp_20261204_163450
    const d0 = new Date();
    const p2 = (x: number) => String(x).padStart(2, '0');
    const stamp = `${d0.getFullYear()}${p2(d0.getMonth() + 1)}${p2(d0.getDate())}_${p2(d0.getHours())}${p2(d0.getMinutes())}${p2(d0.getSeconds())}`;
    const clean = note ? `_${note.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '').slice(0, 30)}` : '';
    const name = `distro_erp_${stamp}${clean}.dump`;
    const d = this.db();
    // Custom format: compressed, restorable table by table with pg_restore
    await this.run(this.tool('pg_dump'), ['-h', d.host, '-p', d.port, '-U', d.user, '-d', d.database, '-F', 'c', '-f', join(this.dir, name)]);
    const s = statSync(join(this.dir, name));
    return { name, size: s.size, at: s.mtime };
  }

  async list(user: SessionUser) {
    await this.permissions.require(user, 'tools.backup', 'view');
    return { dir: this.dir, keep: this.keep, auto: process.env.BACKUP_AUTO !== 'false', files: this.files() };
  }
  async create(user: SessionUser, note?: string) {
    await this.permissions.require(user, 'tools.backup', 'add');
    const f = await this.dump(note || 'manual');
    await this.audit.log(user, 'Backup', f.name, 'CREATE', undefined, { size: f.size });
    return f;
  }
  private path(name: string) {
    if (!SAFE_NAME.test(name)) throw new BadRequestException('Not a backup file name.');
    const p = join(this.dir, name);
    if (!existsSync(p)) throw new NotFoundException('Backup not found');
    return p;
  }
  async download(user: SessionUser, name: string, res: Response) {
    await this.permissions.require(user, 'tools.backup', 'view');
    const p = this.path(name);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    createReadStream(p).pipe(res);
  }
  async remove(user: SessionUser, name: string) {
    await this.permissions.require(user, 'tools.backup', 'delete');
    unlinkSync(this.path(name));
    await this.audit.log(user, 'Backup', name, 'DELETE');
    return { ok: true };
  }
  /**
   * Restore a backup over the current database. A safety backup of the current data is taken first, and the
   * caller must type RESTORE. Everyone should sign in again afterwards.
   */
  async restore(user: SessionUser, name: string, confirm?: string) {
    await this.permissions.require(user, 'tools.backup', 'edit');
    if (!user.isSystemRole) throw new BadRequestException('Only a system administrator can restore a backup.');
    if (confirm !== 'RESTORE') throw new BadRequestException('Type RESTORE to confirm: everything entered after this backup will be replaced.');
    const p = this.path(name);
    const safety = await this.dump('before-restore');
    const d = this.db();
    await this.run(this.tool('pg_restore'), ['-h', d.host, '-p', d.port, '-U', d.user, '-d', d.database, '--clean', '--if-exists', '--no-owner', '-1', p]);
    await this.audit.log(user, 'Backup', name, 'RESTORE', undefined, { safetyBackup: safety.name });
    return { restored: name, safetyBackup: safety.name };
  }

  // ───────────── Change log ─────────────

  async auditLog(user: SessionUser, q: { from?: string; to?: string; userId?: string; entity?: string; action?: string; search?: string; skip?: string }) {
    await this.permissions.require(user, 'security.audit', 'view');
    const where: Prisma.AuditLogWhereInput = { OR: [{ companyId: user.companyId }, { companyId: null }] };
    const f = q.from ? new Date(`${q.from.slice(0, 10)}T00:00:00Z`) : null;
    const t = q.to ? new Date(`${q.to.slice(0, 10)}T23:59:59.999Z`) : null;
    if (f || t) where.at = { ...(f && !Number.isNaN(f.getTime()) ? { gte: f } : {}), ...(t && !Number.isNaN(t.getTime()) ? { lte: t } : {}) };
    if (q.userId) where.userId = Number(q.userId);
    if (q.entity) where.entity = q.entity;
    if (q.action) where.action = q.action;
    if (q.search?.trim()) where.entityId = { contains: q.search.trim() };
    const skip = Math.max(0, Number(q.skip) || 0);
    const [rows, total, users, entities] = await Promise.all([
      this.prisma.auditLog.findMany({ where, orderBy: { id: 'desc' }, take: 100, skip }),
      this.prisma.auditLog.count({ where }),
      this.prisma.user.findMany({ select: { id: true, username: true, fullName: true } }),
      this.prisma.auditLog.groupBy({ by: ['entity'], where: { OR: [{ companyId: user.companyId }, { companyId: null }] }, _count: true }),
    ]);
    return {
      total, skip,
      users: users.map((u) => ({ id: u.id, name: u.fullName || u.username })),
      entities: entities.map((e) => e.entity).sort(),
      rows: rows.map((r) => ({ ...r, user: users.find((u) => u.id === r.userId)?.fullName ?? (r.userId ? `#${r.userId}` : 'system') })),
    };
  }

  // ───────────── Data check ─────────────

  /** Cross-checks between books, documents, stock and bills. Each check lists up to 10 problems. */
  async verify(user: SessionUser) {
    await this.permissions.require(user, 'tools.verify', 'view');
    const c = user.companyId;
    const checks: { name: string; ok: boolean; detail: string; items: string[] }[] = [];
    const add = (name: string, items: string[], okDetail: string, badDetail: string) => checks.push({ name, ok: !items.length, detail: items.length ? badDetail.replace('{n}', String(items.length)) : okDetail, items: items.slice(0, 10) });

    // 1. Trial balance
    const tb = await this.books.trialBalance(user);
    checks.push({ name: 'Trial balance tallies', ok: tb.balanced, detail: tb.balanced ? `Debit = credit = ₹ ${tb.totalDebit.toFixed(2)}` : `Debit ₹ ${tb.totalDebit.toFixed(2)} vs credit ₹ ${tb.totalCredit.toFixed(2)}`, items: [] });

    // 2. Every posted document balances
    const sums = await this.prisma.ledgerEntry.groupBy({ by: ['sourceType', 'sourceId', 'docNo'], where: { companyId: c }, _sum: { debit: true, credit: true } });
    add('Every document\'s entries balance', sums.filter((s) => Math.abs(n(s._sum.debit) - n(s._sum.credit)) > 0.004).map((s) => `${s.docNo}: Dr ${n(s._sum.debit).toFixed(2)} ≠ Cr ${n(s._sum.credit).toFixed(2)}`),
      `${sums.length} documents, each Dr = Cr`, '{n} documents do not balance; use Rebuild books on the trial balance');

    // 3. Saved documents are in the books, cancelled ones are not
    const posted = new Set(sums.map((s) => `${s.sourceType}:${s.sourceId}`));
    const [sales, purchases, rets, vouchers, journals] = await Promise.all([
      this.prisma.sale.findMany({ where: { companyId: c }, select: { id: true, docNo: true, status: true } }),
      this.prisma.purchase.findMany({ where: { companyId: c }, select: { id: true, docNo: true, status: true } }),
      this.prisma.returnDoc.findMany({ where: { companyId: c }, select: { id: true, docNo: true, status: true, kind: true } }),
      this.prisma.voucher.findMany({ where: { companyId: c, sourceType: null }, select: { id: true, docNo: true, status: true, type: true } }),
      this.prisma.journal.findMany({ where: { companyId: c }, select: { id: true, docNo: true, status: true, type: true } }),
    ]);
    const docs = [
      ...sales.map((d) => ({ ...d, src: 'SALE' })), ...purchases.map((d) => ({ ...d, src: 'PURCHASE' })),
      ...rets.map((d) => ({ ...d, src: d.kind === 'SALES' ? 'SALES_RETURN' : 'PURCHASE_RETURN' })),
      ...vouchers.map((d) => ({ ...d, src: d.type })), ...journals.map((d) => ({ ...d, src: d.type })),
    ];
    add('Saved documents are posted, cancelled ones are not',
      docs.filter((d) => (d.status === 'SAVED' || d.status === 'BOUNCED') !== posted.has(`${d.src}:${d.id}`)).map((d) => `${d.docNo} (${d.status.toLowerCase()}) ${d.status === 'SAVED' ? 'has no ledger entries' : 'still has ledger entries'}`),
      `${docs.length} documents checked`, '{n} documents out of step with the books; use Rebuild books');

    // 4. Stock: no batch below zero; cancelled documents left no stock movements
    const stock = await this.prisma.stockMovement.groupBy({ by: ['batchId'], where: { companyId: c }, _sum: { qtyIn: true } });
    const negative = (await this.stock.batchQtyByGodown(this.prisma, c, stock.map((s) => s.batchId))).filter((s) => s.qty < -0.0005);
    const [negBatches, godowns] = await Promise.all([
      negative.length ? this.prisma.batch.findMany({ where: { id: { in: negative.map((x) => x.batchId) } }, include: { product: { select: { name: true } } } }) : Promise.resolve([]),
      this.prisma.godown.findMany({ where: { companyId: c } }),
    ]);
    add('No batch has negative stock in any godown', negative.map((x) => { const b = negBatches.find((y) => y.id === x.batchId); return `${b?.product.name} batch ${b?.batchNo} in ${godowns.find((g) => g.id === x.godownId)?.name}: ${x.qty}`; }),
      `${stock.length} batches checked in ${godowns.length} godowns`, '{n} batch / godown pairs below zero');
    const cancelledIds = (src: string, list: { id: number; status: string }[]) => list.filter((d) => d.status === 'CANCELLED').map((d) => ({ src, id: d.id }));
    const [transfers, challans, counts] = await Promise.all([
      this.prisma.stockTransfer.findMany({ where: { companyId: c, status: 'CANCELLED' }, select: { id: true, status: true } }),
      this.prisma.deliveryChallan.findMany({ where: { companyId: c, status: 'CANCELLED' }, select: { id: true, status: true } }),
      this.prisma.stockCount.findMany({ where: { companyId: c, status: { in: ['CANCELLED', 'DRAFT'] } }, select: { id: true, status: true } }),
    ]);
    const deadDocs = [
      ...cancelledIds('SALE', sales), ...cancelledIds('PURCHASE', purchases), ...rets.filter((r) => r.status === 'CANCELLED').map((r) => ({ src: r.kind === 'SALES' ? 'SALES_RETURN' : 'PURCHASE_RETURN', id: r.id })),
      ...cancelledIds('TRANSFER', transfers), ...cancelledIds('DELIVERY_CHALLAN', challans), ...counts.map((x) => ({ src: 'STOCK_COUNT', id: x.id })),
    ];
    const leftovers = deadDocs.length ? await this.prisma.stockMovement.findMany({ where: { OR: deadDocs.map((d) => ({ sourceType: d.src, sourceId: d.id })) }, select: { sourceType: true, sourceId: true } }) : [];
    add('Cancelled documents left no stock behind', [...new Set(leftovers.map((l) => `${l.sourceType} #${l.sourceId}`))], `${deadDocs.length} cancelled documents checked`, '{n} cancelled documents still move stock');

    // 5. Bills and payments: no voucher applies more than its amount, no bill is settled beyond its amount
    const vs = await this.prisma.voucher.findMany({ where: { companyId: c, status: 'SAVED' }, include: { allocations: true } });
    add('No receipt/payment is applied beyond its amount',
      vs.filter((v) => v.allocations.reduce((s, a) => s + n(a.amount), 0) > n(v.amount) + 0.004).map((v) => `${v.docNo}: applied ${v.allocations.reduce((s, a) => s + n(a.amount), 0).toFixed(2)} of ${n(v.amount).toFixed(2)}`),
      `${vs.length} vouchers checked`, '{n} vouchers over-applied');
    const paid = new Map<string, number>();
    for (const v of vs) for (const a of v.allocations) if (a.billId) paid.set(`${a.billType}:${a.billId}`, r2((paid.get(`${a.billType}:${a.billId}`) ?? 0) + n(a.amount)));
    const bills = [
      ...(await this.prisma.sale.findMany({ where: { companyId: c, status: 'SAVED' }, select: { id: true, docNo: true, netAmount: true } })).map((b) => ({ key: `SALE:${b.id}`, docNo: b.docNo, net: n(b.netAmount) })),
      ...(await this.prisma.purchase.findMany({ where: { companyId: c, status: 'SAVED' }, select: { id: true, docNo: true, netAmount: true } })).map((b) => ({ key: `PURCHASE:${b.id}`, docNo: b.docNo, net: n(b.netAmount) })),
    ];
    add('No bill is settled beyond its amount', bills.filter((b) => (paid.get(b.key) ?? 0) > b.net + 0.004).map((b) => `${b.docNo}: settled ${paid.get(b.key)!.toFixed(2)} of ${b.net.toFixed(2)}`),
      `${bills.length} bills checked`, '{n} bills over-settled');
    const deadBills = new Set([...sales.filter((s) => s.status === 'CANCELLED').map((s) => `SALE:${s.id}`), ...purchases.filter((p) => p.status === 'CANCELLED').map((p) => `PURCHASE:${p.id}`)]);
    add('No money is applied to a cancelled bill', [...paid.keys()].filter((k) => deadBills.has(k)).map((k) => `${k} has ₹ ${paid.get(k)!.toFixed(2)} applied`), 'none', '{n} cancelled bills still have money applied');

    const problems = checks.filter((x) => !x.ok).map((x) => x.name);
    await this.audit.log(user, 'Data check', String(c), 'RUN', undefined, { checks: checks.length, problems: problems.length, ...(problems.length ? { problemChecks: problems } : {}) });
    return { at: new Date(), ok: checks.every((x) => x.ok), checks };
  }
}

@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('audit')
  audit(@CurrentUser() user: SessionUser, @Query() q: Record<string, string>) {
    return this.admin.auditLog(user, q);
  }

  @Get('verify')
  verify(@CurrentUser() user: SessionUser) {
    return this.admin.verify(user);
  }

  @Get('backups')
  list(@CurrentUser() user: SessionUser) {
    return this.admin.list(user);
  }

  @Post('backups')
  create(@CurrentUser() user: SessionUser, @Body() body: { note?: string }) {
    return this.admin.create(user, body?.note);
  }

  @Get('backups/:name')
  download(@CurrentUser() user: SessionUser, @Param('name') name: string, @Res() res: Response) {
    return this.admin.download(user, name, res);
  }

  @Delete('backups/:name')
  remove(@CurrentUser() user: SessionUser, @Param('name') name: string) {
    return this.admin.remove(user, name);
  }

  @Post('backups/:name/restore')
  restore(@CurrentUser() user: SessionUser, @Param('name') name: string, @Body() body: { confirm?: string }) {
    return this.admin.restore(user, name, body?.confirm);
  }
}
