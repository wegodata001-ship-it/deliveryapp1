import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { prisma } from "@/lib/prisma";
import { OS } from "@/lib/order-status-slugs";
import {
  previewWeekOpenOrderAutoCancel,
  runWeekOpenOrderAutoCancel,
} from "@/lib/week-open-order-auto-cancel";
import {
  WEEK_END_AUTO_CANCEL_REVIEW_REASON,
  WEEK_END_OPEN_ORDER_DELETE_ACTION,
  WEEK_END_OPEN_ORDER_DELETE_REASON,
} from "@/lib/week-open-order-auto-cancel-policy";
import { getCustomerCommissionBalanceUsd } from "@/lib/customer-commission-balance";
import { getCustomerAccountBalances } from "@/lib/customer-account-balances";
import { paymentIntakeWeekFinancialScope } from "@/lib/customer-financial-scope";

const TEST_CODE = "WKCAN155";
const AH155_NOW = new Date("2026-12-29T12:00:00+02:00");
const AH156_NOW = new Date("2027-01-03T00:30:00+02:00");

function isolatedDb(): boolean {
  const url = process.env.DATABASE_URL ?? "";
  return url.includes("127.0.0.1:55440") || url.includes("wego_intake");
}

describe("week open order auto cancel — isolated DB", () => {
  it("AH-155 to AH-156 hard-deletes unpaid OPEN orders and holds paid ones for review", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }

    const admin = await prisma.user.findFirst({
      where: { role: "ADMIN", isActive: true },
      select: { id: true },
    });
    assert.ok(admin, "admin user required");

    const existing = await prisma.customer.findFirst({
      where: { customerCode: TEST_CODE },
      select: { id: true },
    });
    if (existing) {
      await prisma.orderEditRequest.deleteMany({ where: { order: { customerId: existing.id } } });
      await prisma.payment.deleteMany({ where: { customerId: existing.id } });
      await prisma.order.deleteMany({ where: { customerId: existing.id } });
      await prisma.customer.delete({ where: { id: existing.id } });
    }

    const customer = await prisma.customer.create({
      data: {
        customerCode: TEST_CODE,
        displayName: "Week Cancel 155",
        nameHe: "Week Cancel 155",
        countryCode: "TR",
      },
      select: { id: true },
    });

    const unpaid = await prisma.order.create({
      data: {
        customerId: customer.id,
        orderNumber: "WKCAN-155-OPEN",
        weekCode: "AH-155",
        countryCode: "TR",
        sourceCountry: "TURKEY",
        status: OS.OPEN,
        orderDate: new Date("2026-12-29T12:00:00"),
        amountUsd: 100,
        commissionUsd: 5,
        totalUsd: 105,
        customerCodeSnapshot: TEST_CODE,
        customerNameSnapshot: "Week Cancel 155",
      },
    });
    const paid = await prisma.order.create({
      data: {
        customerId: customer.id,
        orderNumber: "WKCAN-155-PAID",
        weekCode: "AH-155",
        countryCode: "TR",
        sourceCountry: "TURKEY",
        status: OS.OPEN,
        orderDate: new Date("2026-12-29T12:00:00"),
        amountUsd: 80,
        commissionUsd: 4,
        totalUsd: 84,
        customerCodeSnapshot: TEST_CODE,
        customerNameSnapshot: "Week Cancel 155",
      },
    });
    const currentWeek = await prisma.order.create({
      data: {
        customerId: customer.id,
        orderNumber: "WKCAN-156-OPEN",
        weekCode: "AH-156",
        countryCode: "TR",
        sourceCountry: "TURKEY",
        status: OS.OPEN,
        orderDate: new Date("2027-01-03T12:00:00"),
        amountUsd: 50,
        commissionUsd: 2,
        totalUsd: 52,
        customerCodeSnapshot: TEST_CODE,
        customerNameSnapshot: "Week Cancel 155",
      },
    });
    const completed = await prisma.order.create({
      data: {
        customerId: customer.id,
        orderNumber: "WKCAN-155-DONE",
        weekCode: "AH-155",
        countryCode: "TR",
        sourceCountry: "TURKEY",
        status: OS.COMPLETED,
        orderDate: new Date("2026-12-28T12:00:00"),
        amountUsd: 40,
        commissionUsd: 2,
        totalUsd: 42,
        customerCodeSnapshot: TEST_CODE,
        customerNameSnapshot: "Week Cancel 155",
      },
    });

    await prisma.payment.create({
      data: {
        customerId: customer.id,
        orderId: paid.id,
        countryCode: "TR",
        weekCode: "AH-155",
        paymentDate: new Date("2026-12-29T12:00:00"),
        amountUsd: 10,
        currency: "USD",
        paymentMethod: "CASH",
        isPaid: true,
        status: "ACTIVE",
      },
    });

    const during155 = await runWeekOpenOrderAutoCancel({
      now: AH155_NOW,
      onlyCustomerId: customer.id,
    });
    assert.equal(during155.currentWeekCode, "AH-155");
    const stillOpen = await prisma.order.findUnique({ where: { id: unpaid.id }, select: { status: true } });
    assert.equal(stillOpen?.status, OS.OPEN);

    const commissionBefore = await getCustomerCommissionBalanceUsd(customer.id, {
      sourceCountry: "TURKEY",
    });

    const rolled = await runWeekOpenOrderAutoCancel({
      now: AH156_NOW,
      onlyCustomerId: customer.id,
    });
    assert.equal(rolled.currentWeekCode, "AH-156");

    const unpaidAfter = await prisma.order.findUnique({
      where: { id: unpaid.id },
      select: { status: true, deletedAt: true },
    });
    const paidAfter = await prisma.order.findUnique({
      where: { id: paid.id },
      select: { status: true, deletedAt: true },
    });
    const currentAfter = await prisma.order.findUnique({
      where: { id: currentWeek.id },
      select: { status: true },
    });
    const completedAfter = await prisma.order.findUnique({
      where: { id: completed.id },
      select: { status: true },
    });

    assert.equal(unpaidAfter, null);
    assert.equal(paidAfter?.status, OS.OPEN);
    assert.equal(paidAfter?.deletedAt, null);
    assert.equal(currentAfter?.status, OS.OPEN);
    assert.equal(completedAfter?.status, OS.COMPLETED);

    const audits = await prisma.auditLog.findMany({
      where: {
        actionType: WEEK_END_OPEN_ORDER_DELETE_ACTION,
        entityId: unpaid.id,
      },
      orderBy: { createdAt: "desc" },
    });
    const audit = audits[0];
    assert.ok(audit);
    const newValue = audit?.newValue as { deleted?: boolean; reason?: string } | null;
    assert.equal(newValue?.deleted, true);
    assert.equal(newValue?.reason, WEEK_END_OPEN_ORDER_DELETE_REASON);
    assert.equal(audits.length >= 1, true);

    const review = await prisma.orderEditRequest.findFirst({
      where: { orderId: paid.id, requestReason: WEEK_END_AUTO_CANCEL_REVIEW_REASON },
    });
    assert.ok(review);
    assert.equal(review?.status, "PENDING");

    const second = await runWeekOpenOrderAutoCancel({
      now: AH156_NOW,
      onlyCustomerId: customer.id,
    });
    const unpaidAgain = await prisma.order.findUnique({
      where: { id: unpaid.id },
      select: { status: true },
    });
    assert.equal(unpaidAgain, null);
    const reviewCount = await prisma.orderEditRequest.count({
      where: { orderId: paid.id, requestReason: WEEK_END_AUTO_CANCEL_REVIEW_REASON },
    });
    assert.equal(reviewCount, 1);
    assert.equal(second.deletedCount, 0);
    assert.equal(second.cancelledCount, 0);

    const commissionAfter = await getCustomerCommissionBalanceUsd(customer.id, {
      sourceCountry: "TURKEY",
    });
    assert.ok(commissionAfter <= commissionBefore - 4.99);

    const books = await getCustomerAccountBalances(
      customer.id,
      paymentIntakeWeekFinancialScope({ selectedWeekCode: "AH-156", sourceCountry: "TURKEY" }),
    );
    assert.equal(books.ordersCount >= 1, true);
    const deletedGone = await prisma.order.count({
      where: { id: unpaid.id },
    });
    assert.equal(deletedGone, 0);

    const leftover = await prisma.order.create({
      data: {
        customerId: customer.id,
        orderNumber: "WKCAN-155-LEFTOVER",
        weekCode: "AH-155",
        countryCode: "TR",
        sourceCountry: "TURKEY",
        status: OS.OPEN,
        orderDate: new Date("2026-12-29T12:00:00"),
        amountUsd: 20,
        commissionUsd: 1,
        totalUsd: 21,
        customerCodeSnapshot: TEST_CODE,
        customerNameSnapshot: "Week Cancel 155",
      },
    });
    await prisma.$executeRaw`
      INSERT INTO "WeekOpenOrderLifecycleRun" ("closedWeekCode", "countryCode", "startedAt", "completedAt", "cancelledCount", "deletedCount", "reviewCount")
      VALUES ('AH-155', 'TR', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 0, 1, 1)
      ON CONFLICT ("closedWeekCode", "countryCode") DO UPDATE
      SET "completedAt" = CURRENT_TIMESTAMP
    `;
    const leftoverRun = await runWeekOpenOrderAutoCancel({
      now: AH156_NOW,
      onlyCustomerId: customer.id,
    });
    const leftoverAfter = await prisma.order.findUnique({
      where: { id: leftover.id },
      select: { id: true },
    });
    assert.equal(leftoverAfter, null);
    assert.equal(leftoverRun.deletedCount >= 1, true);
  });

  it("ActualCurrentWeek AH-155 hard-deletes leftover unpaid OPEN orders from AH-153 and AH-154", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }

    const existing = await prisma.customer.findFirst({
      where: { customerCode: "WKCANNOW" },
      select: { id: true },
    });
    if (existing) {
      await prisma.orderEditRequest.deleteMany({ where: { order: { customerId: existing.id } } });
      await prisma.payment.deleteMany({ where: { customerId: existing.id } });
      await prisma.order.deleteMany({ where: { customerId: existing.id } });
      await prisma.customer.delete({ where: { id: existing.id } });
    }

    const customer = await prisma.customer.create({
      data: {
        customerCode: "WKCANNOW",
        displayName: "Week Cancel Now",
        nameHe: "Week Cancel Now",
        countryCode: "TR",
      },
      select: { id: true },
    });

    const unpaid153 = await prisma.order.create({
      data: {
        customerId: customer.id,
        orderNumber: "WKCAN-153-OPEN",
        weekCode: "AH-153",
        countryCode: "TR",
        sourceCountry: "TURKEY",
        status: OS.OPEN,
        orderDate: new Date("2026-12-15T12:00:00"),
        amountUsd: 10,
        commissionUsd: 0,
        totalUsd: 10,
        customerCodeSnapshot: "WKCANNOW",
        customerNameSnapshot: "Week Cancel Now",
      },
    });
    const unpaid154BlankWeek = await prisma.order.create({
      data: {
        customerId: customer.id,
        orderNumber: "WKCAN-154-BLANK",
        weekCode: "",
        countryCode: "TR",
        sourceCountry: "TURKEY",
        status: OS.OPEN,
        orderDate: new Date("2026-12-22T12:00:00"),
        amountUsd: 11,
        commissionUsd: 0,
        totalUsd: 11,
        customerCodeSnapshot: "WKCANNOW",
        customerNameSnapshot: "Week Cancel Now",
      },
    });
    const waiting154 = await prisma.order.create({
      data: {
        customerId: customer.id,
        orderNumber: "WKCAN-154-WAIT",
        weekCode: "AH-154",
        countryCode: "TR",
        sourceCountry: "TURKEY",
        status: OS.WAITING_FOR_EXECUTION,
        orderDate: new Date("2026-12-22T12:00:00"),
        amountUsd: 12,
        commissionUsd: 0,
        totalUsd: 12,
        customerCodeSnapshot: "WKCANNOW",
        customerNameSnapshot: "Week Cancel Now",
      },
    });
    const completed154 = await prisma.order.create({
      data: {
        customerId: customer.id,
        orderNumber: "WKCAN-154-DONE",
        weekCode: "AH-154",
        countryCode: "TR",
        sourceCountry: "TURKEY",
        status: OS.COMPLETED,
        orderDate: new Date("2026-12-22T12:00:00"),
        amountUsd: 13,
        commissionUsd: 0,
        totalUsd: 13,
        customerCodeSnapshot: "WKCANNOW",
        customerNameSnapshot: "Week Cancel Now",
      },
    });
    const open155 = await prisma.order.create({
      data: {
        customerId: customer.id,
        orderNumber: "WKCAN-155-KEEP",
        weekCode: "AH-155",
        countryCode: "TR",
        sourceCountry: "TURKEY",
        status: OS.OPEN,
        orderDate: new Date("2026-12-29T12:00:00"),
        amountUsd: 14,
        commissionUsd: 0,
        totalUsd: 14,
        customerCodeSnapshot: "WKCANNOW",
        customerNameSnapshot: "Week Cancel Now",
      },
    });
    const paid154 = await prisma.order.create({
      data: {
        customerId: customer.id,
        orderNumber: "WKCAN-154-PAID",
        weekCode: "AH-154",
        countryCode: "TR",
        sourceCountry: "TURKEY",
        status: OS.OPEN,
        orderDate: new Date("2026-12-22T12:00:00"),
        amountUsd: 15,
        commissionUsd: 0,
        totalUsd: 15,
        customerCodeSnapshot: "WKCANNOW",
        customerNameSnapshot: "Week Cancel Now",
      },
    });
    await prisma.payment.create({
      data: {
        customerId: customer.id,
        orderId: paid154.id,
        countryCode: "TR",
        weekCode: "AH-155",
        paymentDate: new Date("2026-12-29T12:00:00"),
        amountUsd: 15,
        currency: "USD",
        paymentMethod: "CASH",
        isPaid: true,
        status: "ACTIVE",
      },
    });

    const preview = await previewWeekOpenOrderAutoCancel();
    assert.equal(preview.currentWeekCode, "AH-155");
    assert.equal(
      preview.eligible.some((row) => row.orderId === unpaid153.id),
      true,
    );
    assert.equal(
      preview.eligible.some((row) => row.orderId === unpaid154BlankWeek.id),
      true,
    );

    const run = await runWeekOpenOrderAutoCancel({ onlyCustomerId: customer.id });
    assert.equal(run.currentWeekCode, "AH-155");
    assert.equal(await prisma.order.findUnique({ where: { id: unpaid153.id } }), null);
    assert.equal(await prisma.order.findUnique({ where: { id: unpaid154BlankWeek.id } }), null);
    assert.equal((await prisma.order.findUnique({ where: { id: waiting154.id } }))?.status, OS.WAITING_FOR_EXECUTION);
    assert.equal((await prisma.order.findUnique({ where: { id: completed154.id } }))?.status, OS.COMPLETED);
    assert.equal((await prisma.order.findUnique({ where: { id: open155.id } }))?.status, OS.OPEN);
    assert.equal((await prisma.order.findUnique({ where: { id: paid154.id } }))?.status, OS.OPEN);

    await prisma.orderEditRequest.deleteMany({ where: { order: { customerId: customer.id } } });
    await prisma.payment.deleteMany({ where: { customerId: customer.id } });
    await prisma.order.deleteMany({ where: { customerId: customer.id } });
    await prisma.customer.delete({ where: { id: customer.id } });
  });
});
