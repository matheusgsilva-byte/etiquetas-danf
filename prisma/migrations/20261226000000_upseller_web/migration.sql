ALTER TABLE "Organization" ADD COLUMN "upsellerSessionEnc" TEXT;
ALTER TABLE "Organization" ADD COLUMN "upsellerSessionAt" TIMESTAMP(3);
ALTER TABLE "Organization" ADD COLUMN "upsellerSessionOkAt" TIMESTAMP(3);
ALTER TABLE "Organization" ADD COLUMN "upsellerSessionError" TEXT;

CREATE TABLE "UpsellerImport" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "userId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "step" TEXT,
    "error" TEXT,
    "orderIds" TEXT[],
    "authIds" TEXT[],
    "orderCount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "UpsellerImport_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "UpsellerImport_orgId_createdAt_idx" ON "UpsellerImport"("orgId", "createdAt");
CREATE INDEX "UpsellerImport_batchId_idx" ON "UpsellerImport"("batchId");
ALTER TABLE "UpsellerImport" ADD CONSTRAINT "UpsellerImport_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
