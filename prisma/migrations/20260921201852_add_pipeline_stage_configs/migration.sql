-- CreateTable
CREATE TABLE "pipeline_stage_configs" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "stage" "PipelineStage" NOT NULL,
    "label" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pipeline_stage_configs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "pipeline_stage_configs_companyId_stage_key" ON "pipeline_stage_configs"("companyId", "stage");

-- AddForeignKey
ALTER TABLE "pipeline_stage_configs" ADD CONSTRAINT "pipeline_stage_configs_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
