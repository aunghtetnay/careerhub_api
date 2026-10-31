-- CreateEnum
CREATE TYPE "PipelineStage" AS ENUM ('Applied', 'Screening', 'Interview', 'Offer', 'Hired', 'Rejected');

-- CreateEnum
CREATE TYPE "CandidateSource" AS ENUM ('Careers page', 'Referral', 'LinkedIn', 'Agency', 'Job board');

-- CreateTable
CREATE TABLE "candidates" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "department" TEXT NOT NULL,
    "stage" "PipelineStage" NOT NULL DEFAULT 'Applied',
    "source" "CandidateSource" NOT NULL,
    "rating" INTEGER NOT NULL DEFAULT 0,
    "lastActivity" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "owner" TEXT NOT NULL,

    CONSTRAINT "candidates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "candidates_companyId_idx" ON "candidates"("companyId");

-- AddForeignKey
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
