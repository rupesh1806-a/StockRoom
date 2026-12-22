-- CreateTable
CREATE TABLE "RecallBlock" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecallBlock_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RecallBlock_companyId_batchId_idx" ON "RecallBlock"("companyId", "batchId");

-- AddForeignKey
ALTER TABLE "RecallBlock" ADD CONSTRAINT "RecallBlock_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "Batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecallBlock" ADD CONSTRAINT "RecallBlock_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecallBlock" ADD CONSTRAINT "RecallBlock_staffId_fkey" FOREIGN KEY ("staffId") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
