-- CreateTable
CREATE TABLE "Voucher" (
    "id" SERIAL NOT NULL,
    "companyId" INTEGER NOT NULL,
    "fyId" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "partyId" INTEGER NOT NULL,
    "accountId" INTEGER NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'CASH',
    "amount" DECIMAL(14,2) NOT NULL,
    "chequeNo" TEXT,
    "chequeDate" DATE,
    "bankName" TEXT,
    "reference" TEXT,
    "narration" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SAVED',
    "createdBy" INTEGER NOT NULL,
    "updatedBy" INTEGER,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Voucher_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VoucherAllocation" (
    "id" SERIAL NOT NULL,
    "voucherId" INTEGER NOT NULL,
    "billType" TEXT NOT NULL,
    "billId" INTEGER,
    "billNo" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "VoucherAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Voucher_partyId_status_idx" ON "Voucher"("partyId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Voucher_companyId_fyId_type_docNo_key" ON "Voucher"("companyId", "fyId", "type", "docNo");

-- CreateIndex
CREATE INDEX "VoucherAllocation_billType_billId_idx" ON "VoucherAllocation"("billType", "billId");

-- AddForeignKey
ALTER TABLE "Voucher" ADD CONSTRAINT "Voucher_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "Party"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Voucher" ADD CONSTRAINT "Voucher_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Party"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VoucherAllocation" ADD CONSTRAINT "VoucherAllocation_voucherId_fkey" FOREIGN KEY ("voucherId") REFERENCES "Voucher"("id") ON DELETE CASCADE ON UPDATE CASCADE;
