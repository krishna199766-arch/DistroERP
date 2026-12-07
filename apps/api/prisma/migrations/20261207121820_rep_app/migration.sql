-- AlterTable
ALTER TABLE "Party" ADD COLUMN     "latitude" DECIMAL(10,7),
ADD COLUMN     "longitude" DECIMAL(10,7);

-- CreateTable
CREATE TABLE "RepAccount" (
    "id" SERIAL NOT NULL,
    "companyId" INTEGER NOT NULL,
    "repId" INTEGER NOT NULL,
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

    CONSTRAINT "RepAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepBeat" (
    "id" SERIAL NOT NULL,
    "companyId" INTEGER NOT NULL,
    "repId" INTEGER NOT NULL,
    "weekday" INTEGER NOT NULL,
    "areaId" INTEGER NOT NULL,

    CONSTRAINT "RepBeat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepDay" (
    "id" SERIAL NOT NULL,
    "companyId" INTEGER NOT NULL,
    "repId" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "startLat" DECIMAL(10,7),
    "startLng" DECIMAL(10,7),
    "endAt" TIMESTAMP(3),
    "endLat" DECIMAL(10,7),
    "endLng" DECIMAL(10,7),

    CONSTRAINT "RepDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepVisit" (
    "id" SERIAL NOT NULL,
    "companyId" INTEGER NOT NULL,
    "repId" INTEGER NOT NULL,
    "partyId" INTEGER NOT NULL,
    "visitDate" DATE NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "lat" DECIMAL(10,7),
    "lng" DECIMAL(10,7),
    "accuracyM" INTEGER,
    "distanceM" INTEGER,
    "outcome" TEXT NOT NULL,
    "reason" TEXT,
    "remarks" TEXT,
    "orderId" INTEGER,
    "collectionId" INTEGER,
    "clientId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RepVisit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepCollection" (
    "id" SERIAL NOT NULL,
    "companyId" INTEGER NOT NULL,
    "repId" INTEGER NOT NULL,
    "partyId" INTEGER NOT NULL,
    "docDate" DATE NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "mode" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "chequeNo" TEXT,
    "chequeDate" DATE,
    "bankName" TEXT,
    "reference" TEXT,
    "remarks" TEXT,
    "lat" DECIMAL(10,7),
    "lng" DECIMAL(10,7),
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "voucherId" INTEGER,
    "decidedBy" INTEGER,
    "decidedAt" TIMESTAMP(3),
    "rejectReason" TEXT,
    "clientId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RepCollection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RepAccount_repId_key" ON "RepAccount"("repId");

-- CreateIndex
CREATE UNIQUE INDEX "RepAccount_companyId_loginId_key" ON "RepAccount"("companyId", "loginId");

-- CreateIndex
CREATE UNIQUE INDEX "RepBeat_repId_weekday_areaId_key" ON "RepBeat"("repId", "weekday", "areaId");

-- CreateIndex
CREATE UNIQUE INDEX "RepDay_repId_date_key" ON "RepDay"("repId", "date");

-- CreateIndex
CREATE INDEX "RepVisit_companyId_repId_visitDate_idx" ON "RepVisit"("companyId", "repId", "visitDate");

-- CreateIndex
CREATE UNIQUE INDEX "RepVisit_companyId_clientId_key" ON "RepVisit"("companyId", "clientId");

-- CreateIndex
CREATE INDEX "RepCollection_companyId_status_idx" ON "RepCollection"("companyId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "RepCollection_companyId_clientId_key" ON "RepCollection"("companyId", "clientId");

-- AddForeignKey
ALTER TABLE "RepAccount" ADD CONSTRAINT "RepAccount_repId_fkey" FOREIGN KEY ("repId") REFERENCES "Rep"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepBeat" ADD CONSTRAINT "RepBeat_repId_fkey" FOREIGN KEY ("repId") REFERENCES "Rep"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepBeat" ADD CONSTRAINT "RepBeat_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "Area"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepVisit" ADD CONSTRAINT "RepVisit_repId_fkey" FOREIGN KEY ("repId") REFERENCES "Rep"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepVisit" ADD CONSTRAINT "RepVisit_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "Party"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepCollection" ADD CONSTRAINT "RepCollection_repId_fkey" FOREIGN KEY ("repId") REFERENCES "Rep"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepCollection" ADD CONSTRAINT "RepCollection_partyId_fkey" FOREIGN KEY ("partyId") REFERENCES "Party"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

