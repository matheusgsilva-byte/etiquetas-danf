-- Impressão em massa (máquina de embalar)
ALTER TABLE "Batch" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'UNIFY';
CREATE INDEX "Batch_orgId_kind_updatedAt_idx" ON "Batch"("orgId", "kind", "updatedAt");

ALTER TABLE "Label" ADD COLUMN "variation" TEXT;
ALTER TABLE "Label" ADD COLUMN "quantity" INTEGER;
ALTER TABLE "Label" ADD COLUMN "itemCount" INTEGER;
ALTER TABLE "Label" ADD COLUMN "store" TEXT;
ALTER TABLE "Label" ADD COLUMN "lotKey" TEXT;
