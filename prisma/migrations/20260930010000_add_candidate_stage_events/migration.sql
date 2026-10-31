-- CreateEnum
CREATE TYPE "RejectionReason" AS ENUM ('NotEnoughExperience', 'SkillsMismatch', 'FailedScreening', 'FailedInterview', 'CompensationMismatch', 'LocationOrAuthorization', 'WithdrewOrUnresponsive', 'PositionClosed', 'HiredElsewhere', 'Other');

-- CreateTable
CREATE TABLE "candidate_stage_events" (
    "id" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "fromStage" "PipelineStage",
    "toStage" "PipelineStage" NOT NULL,
    "authorId" TEXT,
    "authorName" TEXT NOT NULL,
    "reason" "RejectionReason",
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "candidate_stage_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "candidate_stage_events_candidateId_createdAt_idx" ON "candidate_stage_events"("candidateId", "createdAt");

-- AddForeignKey
ALTER TABLE "candidate_stage_events" ADD CONSTRAINT "candidate_stage_events_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "candidates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "candidate_stage_events" ADD CONSTRAINT "candidate_stage_events_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Backfill one synthetic event per existing candidate, so "time in stage"
-- has a starting point instead of reading as "never moved". `lastActivity`
-- is when the row last changed, which for most candidates IS the stage move;
-- it is an approximation, and `authorName` says so rather than inventing a
-- person. `fromStage` stays null: the real previous stage is not recoverable.
INSERT INTO "candidate_stage_events" ("id", "candidateId", "fromStage", "toStage", "authorName", "createdAt")
SELECT
  'bf_' || "id",
  "id",
  NULL,
  "stage",
  'System (backfilled)',
  "lastActivity"
FROM "candidates";
