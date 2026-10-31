-- AlterTable
ALTER TABLE "jobs" ADD COLUMN     "requirements" TEXT[] DEFAULT ARRAY[]::TEXT[];
