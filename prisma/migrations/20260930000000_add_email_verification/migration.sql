-- AlterTable
ALTER TABLE "users" ADD COLUMN     "emailVerifiedAt" TIMESTAMP(3),
ADD COLUMN     "verifyTokenExpiresAt" TIMESTAMP(3),
ADD COLUMN     "verifyTokenHash" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "users_verifyTokenHash_key" ON "users"("verifyTokenHash");

-- Backfill: every account that already existed was created when no
-- verification step existed. Treat those as verified rather than locking
-- real users out of applying on the day this ships.
UPDATE "users" SET "emailVerifiedAt" = "createdAt" WHERE "emailVerifiedAt" IS NULL;
