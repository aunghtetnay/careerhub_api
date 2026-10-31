-- CreateEnum
CREATE TYPE "InterviewStatus" AS ENUM ('Scheduled', 'Awaiting feedback', 'Completed', 'Cancelled', 'No-show');

-- CreateEnum
CREATE TYPE "InterviewType" AS ENUM ('Phone screen', 'Technical', 'System design', 'Culture fit', 'Final round');

-- CreateEnum
CREATE TYPE "InterviewMode" AS ENUM ('Video', 'On-site', 'Phone');

-- CreateTable
CREATE TABLE "interviews" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "candidateName" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "type" "InterviewType" NOT NULL,
    "status" "InterviewStatus" NOT NULL DEFAULT 'Scheduled',
    "mode" "InterviewMode" NOT NULL,
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "durationMins" INTEGER NOT NULL,
    "panel" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "scorecardsSubmitted" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "interviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "interviews_companyId_idx" ON "interviews"("companyId");

-- AddForeignKey
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
