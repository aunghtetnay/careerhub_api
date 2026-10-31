-- AlterTable
ALTER TABLE "hires" ADD COLUMN     "offerId" TEXT,
ADD COLUMN     "candidateId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "hires_offerId_key" ON "hires"("offerId");

-- AddForeignKey
ALTER TABLE "hires" ADD CONSTRAINT "hires_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "offers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hires" ADD CONSTRAINT "hires_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "candidates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
