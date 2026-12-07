import { BadRequestException, Body, Controller, Get, Injectable, NotFoundException, Param, ParseIntPipe, Put } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { AuditService } from '../common/audit.service';
import { SyncGuardService } from '../sync/sync-guard.service';
import { PermissionsService } from '../auth/permissions.service';
import { CurrentUser, SessionUser } from '../auth/auth.types';

const MENU = 'master.priceList';
const r2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;

/** A price level's list: every product with its standard rate, MRP and the level's own rate (if set). */
@Injectable()
export class PriceListService {
  constructor(private readonly prisma: PrismaService, private readonly permissions: PermissionsService, private readonly audit: AuditService, private readonly syncGuard: SyncGuardService) {}

  private async level(user: SessionUser, id: number) {
    const l = await this.prisma.priceLevel.findFirst({ where: { id, companyId: user.companyId } });
    if (!l) throw new NotFoundException('Price level not found');
    return l;
  }

  async get(user: SessionUser, levelId: number) {
    await this.permissions.require(user, MENU, 'view');
    const level = await this.level(user, levelId);
    const [products, rates] = await Promise.all([
      this.prisma.product.findMany({
        where: { companyId: user.companyId, isActive: true, allowSale: true },
        orderBy: { name: 'asc' },
        select: { id: true, code: true, name: true, mrp: true, saleRate: true, costRate: true, manufacturer: { select: { name: true } } },
      }),
      this.prisma.priceListRate.findMany({ where: { priceLevelId: level.id } }),
    ]);
    const d = Number(level.discPct);
    return {
      level: { id: level.id, code: level.code, name: level.name, discPct: d },
      rows: products.map((p) => {
        const listed = rates.find((r) => r.productId === p.id);
        const std = Number(p.saleRate);
        return {
          productId: p.id, code: p.code, name: p.name, manufacturer: p.manufacturer?.name ?? '', mrp: Number(p.mrp), standardRate: std, costRate: Number(p.costRate),
          listRate: listed ? Number(listed.rate) : null,
          // What the level actually charges when no list rate is set
          effectiveRate: listed ? Number(listed.rate) : d > 0 ? r2(std * (1 - d / 100)) : std,
        };
      }),
    };
  }

  /** Set or clear list rates (rate empty or 0 clears it, so the level's % or the standard rate applies). */
  async save(user: SessionUser, levelId: number, body: { rates: { productId: number; rate: number | string | null }[] }) {
    await this.syncGuard.assertPricesEditable(user.companyId);
    await this.permissions.require(user, MENU, 'edit');
    const level = await this.level(user, levelId);
    const rows = Array.isArray(body?.rates) ? body.rates : [];
    const products = await this.prisma.product.findMany({ where: { companyId: user.companyId, id: { in: rows.map((r) => Number(r.productId)).filter(Number.isInteger) } }, select: { id: true, name: true, mrp: true } });
    const errors: string[] = [];
    for (const r of rows) {
      const p = products.find((x) => x.id === Number(r.productId));
      const rate = r.rate === '' || r.rate == null ? 0 : Number(r.rate);
      if (!p) errors.push(`Product ${r.productId} not found.`);
      else if (!Number.isFinite(rate) || rate < 0) errors.push(`${p.name}: rate cannot be negative.`);
    }
    if (errors.length) throw new BadRequestException(errors);
    let set = 0;
    let cleared = 0;
    await this.prisma.$transaction(async (tx) => {
      for (const r of rows) {
        const rate = r.rate === '' || r.rate == null ? 0 : Number(r.rate);
        const where = { priceLevelId_productId: { priceLevelId: level.id, productId: Number(r.productId) } };
        if (rate > 0) {
          await tx.priceListRate.upsert({ where, create: { priceLevelId: level.id, productId: Number(r.productId), rate: new Prisma.Decimal(String(r2(rate))) }, update: { rate: new Prisma.Decimal(String(r2(rate))) } });
          set++;
        } else if (await tx.priceListRate.findUnique({ where })) {
          await tx.priceListRate.delete({ where });
          cleared++;
        }
      }
    });
    await this.audit.log(user, 'Price list', String(level.id), 'UPDATE', undefined, { level: level.name, set, cleared });
    return { set, cleared, ...(await this.get(user, levelId)) };
  }
}

@Controller('price-lists')
export class PriceListController {
  constructor(private readonly lists: PriceListService) {}

  @Get(':levelId')
  get(@CurrentUser() user: SessionUser, @Param('levelId', ParseIntPipe) levelId: number) {
    return this.lists.get(user, levelId);
  }

  @Put(':levelId')
  save(@CurrentUser() user: SessionUser, @Param('levelId', ParseIntPipe) levelId: number, @Body() body: { rates: { productId: number; rate: number | string | null }[] }) {
    return this.lists.save(user, levelId, body);
  }
}
