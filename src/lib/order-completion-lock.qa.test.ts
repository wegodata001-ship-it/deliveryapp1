/**
 * Isolated DB: completed orders stay read-only; unmarked orders stay editable.
 * Run: node -r ./scripts/shims/register-server-only.cjs --import tsx --test src/lib/order-completion-lock.qa.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { Prisma } from "@prisma/client";
import { OS } from "@/lib/order-status-slugs";
import { ORDER_OPERATION_COMPLETED_READONLY_ERROR } from "@/lib/order-completion-lock";
import { executeOrderCancellation } from "@/lib/order-cancellation";
import { completeAllocatedOpenOrdersInTx } from "@/lib/payment-intake-order-status";
import { assertOrdersNotOperationCompleted } from "@/lib/order-completion";
import { prisma } from "@/lib/prisma";

const MARK = "QA-ORDER-COMPLETION-LOCK";

describe("order completion lock isolated DB", () => {
  let customerId = "";
  let lockedId = "";
  let openId = "";

  before(async () => {
    const customer = await prisma.customer.create({
      data: {
        displayName: MARK,
        customerCode: `QACLK${Date.now().toString().slice(-6)}`,
        isActive: true,
      },
      select: { id: true },
    });
    customerId = customer.id;
    const locked = await prisma.order.create({
      data: {
        customerId,
        customerNameSnapshot: MARK,
        orderNumber: `${MARK}-LOCKED`,
        status: OS.COMPLETED,
        isCompleted: true,
        amountUsd: new Prisma.Decimal(100),
        commissionUsd: new Prisma.Decimal(5),
        totalUsd: new Prisma.Decimal(105),
        sourceCountry: "TURKEY",
        countryCode: "TR",
        weekCode: "AH-155",
        orderDate: new Date("2026-12-29T00:00:00.000Z"),
      },
      select: { id: true },
    });
    const open = await prisma.order.create({
      data: {
        customerId,
        customerNameSnapshot: MARK,
        orderNumber: `${MARK}-OPEN`,
        status: OS.OPEN,
        isCompleted: false,
        amountUsd: new Prisma.Decimal(80),
        commissionUsd: new Prisma.Decimal(4),
        totalUsd: new Prisma.Decimal(84),
        sourceCountry: "TURKEY",
        countryCode: "TR",
        weekCode: "AH-155",
        orderDate: new Date("2026-12-29T00:00:00.000Z"),
      },
      select: { id: true },
    });
    lockedId = locked.id;
    openId = open.id;
  });

  after(async () => {
    if (customerId) {
      await prisma.order.deleteMany({ where: { customerId } });
      await prisma.customer.delete({ where: { id: customerId } }).catch(() => {});
    }
  });

  it("blocks cancel and automatic status change on a completed order", async () => {
    await assert.rejects(
      () =>
        executeOrderCancellation({
          orderId: lockedId,
          actorUserId: null,
          actorFullName: "QA",
          directByAdmin: true,
        }),
      (err: unknown) => err instanceof Error && err.message.includes(ORDER_OPERATION_COMPLETED_READONLY_ERROR),
    );
    const afterCancel = await prisma.order.findUnique({
      where: { id: lockedId },
      select: { status: true, isCompleted: true, amountUsd: true, deletedAt: true },
    });
    assert.equal(afterCancel?.status, OS.COMPLETED);
    assert.equal(afterCancel?.isCompleted, true);
    assert.equal(Number(afterCancel?.amountUsd), 100);
    assert.equal(afterCancel?.deletedAt, null);

    const completed = await prisma.$transaction((tx) =>
      completeAllocatedOpenOrdersInTx(tx, {
        orderIds: [lockedId, openId],
        customerId,
        workCountry: "TR",
      }),
    );
    assert.equal(completed, 1);
    const lockedAfter = await prisma.order.findUnique({
      where: { id: lockedId },
      select: { status: true, isCompleted: true },
    });
    const openAfter = await prisma.order.findUnique({
      where: { id: openId },
      select: { status: true, isCompleted: true },
    });
    assert.equal(lockedAfter?.status, OS.COMPLETED);
    assert.equal(lockedAfter?.isCompleted, true);
    assert.equal(openAfter?.status, OS.COMPLETED);
    assert.equal(openAfter?.isCompleted, false);
  });

  it("lets an unmarked order stay writable and unlocks after clearing isCompleted", async () => {
    await prisma.order.update({
      where: { id: openId },
      data: { amountUsd: new Prisma.Decimal(81), totalUsd: new Prisma.Decimal(85) },
    });
    const writable = await prisma.order.findUnique({
      where: { id: openId },
      select: { amountUsd: true, isCompleted: true },
    });
    assert.equal(Number(writable?.amountUsd), 81);
    assert.equal(writable?.isCompleted, false);

    await assert.rejects(
      () => assertOrdersNotOperationCompleted([lockedId]),
      (err: unknown) => err instanceof Error && err.message.includes(ORDER_OPERATION_COMPLETED_READONLY_ERROR),
    );
    await prisma.order.update({ where: { id: lockedId }, data: { isCompleted: false } });
    await assertOrdersNotOperationCompleted([lockedId]);
    await prisma.order.update({
      where: { id: lockedId },
      data: { amountUsd: new Prisma.Decimal(101), totalUsd: new Prisma.Decimal(106) },
    });
    const unlocked = await prisma.order.findUnique({
      where: { id: lockedId },
      select: { amountUsd: true, isCompleted: true },
    });
    assert.equal(Number(unlocked?.amountUsd), 101);
    assert.equal(unlocked?.isCompleted, false);

    await prisma.order.update({ where: { id: lockedId }, data: { isCompleted: true } });
    await assert.rejects(
      () => assertOrdersNotOperationCompleted([lockedId]),
      (err: unknown) => err instanceof Error && err.message.includes(ORDER_OPERATION_COMPLETED_READONLY_ERROR),
    );
    const relocked = await prisma.order.findUnique({
      where: { id: lockedId },
      select: { status: true, isCompleted: true, amountUsd: true, commissionUsd: true },
    });
    assert.equal(relocked?.status, OS.COMPLETED);
    assert.equal(relocked?.isCompleted, true);
    assert.equal(Number(relocked?.amountUsd), 101);
    assert.equal(Number(relocked?.commissionUsd), 5);
  });
});
