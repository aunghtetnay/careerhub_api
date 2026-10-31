-- AlterTable
ALTER TABLE "jobs" DROP COLUMN "hiringManager",
ADD COLUMN     "postedById" TEXT;

-- AddForeignKey
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_postedById_fkey" FOREIGN KEY ("postedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
