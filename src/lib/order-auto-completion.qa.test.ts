/**
 * Isolated DB: fully paid orders auto-complete; partial payments do not.
 * Run:
 *   $env:DATABASE_URL="postgresql://wego@127.0.0.1:55440/wego_intake?pgbouncer=false"
 *   node -r ./scripts/shims/register-server-only.cjs --import tsx --test src/lib/order-auto-completion.qa.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { OS } from "@/lib/order-status-slugs";
import {
  completeFullyPaidOrdersInTx,
  listFullyPaidIncompleteOrders,
  repairFullyPaidIncompleteOrders,
  reopenCompletedOrdersIfDebtRemains,
} from "@/lib/order-auto-completion";
import { executePaymentCancellation } from "@/lib/payment-cancellation";
import { orderEditDeniedReason } from "@/lib/order-edit-lock";
import { ORDER_OPERATION_COMPLETED_READONLY_ERROR } from "@/lib/order-completion-lock";

const MARK = "QA-AUTO-COMPLETE";

function isolatedDb(): boolean {
  const url = process.env.DATABASE_URL ?? "";
  return url.includes("127.0.0.1:55440") || url.includes("wego_intake");
}

async function createOrder(customerId: string, suffix: string, totalUsd: number, status: string = OS.COMPLETED) {
  return prisma.order.create({
    data: {
      customerId,
      customerNameSnapshot: MARK,
      customerCodeSnapshot: MARK,
      orderNumber: `${MARK}-${suffix}`,
      status,
      isCompleted: false,
      amountUsd: new Prisma.Decimal(totalUsd),
      commissionUsd: new Prisma.Decimal(0),
      totalUsd: new Prisma.Decimal(totalUsd),
      sourceCountry: "TURKEY",
      countryCode: "TR",
      weekCode: "AH-155",
      orderDate: new Date("2026-12-29T00:00:00.000Z"),
    },
    select: { id: true, orderNumber: true },
  });
}

async function pay(customerId: string, orderId: string, amountUsd: number, method = "CASH") {
  return prisma.payment.create({
    data: {
      customerId,
      orderId,
      countryCode: "TR",
      weekCode: "AH-155",
      paymentDate: new Date("2026-12-29T12:00:00"),
      amountUsd,
      currency: "USD",
      paymentMethod: method,
      isPaid: true,
      status: "ACTIVE",
    },
  });
}

describe("automatic order completion isolated DB", () => {
  let customerId = "";

  before(async () => {
    if (!isolatedDb()) return;
    const existing = await prisma.customer.findFirst({
      where: { customerCode: MARK },
      select: { id: true },
    });
    if (existing) {
      await prisma.payment.deleteMany({ where: { customerId: existing.id } });
      await prisma.order.deleteMany({ where: { customerId: existing.id } });
      await prisma.customer.delete({ where: { id: existing.id } });
    }
    const customer = await prisma.customer.create({
      data: {
        customerCode: MARK,
        displayName: MARK,
        nameHe: MARK,
        countryCode: "TR",
      },
      select: { id: true },
    });
    customerId = customer.id;
  });

  after(async () => {
    if (!customerId) return;
    await prisma.payment.deleteMany({ where: { customerId } });
    await prisma.order.deleteMany({ where: { customerId } });
    await prisma.customer.delete({ where: { id: customerId } }).catch(() => {});
  });

  it("TEST 01/05/06: full payment completes only fully paid orders", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }
    const full = await createOrder(customerId, "FULL", 100);
    const partial = await createOrder(customerId, "PART", 80);
    await pay(customerId, full.id, 100, "CASH");
    await pay(customerId, partial.id, 30, "BANK_TRANSFER");

    const completed = await prisma.$transaction((tx) =>
      completeFullyPaidOrdersInTx(tx, {
        orderIds: [full.id, partial.id],
        customerId,
        workCountry: "TR",
      }),
    );
    assert.equal(completed, 1);
    const fullAfter = await prisma.order.findUnique({
      where: { id: full.id },
      select: { isCompleted: true, status: true, totalUsd: true },
    });
    const partialAfter = await prisma.order.findUnique({
      where: { id: partial.id },
      select: { isCompleted: true, status: true },
    });
    assert.equal(fullAfter?.isCompleted, true);
    assert.equal(fullAfter?.status, OS.COMPLETED);
    assert.equal(Number(fullAfter?.totalUsd), 100);
    assert.equal(partialAfter?.isCompleted, false);
  });

  it("TEST 02/03: partial stays open, closing payment completes", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }
    const order = await createOrder(customerId, "CLOSE", 50);
    await pay(customerId, order.id, 20, "CREDIT");
    await prisma.$transaction((tx) =>
      completeFullyPaidOrdersInTx(tx, {
        orderIds: [order.id],
        customerId,
        workCountry: "TR",
      }),
    );
    const mid = await prisma.order.findUnique({
      where: { id: order.id },
      select: { isCompleted: true },
    });
    assert.equal(mid?.isCompleted, false);

    await pay(customerId, order.id, 30, "CHECK");
    await prisma.$transaction((tx) =>
      completeFullyPaidOrdersInTx(tx, {
        orderIds: [order.id],
        customerId,
        workCountry: "TR",
      }),
    );
    const done = await prisma.order.findUnique({
      where: { id: order.id },
      select: { isCompleted: true },
    });
    assert.equal(done?.isCompleted, true);
  });

  it("fully paid waiting-for-execution order becomes completed", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }
    const order = await createOrder(customerId, "WAIT", 151.5, OS.WAITING_FOR_EXECUTION);
    await pay(customerId, order.id, 151.5, "BANK_TRANSFER");
    const completed = await prisma.$transaction((tx) =>
      completeFullyPaidOrdersInTx(tx, {
        orderIds: [order.id],
        customerId,
        workCountry: "TR",
      }),
    );
    assert.equal(completed, 1);
    const after = await prisma.order.findUnique({
      where: { id: order.id },
      select: { isCompleted: true, status: true },
    });
    assert.equal(after?.isCompleted, true);
    assert.equal(after?.status, OS.WAITING_FOR_EXECUTION);
  });

  it("TEST 07: cancelled orders stay incomplete", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }
    const order = await createOrder(customerId, "CAN", 40, OS.CANCELLED);
    await pay(customerId, order.id, 40);
    const completed = await prisma.$transaction((tx) =>
      completeFullyPaidOrdersInTx(tx, {
        orderIds: [order.id],
        customerId,
        workCountry: "TR",
      }),
    );
    assert.equal(completed, 0);
    const after = await prisma.order.findUnique({
      where: { id: order.id },
      select: { isCompleted: true, status: true },
    });
    assert.equal(after?.isCompleted, false);
    assert.equal(after?.status, OS.CANCELLED);
  });

  it("TEST 08: audit repairs a previously fully paid order", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }
    const order = await createOrder(customerId, "AUDIT", 70);
    await pay(customerId, order.id, 70, "OTHER");
    const listed = await listFullyPaidIncompleteOrders({ workCountry: "TR", orderIds: [order.id] });
    assert.equal(listed.some((row) => row.id === order.id), true);
    const repaired = await repairFullyPaidIncompleteOrders({ workCountry: "TR", orderIds: [order.id] });
    assert.equal(repaired.repaired, 1);
    const after = await prisma.order.findUnique({
      where: { id: order.id },
      select: { isCompleted: true, totalUsd: true, commissionUsd: true },
    });
    assert.equal(after?.isCompleted, true);
    assert.equal(Number(after?.totalUsd), 70);
    assert.equal(Number(after?.commissionUsd), 0);
  });

  it("TEST 09: failed transaction does not complete the order", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }
    const order = await createOrder(customerId, "FAIL", 25);
    await pay(customerId, order.id, 25);
    await assert.rejects(() =>
      prisma.$transaction(async (tx) => {
        await completeFullyPaidOrdersInTx(tx, {
          orderIds: [order.id],
          customerId,
          workCountry: "TR",
        });
        throw new Error("SAVE_FAILED");
      }),
    );
    const after = await prisma.order.findUnique({
      where: { id: order.id },
      select: { isCompleted: true },
    });
    assert.equal(after?.isCompleted, false);
  });

  it("TEST 10: completed order is locked for admin edit", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }
    const order = await createOrder(customerId, "LOCK", 15);
    await pay(customerId, order.id, 15);
    await prisma.$transaction((tx) =>
      completeFullyPaidOrdersInTx(tx, {
        orderIds: [order.id],
        customerId,
        workCountry: "TR",
      }),
    );
    const after = await prisma.order.findUnique({
      where: { id: order.id },
      select: { status: true, isCompleted: true },
    });
    assert.equal(after?.isCompleted, true);
    assert.equal(
      orderEditDeniedReason({ id: "admin", role: "ADMIN" }, after!),
      ORDER_OPERATION_COMPLETED_READONLY_ERROR,
    );
  });

  it("payment cancellation keeps a completed order completed when debt returns", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }
    const admin = await prisma.user.findFirst({
      where: { role: "ADMIN", isActive: true },
      select: { id: true },
    });
    assert.ok(admin);
    const order = await createOrder(customerId, "REV", 33);
    const payment = await pay(customerId, order.id, 33);
    await prisma.$transaction((tx) =>
      completeFullyPaidOrdersInTx(tx, {
        orderIds: [order.id],
        customerId,
        workCountry: "TR",
      }),
    );
    try {
      await executePaymentCancellation({
        paymentId: payment.id,
        actorUserId: admin!.id,
        reason: "QA reverse",
        directByAdmin: true,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes("static generation store missing")) throw error;
    }
    const after = await prisma.order.findUnique({
      where: { id: order.id },
      select: { isCompleted: true, status: true },
    });
    assert.equal(after?.isCompleted, true);
    assert.equal(after?.status, OS.COMPLETED);
    const reopened = await reopenCompletedOrdersIfDebtRemains([order.id]);
    assert.equal(reopened, 0);
    assert.equal(
      orderEditDeniedReason({ id: "admin", role: "ADMIN" }, after!),
      ORDER_OPERATION_COMPLETED_READONLY_ERROR,
    );
  });
});
