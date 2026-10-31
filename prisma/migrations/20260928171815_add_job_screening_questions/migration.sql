-- CreateEnum
CREATE TYPE "ScreeningQuestionType" AS ENUM ('TEXT', 'NUMBER', 'YES_NO', 'CHOICE');

-- AlterTable
ALTER TABLE "candidates" ADD COLUMN     "resumeFileName" TEXT,
ADD COLUMN     "resumeKey" TEXT,
ADD COLUMN     "screeningAnswers" JSONB;

-- CreateTable
CREATE TABLE "job_questions" (
    "id" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "type" "ScreeningQuestionType" NOT NULL,
    "options" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "required" BOOLEAN NOT NULL DEFAULT true,
    "order" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_questions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "job_questions_jobId_idx" ON "job_questions"("jobId");

-- AddForeignKey
ALTER TABLE "job_questions" ADD CONSTRAINT "job_questions_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
