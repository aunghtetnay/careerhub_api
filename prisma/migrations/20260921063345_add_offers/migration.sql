-- CreateEnum
CREATE TYPE "OfferStatus" AS ENUM ('Draft', 'Pending approval', 'Sent', 'Accepted', 'Declined', 'Expired', 'Withdrawn');

-- CreateTable
CREATE TABLE "offers" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "candidateName" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "department" TEXT NOT NULL,
    "baseSalary" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "equity" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "status" "OfferStatus" NOT NULL DEFAULT 'Draft',
    "approvers" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "approvalsReceived" INTEGER NOT NULL DEFAULT 0,
    "owner" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "offers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "offers_companyId_idx" ON "offers"("companyId");

-- AddForeignKey
ALTER TABLE "offers" ADD CONSTRAINT "offers_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
