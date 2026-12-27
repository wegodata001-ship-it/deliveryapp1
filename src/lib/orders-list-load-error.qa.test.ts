import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  ORDERS_LIST_LOAD_ERROR,
  ordersListUserErrorMessage,
} from "@/lib/orders-list-load-error";

describe("orders list load error", () => {
  it("hides Prisma and PostgreSQL timeout details from the user", () => {
    const prismaTimeout = new Error(
      'Invalid `prisma.$executeRaw()` invocation: Raw query failed. Code: `57014`. Message: `ERROR: canceling statement due to statement timeout`',
    );
    assert.equal(ordersListUserErrorMessage(prismaTimeout), ORDERS_LIST_LOAD_ERROR);
    assert.equal(
      ordersListUserErrorMessage('ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "isCompleted"'),
      ORDERS_LIST_LOAD_ERROR,
    );
    assert.doesNotMatch(ordersListUserErrorMessage(prismaTimeout), /57014|prisma|ALTER TABLE/i);
  });

  it("orders list read path does not run ALTER TABLE", () => {
    const completion = readFileSync(join(process.cwd(), "src/lib/order-completion.ts"), "utf8");
    const listData = readFileSync(join(process.cwd(), "src/lib/orders-list-data.ts"), "utf8");
    assert.doesNotMatch(completion, /ALTER TABLE/i);
    assert.doesNotMatch(completion, /\$executeRaw/);
    assert.doesNotMatch(listData, /ensureOrderCompletionColumnOnce/);
    assert.doesNotMatch(listData, /\$executeRaw/);
  });

  it("rate split save resyncs order method paid from that order's payment rows", () => {
    const persist = readFileSync(join(process.cwd(), "src/lib/payment-intake-rate-split-persist.ts"), "utf8");
    const save = readFileSync(join(process.cwd(), "src/app/admin/payments-updated/actions.ts"), "utf8");
    assert.match(persist, /syncOrderBreakdownFromPaymentsInTx/);
    assert.match(persist, /orderPaymentBreakdown/);
    assert.match(save, /syncOrderBreakdownFromPaymentsInTx/);
  });
});
