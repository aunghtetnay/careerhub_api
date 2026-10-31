-- CreateEnum
CREATE TYPE "MembershipStatus" AS ENUM ('NEVER_MEMBER', 'PENDING', 'ACTIVE', 'EXPIRED');

-- CreateEnum
CREATE TYPE "MembershipRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'DECLINED');

-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "activePlan" "CompanyPlan",
ADD COLUMN     "membershipActivatedAt" TIMESTAMP(3),
ADD COLUMN     "membershipExpiresAt" TIMESTAMP(3),
ADD COLUMN     "membershipRequestedAt" TIMESTAMP(3),
ADD COLUMN     "membershipStatus" "MembershipStatus" NOT NULL DEFAULT 'NEVER_MEMBER',
ADD COLUMN     "requestedPlan" "CompanyPlan";

-- CreateTable
CREATE TABLE "membership_requests" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "plan" "CompanyPlan" NOT NULL,
    "status" "MembershipRequestStatus" NOT NULL DEFAULT 'PENDING',
    "requestedById" TEXT,
    "requestedByName" TEXT NOT NULL,
    "requestedByEmail" TEXT NOT NULL,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "membership_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "membership_requests_companyId_createdAt_idx" ON "membership_requests"("companyId", "createdAt");

-- AddForeignKey
ALTER TABLE "membership_requests" ADD CONSTRAINT "membership_requests_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "membership_requests" ADD CONSTRAINT "membership_requests_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Every company that exists today is already using the product, so they are
-- grandfathered in as ACTIVE on the plan they signed up with. The default for
-- new rows is NEVER_MEMBER; applying that retroactively would lock every
-- existing customer out of their own pipeline on deploy.
UPDATE "companies"
SET "membershipStatus" = 'ACTIVE',
    "activePlan" = "plan",
    "membershipActivatedAt" = "createdAt"
WHERE "membershipStatus" = 'NEVER_MEMBER';
