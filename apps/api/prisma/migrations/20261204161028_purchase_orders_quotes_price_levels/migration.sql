-- DropIndex
DROP INDEX "SalesOrder_companyId_fyId_docNo_key";

-- DropIndex
DROP INDEX "SalesOrder_companyId_status_docDate_idx";

-- AlterTable
ALTER TABLE "Party" ADD COLUMN     "priceLevelId" INTEGER;

-- AlterTable
ALTER TABLE "PurchaseLine" ADD COLUMN     "poLineId" INTEGER;

-- AlterTable
ALTER TABLE "SalesOrder" ADD COLUMN     "convertedToId" INTEGER,
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'ORDER',
ADD COLUMN     "sourceQuoteId" INTEGER,
ADD COLUMN     "validUntil" DATE;

-- AlterTable
ALTER TABLE "Scheme" ADD COLUMN     "slabs" JSONB;

-- CreateTable
CREATE TABLE "PurchaseOrder" (
    "id" SERIAL NOT NULL,
    "companyId" INTEGER NOT NULL,
    "fyId" INTEGER NOT NULL,
    "docNo" TEXT NOT NULL,
    "docDate" DATE NOT NULL,
    "supplierId" INTEGER NOT NULL,
    "supplierName" TEXT NOT NULL,
    "deliveryDate" DATE,
    "reference" TEXT,
    "remarks" TEXT,
    "amount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'SAVED',
    "closedAt" TIMESTAMP(3),
    "closeReason" TEXT,
    "createdBy" INTEGER NOT NULL,
    "updatedBy" INTEGER,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PurchaseOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PurchaseOrderLine" (
    "id" SERIAL NOT NULL,
    "orderId" INTEGER NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "productId" INTEGER NOT NULL,
    "qty" DECIMAL(12,3) NOT NULL,
    "freeQty" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "rate" DECIMAL(14,4) NOT NULL,
    "discPct" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "amount" DECIMAL(14,2) NOT NULL DEFAULT 0,

    CONSTRAINT "PurchaseOrderLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceLevel" (
    "id" SERIAL NOT NULL,
    "companyId" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "discPct" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "PriceLevel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceListRate" (
    "id" SERIAL NOT NULL,
    "priceLevelId" INTEGER NOT NULL,
    "productId" INTEGER NOT NULL,
    "rate" DECIMAL(14,2) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PriceListRate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PurchaseOrder_companyId_status_docDate_idx" ON "PurchaseOrder"("companyId", "status", "docDate");

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseOrder_companyId_fyId_docNo_key" ON "PurchaseOrder"("companyId", "fyId", "docNo");

-- CreateIndex
CREATE INDEX "PurchaseOrderLine_productId_idx" ON "PurchaseOrderLine"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "PriceLevel_companyId_code_key" ON "PriceLevel"("companyId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "PriceListRate_priceLevelId_productId_key" ON "PriceListRate"("priceLevelId", "productId");

-- CreateIndex
CREATE INDEX "SalesOrder_companyId_kind_status_docDate_idx" ON "SalesOrder"("companyId", "kind", "status", "docDate");

-- CreateIndex
CREATE UNIQUE INDEX "SalesOrder_companyId_fyId_kind_docNo_key" ON "SalesOrder"("companyId", "fyId", "kind", "docNo");

-- AddForeignKey
ALTER TABLE "Party" ADD CONSTRAINT "Party_priceLevelId_fkey" FOREIGN KEY ("priceLevelId") REFERENCES "PriceLevel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseLine" ADD CONSTRAINT "PurchaseLine_poLineId_fkey" FOREIGN KEY ("poLineId") REFERENCES "PurchaseOrderLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrder" ADD CONSTRAINT "PurchaseOrder_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Party"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "PurchaseOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PurchaseOrderLine" ADD CONSTRAINT "PurchaseOrderLine_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceLevel" ADD CONSTRAINT "PriceLevel_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceListRate" ADD CONSTRAINT "PriceListRate_priceLevelId_fkey" FOREIGN KEY ("priceLevelId") REFERENCES "PriceLevel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceListRate" ADD CONSTRAINT "PriceListRate_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

