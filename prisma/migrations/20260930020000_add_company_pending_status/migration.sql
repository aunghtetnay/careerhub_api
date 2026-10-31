-- AlterEnum
-- Postgres cannot add an enum value inside a transaction block that later
-- uses it; Prisma runs each migration in its own transaction, and this file
-- only alters the default, so the two statements are safe together.
ALTER TYPE "CompanyStatus" ADD VALUE 'Pending';

-- AlterTable
-- New self-registrations default to Pending from here on. Existing rows keep
-- whatever they have: retroactively un-approving live companies would pull
-- their jobs off the public board on deploy.
ALTER TABLE "companies" ALTER COLUMN "status" SET DEFAULT 'Pending';
