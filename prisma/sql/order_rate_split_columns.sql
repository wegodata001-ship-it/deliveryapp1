ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "rateSplitRootOrderId" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "rateSplitSequence" INTEGER;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "rateSplitReason" TEXT;
CREATE INDEX IF NOT EXISTS "Order_rateSplitRootOrderId_idx" ON "Order"("rateSplitRootOrderId");
