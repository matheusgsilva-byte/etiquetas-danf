ALTER TABLE "Batch" ADD COLUMN "deletedAt" TIMESTAMP(3);
CREATE INDEX "Batch_orgId_deletedAt_idx" ON "Batch"("orgId", "deletedAt");
