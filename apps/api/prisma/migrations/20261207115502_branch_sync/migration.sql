-- CreateTable
CREATE TABLE "SyncConfig" (
    "id" SERIAL NOT NULL,
    "companyId" INTEGER NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'STANDALONE',
    "branchCode" TEXT,
    "hqUrl" TEXT,
    "branchKey" TEXT,
    "autoMinutes" INTEGER NOT NULL DEFAULT 15,
    "pullVersion" TEXT,
    "lastPullAt" TIMESTAMP(3),
    "collectedUpto" TIMESTAMP(3),
    "lastPushAt" TIMESTAMP(3),
    "lastAttemptAt" TIMESTAMP(3),
    "lastError" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SyncConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncOutbox" (
    "id" SERIAL NOT NULL,
    "companyId" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "refId" INTEGER NOT NULL,
    "docNo" TEXT NOT NULL,
    "version" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "SyncOutbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncLog" (
    "id" SERIAL NOT NULL,
    "companyId" INTEGER NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "direction" TEXT NOT NULL,
    "branchCode" TEXT,
    "ok" BOOLEAN NOT NULL DEFAULT true,
    "summary" TEXT NOT NULL,
    "conflicts" JSONB,

    CONSTRAINT "SyncLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncBranch" (
    "id" SERIAL NOT NULL,
    "companyId" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastSeenAt" TIMESTAMP(3),
    "lastPushAt" TIMESTAMP(3),
    "pullVersion" TEXT,
    "queueLength" INTEGER NOT NULL DEFAULT 0,
    "createdBy" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SyncBranch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BranchDoc" (
    "id" SERIAL NOT NULL,
    "branchId" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "partyCode" TEXT,
    "partyName" TEXT NOT NULL,
    "partyGstin" TEXT,
    "billType" TEXT,
    "taxable" DECIMAL(14,2) NOT NULL,
    "tax" DECIMAL(14,2) NOT NULL,
    "net" DECIMAL(14,2) NOT NULL,
    "status" TEXT NOT NULL,
    "version" TIMESTAMP(3) NOT NULL,
    "lines" JSONB NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BranchDoc_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BranchStock" (
    "id" SERIAL NOT NULL,
    "branchId" INTEGER NOT NULL,
    "productCode" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "qty" DECIMAL(14,3) NOT NULL,
    "value" DECIMAL(14,2) NOT NULL,
    "asOf" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BranchStock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BranchOutstanding" (
    "id" SERIAL NOT NULL,
    "branchId" INTEGER NOT NULL,
    "partyCode" TEXT NOT NULL,
    "partyName" TEXT NOT NULL,
    "balance" DECIMAL(14,2) NOT NULL,
    "overdue" DECIMAL(14,2) NOT NULL,
    "asOf" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BranchOutstanding_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SyncConfig_companyId_key" ON "SyncConfig"("companyId");

-- CreateIndex
CREATE INDEX "SyncOutbox_companyId_status_idx" ON "SyncOutbox"("companyId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "SyncOutbox_companyId_type_refId_version_key" ON "SyncOutbox"("companyId", "type", "refId", "version");

-- CreateIndex
CREATE INDEX "SyncLog_companyId_at_idx" ON "SyncLog"("companyId", "at");

-- CreateIndex
CREATE UNIQUE INDEX "SyncBranch_code_key" ON "SyncBranch"("code");

-- CreateIndex
CREATE INDEX "BranchDoc_branchId_docDate_idx" ON "BranchDoc"("branchId", "docDate");

-- CreateIndex
CREATE UNIQUE INDEX "BranchDoc_branchId_type_docNo_key" ON "BranchDoc"("branchId", "type", "docNo");

-- CreateIndex
CREATE UNIQUE INDEX "BranchStock_branchId_productCode_key" ON "BranchStock"("branchId", "productCode");

-- CreateIndex
CREATE UNIQUE INDEX "BranchOutstanding_branchId_partyCode_key" ON "BranchOutstanding"("branchId", "partyCode");

-- AddForeignKey
ALTER TABLE "BranchDoc" ADD CONSTRAINT "BranchDoc_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "SyncBranch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BranchStock" ADD CONSTRAINT "BranchStock_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "SyncBranch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BranchOutstanding" ADD CONSTRAINT "BranchOutstanding_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "SyncBranch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

