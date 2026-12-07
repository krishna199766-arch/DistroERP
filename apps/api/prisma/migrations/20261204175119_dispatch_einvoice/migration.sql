-- AlterTable
ALTER TABLE "Sale" ADD COLUMN     "ackDate" TIMESTAMP(3),
ADD COLUMN     "ackNo" TEXT,
ADD COLUMN     "distanceKm" INTEGER,
ADD COLUMN     "ewbDate" TIMESTAMP(3),
ADD COLUMN     "ewbNo" TEXT,
ADD COLUMN     "ewbValidUpto" TIMESTAMP(3),
ADD COLUMN     "irn" TEXT,
ADD COLUMN     "irnCancelReason" TEXT,
ADD COLUMN     "irnCancelledAt" TIMESTAMP(3),
ADD COLUMN     "irnStatus" TEXT,
ADD COLUMN     "signedQr" TEXT,
ADD COLUMN     "transDocDate" DATE,
ADD COLUMN     "transDocNo" TEXT,
ADD COLUMN     "transMode" TEXT,
ADD COLUMN     "transporterId" TEXT,
ADD COLUMN     "transporterName" TEXT,
ADD COLUMN     "vehicleNo" TEXT,
ADD COLUMN     "vehicleType" TEXT;

-- CreateTable
CREATE TABLE "Dispatch" (
    "id" SERIAL NOT NULL,
    "companyId" INTEGER NOT NULL,
    "fyId" INTEGER NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "vehicleNo" TEXT,
    "driverName" TEXT,
    "driverMobile" TEXT,
    "deliveryBy" TEXT,
    "route" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PLANNED',
    "remarks" TEXT,
    "loadedAt" TIMESTAMP(3),
    "dispatchedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "createdBy" INTEGER NOT NULL,
    "updatedBy" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Dispatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DispatchItem" (
    "id" SERIAL NOT NULL,
    "dispatchId" INTEGER NOT NULL,
    "seq" INTEGER NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceId" INTEGER NOT NULL,
    "docNo" TEXT NOT NULL,
    "partyId" INTEGER NOT NULL,
    "partyName" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "packages" INTEGER NOT NULL DEFAULT 0,
    "checked" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "deliveredAt" TIMESTAMP(3),
    "receivedBy" TEXT,
    "collected" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "reason" TEXT,

    CONSTRAINT "DispatchItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Dispatch_companyId_status_idx" ON "Dispatch"("companyId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Dispatch_companyId_fyId_docNo_key" ON "Dispatch"("companyId", "fyId", "docNo");

-- CreateIndex
CREATE INDEX "DispatchItem_sourceType_sourceId_idx" ON "DispatchItem"("sourceType", "sourceId");

-- AddForeignKey
ALTER TABLE "DispatchItem" ADD CONSTRAINT "DispatchItem_dispatchId_fkey" FOREIGN KEY ("dispatchId") REFERENCES "Dispatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;


