-- AlterTable
ALTER TABLE "Batch" ADD COLUMN     "opticalReserved" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "OpticalOrder" ADD COLUMN     "collected" DECIMAL(12,2),
ADD COLUMN     "deliveredAt" TIMESTAMP(3),
ADD COLUMN     "deliveredBy" TEXT,
ADD COLUMN     "finalMovementId" TEXT,
ADD COLUMN     "grossProfit" DECIMAL(14,2),
ADD COLUMN     "inspection" TEXT,
ADD COLUMN     "invoiceId" TEXT,
ADD COLUMN     "labCost" DECIMAL(12,2),
ADD COLUMN     "readyAt" TIMESTAMP(3),
ADD COLUMN     "settlementId" TEXT,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'NEW',
ADD COLUMN     "stockCost" DECIMAL(14,2),
ADD COLUMN     "technician" TEXT;

-- CreateTable
CREATE TABLE "OpticalHold" (
    "orderId" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,

    CONSTRAINT "OpticalHold_pkey" PRIMARY KEY ("orderId","slot")
);

-- CreateIndex
CREATE INDEX "OpticalHold_batchId_idx" ON "OpticalHold"("batchId");

-- CreateIndex
CREATE UNIQUE INDEX "OpticalOrder_invoiceId_key" ON "OpticalOrder"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "OpticalOrder_settlementId_key" ON "OpticalOrder"("settlementId");

-- CreateIndex
CREATE UNIQUE INDEX "OpticalOrder_finalMovementId_key" ON "OpticalOrder"("finalMovementId");

-- CreateIndex
CREATE INDEX "OpticalOrder_companyId_branchId_status_dueOn_idx" ON "OpticalOrder"("companyId", "branchId", "status", "dueOn");

-- AddForeignKey
ALTER TABLE "OpticalHold" ADD CONSTRAINT "OpticalHold_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "OpticalOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpticalHold" ADD CONSTRAINT "OpticalHold_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "Batch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpticalOrder" ADD CONSTRAINT "OpticalOrder_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "SalesInvoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpticalOrder" ADD CONSTRAINT "OpticalOrder_settlementId_fkey" FOREIGN KEY ("settlementId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpticalOrder" ADD CONSTRAINT "OpticalOrder_finalMovementId_fkey" FOREIGN KEY ("finalMovementId") REFERENCES "CashMovement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Batch" ADD CONSTRAINT "Batch_optical_reserved_available" CHECK ("opticalReserved" >= 0 AND ("opticalReserved" = 0 OR "quantityInBase" >= "opticalReserved"));
