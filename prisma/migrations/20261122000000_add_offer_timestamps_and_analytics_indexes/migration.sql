-- When an offer went out, and when it came back. `status` is a current
-- value with no date on it, and `updatedAt` moves on any edit, so neither
-- can answer "how many offers did we send this year". Deliberately not
-- backfilled from `updatedAt`: a guessed date that looks exact is worse
-- than an absent one.
ALTER TABLE "offers" ADD COLUMN "sentAt" TIMESTAMP(3);
ALTER TABLE "offers" ADD COLUMN "decidedAt" TIMESTAMP(3);

-- Every analytics read filters on a company and a date range. Each of
-- these replaces a bare "(companyId)" index, which the composite covers by
-- leftmost prefix — so nothing that used the old one loses its index.
DROP INDEX "candidates_companyId_idx";
CREATE INDEX "candidates_companyId_createdAt_idx" ON "candidates"("companyId", "createdAt");

DROP INDEX "offers_companyId_idx";
CREATE INDEX "offers_companyId_createdAt_idx" ON "offers"("companyId", "createdAt");
CREATE INDEX "offers_companyId_sentAt_idx" ON "offers"("companyId", "sentAt");
CREATE INDEX "offers_companyId_decidedAt_idx" ON "offers"("companyId", "decidedAt");

DROP INDEX "hires_companyId_idx";
CREATE INDEX "hires_companyId_createdAt_idx" ON "hires"("companyId", "createdAt");
