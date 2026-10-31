-- CreateEnum
CREATE TYPE "OnboardingStatus" AS ENUM ('Pre-boarding', 'In progress', 'Ready for day one', 'Completed', 'Blocked', 'Cancelled');

-- CreateEnum
CREATE TYPE "HrisSync" AS ENUM ('Not started', 'Pending', 'Synced', 'Failed');

-- CreateTable
CREATE TABLE "hires" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "department" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "status" "OnboardingStatus" NOT NULL DEFAULT 'Pre-boarding',
    "tasksCompleted" INTEGER NOT NULL DEFAULT 0,
    "tasksTotal" INTEGER NOT NULL,
    "documentsReceived" INTEGER NOT NULL DEFAULT 0,
    "documentsRequired" INTEGER NOT NULL,
    "owner" TEXT NOT NULL,
    "hrisSync" "HrisSync" NOT NULL DEFAULT 'Not started',

    CONSTRAINT "hires_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "hires_companyId_idx" ON "hires"("companyId");

-- AddForeignKey
ALTER TABLE "hires" ADD CONSTRAINT "hires_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
