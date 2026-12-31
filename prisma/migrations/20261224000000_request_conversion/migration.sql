-- AlterTable
ALTER TABLE "PurchaseRequest" ADD COLUMN     "convertedAt" TIMESTAMP(3),
ADD COLUMN     "purchaseOrderId" TEXT,
ADD COLUMN     "supplierConfirmation" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "PurchaseRequest_purchaseOrderId_key" ON "PurchaseRequest"("purchaseOrderId");

-- AddForeignKey
ALTER TABLE "PurchaseRequest" ADD CONSTRAINT "PurchaseRequest_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
