import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

const PREFIX: Record<string, string> = { PURCHASE: 'PUR', SALE: 'INV', SALES_RETURN: 'SR', PURCHASE_RETURN: 'PR', RECEIPT: 'REC', PAYMENT: 'PAY', CREDIT_NOTE: 'CN', DEBIT_NOTE: 'DN', JOURNAL: 'JV', EXPENSE: 'EXP', SALES_ORDER: 'SO', QUOTATION: 'QT', PURCHASE_ORDER: 'PO', TRANSFER: 'ST', DELIVERY_CHALLAN: 'DC', STOCK_COUNT: 'SC', DISPATCH: 'DS', PRODUCTION: 'PRD' };

/** Hands out the next document number inside the caller's transaction, e.g. PUR/26-27/00001. */
@Injectable()
export class DocSequenceService {
  async next(tx: Prisma.TransactionClient, companyId: number, fyId: number, docType: string): Promise<string> {
    const year = await tx.financialYear.findUniqueOrThrow({ where: { id: fyId } });
    const y1 = String(year.startDate.getUTCFullYear()).slice(2);
    const y2 = String(year.endDate.getUTCFullYear()).slice(2);
    const prefix = `${PREFIX[docType] ?? docType}/${y1}-${y2}/`;
    // Atomic increment: concurrent saves never get the same number.
    const seq = await tx.docSequence.upsert({
      where: { companyId_fyId_docType: { companyId, fyId, docType } },
      create: { companyId, fyId, docType, prefix, nextNo: 2 },
      update: { nextNo: { increment: 1 } },
    });
    const n = seq.nextNo - 1;
    return `${seq.prefix}${String(n).padStart(5, '0')}`;
  }
}
