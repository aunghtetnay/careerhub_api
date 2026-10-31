-- CreateEnum
CREATE TYPE "UserType" AS ENUM ('CANDIDATE', 'STAFF', 'PLATFORM_OPERATOR');

-- CreateEnum
CREATE TYPE "StaffRole" AS ENUM ('Admin', 'Recruiter', 'Hiring manager', 'Interviewer');

-- CreateEnum
CREATE TYPE "AccountStatus" AS ENUM ('Active', 'Invited', 'Deactivated');

-- CreateEnum
CREATE TYPE "CompanyPlan" AS ENUM ('Starter', 'Growth', 'Enterprise');

-- CreateEnum
CREATE TYPE "CompanyStatus" AS ENUM ('Active', 'Suspended');

-- CreateTable
CREATE TABLE "companies" (
    "id" TEXT NOT NULL,
    "companyName" TEXT NOT NULL,
    "careersSlug" TEXT NOT NULL,
    "website" TEXT NOT NULL,
    "headquarters" TEXT NOT NULL,
    "supportEmail" TEXT NOT NULL,
    "about" TEXT NOT NULL DEFAULT '',
    "plan" "CompanyPlan" NOT NULL,
    "status" "CompanyStatus" NOT NULL DEFAULT 'Active',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "companies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "UserType" NOT NULL,
    "status" "AccountStatus" NOT NULL DEFAULT 'Active',
    "companyId" TEXT,
    "staffRole" "StaffRole",
    "tokenVersion" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "companies_careersSlug_key" ON "companies"("careersSlug");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_companyId_idx" ON "users"("companyId");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
