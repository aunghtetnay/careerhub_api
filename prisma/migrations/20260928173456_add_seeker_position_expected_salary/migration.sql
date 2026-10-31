-- AlterTable
ALTER TABLE "users" ADD COLUMN     "expectedSalary" INTEGER,
ADD COLUMN     "expectedSalaryCurrency" "SalaryCurrency" NOT NULL DEFAULT 'MMK',
ADD COLUMN     "position" TEXT;
