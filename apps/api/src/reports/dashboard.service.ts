import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma.service';
import { PermissionsService } from '../auth/permissions.service';
import { SessionUser } from '../auth/auth.types';
import { r2 } from '../purchase/purchase-calc';

const DAY = 86400000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const n = (v: unknown) => Number(v ?? 0);

/**
 * The home dashboard: today's sales, collections, purchases and cash & bank balance.
 * Each box is computed only if the user may open the screen it summarises.
 */
@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
  ) {}

  private async can(user: SessionUser, menu: string) {
    try {
      await this.permissions.require(user, menu, 'view');
      return true;
    } catch {
      return false;
    }
  }

  async get(user: SessionUser, on?: string) {
    const c = user.companyId;
    const year = await this.prisma.financialYear.findUniqueOrThrow({ where: { id: user.fyId } });
    const now = new Date(`${(on && /^\d{4}-\d{2}-\d{2}$/.test(on) ? on : iso(new Date()))}T00:00:00Z`);
    // Outside the selected year, look at its last day instead of an empty today.
    const today = now > year.endDate ? year.endDate : now < year.startDate ? year.startDate : now;
    const yesterday = new Date(today.getTime() - DAY);
    const [canSale, canPurchase, canReceipt, canCash] = await Promise.all(
      ['inventory.sale', 'inventory.purchase', 'accounts.receipt', 'accounts.cashbook'].map((m) => this.can(user, m)),
    );

    const out: Record<string, unknown> = { today: iso(today), isToday: iso(today) === iso(now) };

    // ---- Today ----
    const tiles: { key: string; label: string; value: number; count?: number; previous?: number; link: string }[] = [];
    if (canSale) {
      const [t, y] = await Promise.all([
        this.prisma.sale.aggregate({ where: { companyId: c, status: 'SAVED', docDate: today }, _sum: { netAmount: true }, _count: true }),
        this.prisma.sale.aggregate({ where: { companyId: c, status: 'SAVED', docDate: yesterday }, _sum: { netAmount: true } }),
      ]);
      tiles.push({ key: 'sales', label: 'Sales today', value: n(t._sum.netAmount), count: t._count, previous: n(y._sum.netAmount), link: '/sales' });
    }
    if (canReceipt) {
      const [t, y] = await Promise.all([
        this.prisma.voucher.aggregate({ where: { companyId: c, type: 'RECEIPT', status: 'SAVED', docDate: today }, _sum: { amount: true }, _count: true }),
        this.prisma.voucher.aggregate({ where: { companyId: c, type: 'RECEIPT', status: 'SAVED', docDate: yesterday }, _sum: { amount: true } }),
      ]);
      tiles.push({ key: 'collections', label: 'Collections today', value: n(t._sum.amount), count: t._count, previous: n(y._sum.amount), link: '/receipts' });
    }
    if (canPurchase) {
      const t = await this.prisma.purchase.aggregate({ where: { companyId: c, status: 'SAVED', docDate: today }, _sum: { netAmount: true }, _count: true });
      tiles.push({ key: 'purchases', label: 'Purchases today', value: n(t._sum.netAmount), count: t._count, link: '/purchases' });
    }
    if (canCash) {
      const accounts = await this.prisma.party.findMany({ where: { companyId: c, type: { in: ['CASH', 'BANK'] } }, select: { id: true, name: true, type: true, openingBalance: true, openingDrCr: true } });
      const sums = await this.prisma.ledgerEntry.groupBy({ by: ['ledgerId'], where: { companyId: c, ledgerId: { in: accounts.map((a) => a.id) }, date: { lte: today } }, _sum: { debit: true, credit: true } });
      const list = accounts.map((a) => {
        const s = sums.find((x) => x.ledgerId === a.id);
        return { id: a.id, name: a.name, type: a.type, balance: r2(n(a.openingBalance) * (a.openingDrCr === 'CR' ? -1 : 1) + n(s?._sum.debit) - n(s?._sum.credit)) };
      });
      out.cashBank = list;
      tiles.push({ key: 'cash', label: 'Cash & bank balance', value: r2(list.reduce((t, a) => t + a.balance, 0)), link: '/books/cashbook' });
    }
    out.tiles = tiles;

    return out;
  }
}
