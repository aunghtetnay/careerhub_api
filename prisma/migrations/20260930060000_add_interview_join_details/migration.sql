-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "timeZone" TEXT NOT NULL DEFAULT 'Asia/Yangon';

-- AlterTable
ALTER TABLE "interviews" ADD COLUMN     "location" TEXT,
ADD COLUMN     "meetingLink" TEXT;

