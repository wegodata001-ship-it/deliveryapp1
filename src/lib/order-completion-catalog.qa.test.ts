import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { pgColumnExists, pgIndexExists } from "@/lib/pg-catalog";
import { ensureOrderCompletionColumnOnce } from "@/lib/order-completion";
import { prisma } from "@/lib/prisma";

describe("order completion schema check", () => {
  it("isCompleted column and index already exist, so ensure does not need a failing DDL", async () => {
    assert.equal(await pgColumnExists("Order", "isCompleted"), true);
    assert.equal(await pgIndexExists("Order_isCompleted_idx"), true);
    const t0 = Date.now();
    await ensureOrderCompletionColumnOnce();
    const ms = Date.now() - t0;
    const rows = await prisma.$queryRaw<Array<{ exists: boolean }>>`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'Order' AND column_name = 'isCompleted'
      ) AS "exists"
    `;
    assert.equal(rows[0]?.exists, true);
    assert.ok(ms < 5_000, `ensure took ${ms}ms`);
  });
});
