import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma.service';
import { SessionUser } from '../auth/auth.types';

/** Records who changed what, with before/after values. */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async log(user: SessionUser | null, entity: string, entityId: string, action: string, before?: unknown, after?: unknown) {
    await this.prisma.auditLog.create({
      data: {
        companyId: user?.companyId,
        userId: user?.userId,
        entity,
        entityId,
        action,
        before: before === undefined ? Prisma.JsonNull : (JSON.parse(JSON.stringify(before)) as Prisma.InputJsonValue),
        after: after === undefined ? Prisma.JsonNull : (JSON.parse(JSON.stringify(after)) as Prisma.InputJsonValue),
      },
    });
  }
}
