-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "allowOnline" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "SalesOrder" ADD COLUMN     "acceptedAt" TIMESTAMP(3),
ADD COLUMN     "acceptedBy" INTEGER,
ADD COLUMN     "cancelReason" TEXT,
ADD COLUMN     "portalAccountId" INTEGER,
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'COUNTER';

-- CreateTable
CREATE TABLE "PortalAccount" (
    "id" SERIAL NOT NULL,
    "companyId" INTEGER NOT NULL,
    "partyId" INTEGER NOT NULL,
    "loginId" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "mustChangePassword" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "failedLogins" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "lastLoginAt" TIMESTAMP(3),
    "createdBy" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PortalAccount_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PortalAccount_partyId_key" ON "PortalAccount"("partyId");

-- CreateIndex
CREATE UNIQUE INDEX "PortalAccount_companyId_loginId_key" ON "PortalAccount"("companyId", "loginId");

-- AddForeignKey
ALTER TABLE "PortalAccount" ADD CONSTRAINT "PortalAccount_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "Party"("id") ON DELETE CASCADE ON UPDATE CASCADE;

