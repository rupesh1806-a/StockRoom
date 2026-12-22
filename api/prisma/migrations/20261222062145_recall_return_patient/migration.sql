-- AlterEnum
ALTER TYPE "TransferStatus" ADD VALUE 'RETURNED';

-- AlterTable
ALTER TABLE "Issue" ADD COLUMN     "patientAddress" TEXT,
ADD COLUMN     "patientName" TEXT;

-- AlterTable
ALTER TABLE "Transfer" ADD COLUMN     "returnedAt" TIMESTAMP(3),
ADD COLUMN     "returnedById" TEXT;

-- AddForeignKey
ALTER TABLE "Transfer" ADD CONSTRAINT "Transfer_returnedById_fkey" FOREIGN KEY ("returnedById") REFERENCES "Staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;
