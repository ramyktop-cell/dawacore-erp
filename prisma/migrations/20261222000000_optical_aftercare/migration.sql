-- CreateTable
CREATE TABLE "OpticalServiceTicket" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "technician" TEXT NOT NULL,
    "lab" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RECEIVED',
    "charge" DECIMAL(12,2) NOT NULL,
    "labCost" DECIMAL(12,2),
    "stockCost" DECIMAL(14,2),
    "grossProfit" DECIMAL(15,2),
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "closedAt" TIMESTAMP(3),
    "closedBy" TEXT,
    "journalId" TEXT,
    "movementId" TEXT,

    CONSTRAINT "OpticalServiceTicket_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OpticalServiceTicket_journalId_key" ON "OpticalServiceTicket"("journalId");

-- CreateIndex
CREATE UNIQUE INDEX "OpticalServiceTicket_movementId_key" ON "OpticalServiceTicket"("movementId");

-- CreateIndex
CREATE INDEX "OpticalServiceTicket_companyId_branchId_status_closedAt_idx" ON "OpticalServiceTicket"("companyId", "branchId", "status", "closedAt");

-- CreateIndex
CREATE INDEX "OpticalServiceTicket_orderId_idx" ON "OpticalServiceTicket"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "OpticalServiceTicket_companyId_requestId_key" ON "OpticalServiceTicket"("companyId", "requestId");

-- AddForeignKey
ALTER TABLE "OpticalServiceTicket" ADD CONSTRAINT "OpticalServiceTicket_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "OpticalOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpticalServiceTicket" ADD CONSTRAINT "OpticalServiceTicket_journalId_fkey" FOREIGN KEY ("journalId") REFERENCES "JournalEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpticalServiceTicket" ADD CONSTRAINT "OpticalServiceTicket_movementId_fkey" FOREIGN KEY ("movementId") REFERENCES "CashMovement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
