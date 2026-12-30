-- CreateTable
CREATE TABLE "OpticalPrescription" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "examinedOn" DATE NOT NULL,
    "examiner" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "rightEye" JSONB NOT NULL,
    "leftEye" JSONB NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OpticalPrescription_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OpticalPrescription_companyId_branchId_customerId_examinedO_idx" ON "OpticalPrescription"("companyId", "branchId", "customerId", "examinedOn");

-- AddForeignKey
ALTER TABLE "OpticalPrescription" ADD CONSTRAINT "OpticalPrescription_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
