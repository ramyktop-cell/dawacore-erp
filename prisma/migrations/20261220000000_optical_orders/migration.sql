-- CreateTable
CREATE TABLE "OpticalOrder" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "prescriptionId" TEXT NOT NULL,
    "orderNumber" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dueOn" DATE NOT NULL,
    "lab" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "customerName" TEXT NOT NULL,
    "companyName" TEXT NOT NULL,
    "branchName" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "total" DECIMAL(12,2) NOT NULL,
    "deposit" DECIMAL(12,2) NOT NULL,
    "movementId" TEXT,
    "journalId" TEXT,

    CONSTRAINT "OpticalOrder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OpticalOrder_movementId_key" ON "OpticalOrder"("movementId");

-- CreateIndex
CREATE UNIQUE INDEX "OpticalOrder_journalId_key" ON "OpticalOrder"("journalId");

-- CreateIndex
CREATE INDEX "OpticalOrder_companyId_branchId_customerId_createdAt_idx" ON "OpticalOrder"("companyId", "branchId", "customerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "OpticalOrder_companyId_requestId_key" ON "OpticalOrder"("companyId", "requestId");

-- CreateIndex
CREATE UNIQUE INDEX "OpticalOrder_branchId_orderNumber_key" ON "OpticalOrder"("branchId", "orderNumber");

-- AddForeignKey
ALTER TABLE "OpticalOrder" ADD CONSTRAINT "OpticalOrder_prescriptionId_fkey" FOREIGN KEY ("prescriptionId") REFERENCES "OpticalPrescription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpticalOrder" ADD CONSTRAINT "OpticalOrder_movementId_fkey" FOREIGN KEY ("movementId") REFERENCES "CashMovement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpticalOrder" ADD CONSTRAINT "OpticalOrder_journalId_fkey" FOREIGN KEY ("journalId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
