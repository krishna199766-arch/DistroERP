import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';

type Db = Prisma.TransactionClient | PrismaService;
const fmt = (d: Date) => d.toISOString().slice(0, 10).split('-').reverse().join('-');

/**
 * Period closing guard: nothing may be entered, changed or cancelled in a closed financial year
 * or on/before the day the books are locked up to (day end / month end).
 */
@Injectable()
export class PeriodService {
  constructor(private readonly prisma: PrismaService) {}

  async assertOpen(fyId: number, ...dates: (Date | null | undefined)[]) {
    await this.assertOpenIn(this.prisma, fyId, ...dates);
  }

  async assertOpenIn(db: Db, fyId: number, ...dates: (Date | null | undefined)[]) {
    const year = await db.financialYear.findUniqueOrThrow({ where: { id: fyId } });
    if (year.isClosed) throw new BadRequestException(`Financial year ${year.name} is closed.`);
    if (!year.lockedUpto) return;
    for (const d of dates) {
      if (d && d.getTime() <= year.lockedUpto.getTime()) {
        throw new BadRequestException(`Books are locked up to ${fmt(year.lockedUpto)}; ${fmt(d)} cannot be entered, changed or cancelled (Tools → Day end & period lock).`);
      }
    }
  }
}
