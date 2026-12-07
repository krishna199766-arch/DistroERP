-- CreateTable
CREATE TABLE "Journal" (
    "id" SERIAL NOT NULL,
    "companyId" INTEGER NOT NULL,
    "fyId" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "accountId" INTEGER,
    "mode" TEXT,
    "chequeNo" TEXT,
    "chequeDate" DATE,
    "reference" TEXT,
    "isInterState" BOOLEAN NOT NULL DEFAULT false,
    "amount" DECIMAL(14,2) NOT NULL,
    "narration" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SAVED',
    "createdBy" INTEGER NOT NULL,
    "updatedBy" INTEGER,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Journal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JournalLine" (
    "id" SERIAL NOT NULL,
    "journalId" INTEGER NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "ledgerId" INTEGER NOT NULL,
    "debit" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "credit" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "gstPct" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "taxAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "narration" TEXT,

    CONSTRAINT "JournalLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Journal_companyId_fyId_type_docNo_key" ON "Journal"("companyId", "fyId", "type", "docNo");

-- AddForeignKey
ALTER TABLE "Journal" ADD CONSTRAINT "Journal_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Party"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_journalId_fkey" FOREIGN KEY ("journalId") REFERENCES "Journal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JournalLine" ADD CONSTRAINT "JournalLine_ledgerId_fkey" FOREIGN KEY ("ledgerId") REFERENCES "Party"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
