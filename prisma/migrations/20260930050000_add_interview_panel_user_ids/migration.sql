-- AlterTable
ALTER TABLE "interviews" ADD COLUMN     "panelUserIds" TEXT[] DEFAULT ARRAY[]::TEXT[];


-- Backfill by name within the same company. Names came from a team picker,
-- so most resolve; any that do not stay empty, which fails closed — the
-- interviewer sees less than before rather than more.
UPDATE "interviews" i
SET "panelUserIds" = COALESCE(resolved.ids, ARRAY[]::text[])
FROM (
  SELECT i2."id" AS interview_id, array_agg(DISTINCT u."id") AS ids
  FROM "interviews" i2
  JOIN "users" u
    ON u."companyId" = i2."companyId"
   AND u."type" = 'STAFF'
   AND u."name" = ANY(i2."panel")
  GROUP BY i2."id"
) AS resolved
WHERE resolved.interview_id = i."id";
