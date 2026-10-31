-- CreateEnum
CREATE TYPE "NotificationKind" AS ENUM ('APPLICATION_RECEIVED', 'STAGE_CHANGED', 'INTERVIEW_SCHEDULED', 'INTERVIEW_SLOTS_PROPOSED', 'INTERVIEW_RESCHEDULED', 'INTERVIEW_CANCELLED', 'OFFER_EXTENDED', 'OFFER_WITHDRAWN');

-- CreateTable
CREATE TABLE "notifications" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "NotificationKind" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "link" TEXT,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "notifications_userId_createdAt_idx" ON "notifications"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
