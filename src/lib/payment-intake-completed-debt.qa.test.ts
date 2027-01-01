/**
 * Completed orders with outstanding debt stay collectible.
 * Run:
 *   $env:DATABASE_URL="postgresql://wego@127.0.0.1:55440/wego_intake?pgbouncer=false"
 *   node -r ./scripts/shims/register-server-only.cjs --import tsx --test src/lib/payment-intake-completed-debt.qa.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { OS } from "@/lib/order-status-slugs";
import { loadPaymentIntakeOrdersForCustomer } from "@/lib/payment-intake-load";
import { getCustomerAccountBalances } from "@/lib/customer-account-balances";
import { currentCustomerFinancialScopeForWorkCountry } from "@/lib/customer-financial-scope";
import { buildCustomerAccountLedger } from "@/lib/customer-account-ledger";
import { loadCollectibleRemainingUsdByOrderId } from "@/lib/orders-list-collectible-remaining";
import { loadCashflowKpiDrill } from "@/lib/flow-control/services/cashflow-kpi-drill-service";
import { planPaymentIntentAdjustments } from "@/lib/payment-method-payment-intent";
import { collectibleDebtFromIntakeSnapshot } from "@/lib/payment-intake-preview";
import { completeFullyPaidOrdersInTx } from "@/lib/order-auto-completion";
import { executePaymentCancellation } from "@/lib/payment-cancellation";
import { orderEditDeniedReason } from "@/lib/order-edit-lock";
import { ORDER_OPERATION_COMPLETED_READONLY_ERROR } from "@/lib/order-completion-lock";
import { cashControlWeekReconciliationPaymentsWhere } from "@/lib/cash-control-week-payments";
import { aggregateDailyIntakes } from "@/lib/cash-control-daily";
import { convertUsdToIlsNet } from "@/lib/usd-balance-ils-vat";
import type { PaymentLine } from "@/lib/payment-updated";

const MARK = "QA-COMPLETED-DEBT";
const RATE = 3.5;
const WEEK = "AH-155";
const ORDER_DATE = new Date("2026-12-30T00:00:00.000Z");
const SAVE_URL = "http://127.0.0.1:3001/api/payment-intake/save";
const LOGIN_URL = "http://127.0.0.1:3001/api/auth/login";

type MethodCase = {
  name: string;
  method: string;
  currency: "USD" | "ILS";
};

const METHODS: MethodCase[] = [
  { name: "cash", method: "CASH", currency: "USD" },
  { name: "bank", method: "BANK_TRANSFER", currency: "USD" },
  { name: "credit", method: "CREDIT", currency: "ILS" },
  { name: "check", method: "CHECK", currency: "ILS" },
  { name: "other", method: "OTHER", currency: "USD" },
];

function isolatedDb(): boolean {
  const url = process.env.DATABASE_URL ?? "";
  return url.includes("127.0.0.1:55440") || url.includes("wego_intake");
}

function paymentLine(method: MethodCase, amountUsd: number, id: string): PaymentLine {
  if (method.currency === "ILS") {
    const ils = convertUsdToIlsNet(amountUsd, RATE);
    return {
      id,
      vatMode: "EXEMPT",
      usdAmount: "",
      ilsAmount: ils,
      usdPaymentMethod: method.method,
      ilsPaymentMethod: method.method,
      paymentMethod: method.method,
      ...(method.method === "CHECK"
        ? {
            ilsChecks: [
              {
                id: `${id}-chk`,
                checkNumber: "1001",
                dueDateYmd: "2027-01-15",
                amount: ils,
              },
            ],
          }
        : {}),
    };
  }
  return {
    id,
    vatMode: "EXEMPT",
    usdAmount: amountUsd,
    ilsAmount: "",
    usdPaymentMethod: method.method,
    ilsPaymentMethod: method.method,
    paymentMethod: method.method,
  };
}

async function loginCookie(): Promise<string | null> {
  try {
    const res = await fetch(LOGIN_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "intake-bench", password: "intake-bench-pass" }),
    });
    const cookie = res.headers.get("set-cookie") ?? "";
    const match = cookie.match(/wego_admin_session=[^;]+/);
    return match?.[0] ?? null;
  } catch {
    return null;
  }
}

async function saveIntake(cookie: string, body: Record<string, unknown>) {
  const res = await fetch(SAVE_URL, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(body),
  });
  return (await res.json()) as {
    ok: boolean;
    error?: string;
    saved?: { primaryPaymentId?: string | null; paymentNumber?: number | null };
  };
}

describe("completed orders with outstanding debt", () => {
  let customerId = "";
  let cookie: string | null = null;
  let adminId = "";

  before(async () => {
    if (!isolatedDb()) return;
    const existing = await prisma.customer.findFirst({
      where: { customerCode: MARK },
      select: { id: true },
    });
    if (existing) {
      await prisma.paymentCheck.deleteMany({ where: { payment: { customerId: existing.id } } }).catch(() => {});
      await prisma.paymentMethodAllocation.deleteMany({ where: { payment: { customerId: existing.id } } }).catch(() => {});
      await prisma.payment.deleteMany({ where: { customerId: existing.id } });
      await prisma.orderPaymentBreakdown.deleteMany({ where: { order: { customerId: existing.id } } });
      await prisma.order.deleteMany({ where: { customerId: existing.id } });
      await prisma.customer.delete({ where: { id: existing.id } });
    }
    const customer = await prisma.customer.create({
      data: {
        customerCode: MARK,
        displayName: MARK,
        nameHe: MARK,
        countryCode: "TR",
        isActive: true,
      },
      select: { id: true },
    });
    customerId = customer.id;
    const admin = await prisma.user.findFirst({
      where: { username: "intake-bench", isActive: true },
      select: { id: true },
    });
    adminId = admin?.id ?? "";
    cookie = await loginCookie();
  });

  async function deleteCustomerTree(id: string) {
    await prisma.paymentCheck.deleteMany({ where: { payment: { customerId: id } } }).catch(() => {});
    await prisma.paymentMethodAllocation.deleteMany({ where: { payment: { customerId: id } } }).catch(() => {});
    await prisma.paymentAdjustmentFee.deleteMany({ where: { customerId: id } }).catch(() => {});
    await prisma.payment.deleteMany({ where: { customerId: id } });
    await prisma.orderPaymentBreakdown.deleteMany({ where: { order: { customerId: id } } });
    await prisma.order.deleteMany({ where: { customerId: id } });
    await prisma.customer.delete({ where: { id } }).catch(() => {});
  }

  after(async () => {
    const rows = await prisma.customer.findMany({
      where: { customerCode: { startsWith: MARK } },
      select: { id: true },
    });
    for (const row of rows) await deleteCustomerTree(row.id);
  });

  async function createCompletedUnpaid(suffix: string, totalUsd: number, method = "CASH") {
    const order = await prisma.order.create({
      data: {
        customerId,
        customerNameSnapshot: MARK,
        customerCodeSnapshot: MARK,
        orderNumber: `${MARK}-${suffix}`,
        status: OS.COMPLETED,
        isCompleted: true,
        amountUsd: new Prisma.Decimal(totalUsd),
        commissionUsd: new Prisma.Decimal(0),
        totalUsd: new Prisma.Decimal(totalUsd),
        usdRateUsed: new Prisma.Decimal(RATE),
        snapshotFinalDollarRate: new Prisma.Decimal(RATE),
        exchangeRate: new Prisma.Decimal(RATE),
        paymentMethod: method,
        sourceCountry: "TURKEY",
        countryCode: "TR",
        weekCode: WEEK,
        orderDate: ORDER_DATE,
      },
      select: { id: true, orderNumber: true },
    });
    await prisma.orderPaymentBreakdown.create({
      data: {
        orderId: order.id,
        paymentMethod: method,
        amount: new Prisma.Decimal(totalUsd),
        currency: "USD",
        paidAmount: new Prisma.Decimal(0),
        remainingAmount: new Prisma.Decimal(totalUsd),
      },
    });
    return order;
  }

  async function remainingUsd(orderId: string): Promise<number> {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: { totalUsd: true, amountUsd: true, commissionUsd: true },
    });
    const paid = await prisma.payment.aggregate({
      where: { orderId, status: "ACTIVE", amountUsd: { not: null } },
      _sum: { amountUsd: true },
    });
    const total = Number(order?.totalUsd ?? 0);
    return Math.round((total - Number(paid._sum.amountUsd ?? 0)) * 100) / 100;
  }

  it("does not use completed status to hide collectible debt", () => {
    const load = readFileSync("src/lib/payment-intake-load.ts", "utf8");
    const save = readFileSync("src/app/admin/payments-updated/actions.ts", "utf8");
    const adjust = readFileSync("src/app/admin/payments-updated/payment-method-adjustment-actions.ts", "utf8");
    const cancel = readFileSync("src/lib/payment-cancellation.ts", "utf8");
    assert.equal(load.includes('isCompleted'), false);
    assert.equal(save.includes("where: { id: affected.orderId, isCompleted: true }"), false);
    assert.equal(adjust.includes("assertOrdersNotOperationCompleted"), false);
    assert.equal(cancel.includes("reopenCompletedOrdersIfDebtRemains"), false);
  });

  it("shows a completed unpaid order in intake, balances, ledger, collectible debt, and cash-flow remaining", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }
    const order = await createCompletedUnpaid("VIEW", 180, "BANK_TRANSFER");
    const intake = await loadPaymentIntakeOrdersForCustomer({
      customerId,
      weekCodeForOpenBalances: WEEK,
      paymentWorkCountryRaw: "TURKEY",
    });
    assert.equal(intake.ok, true);
    if (!intake.ok) return;
    const row = intake.orders.find((item) => item.id === order.id);
    assert.ok(row);
    assert.equal(row?.dbRemainingUsd, "180.00");
    assert.equal(row?.orderStatus, OS.COMPLETED);

    const books = await getCustomerAccountBalances(
      customerId,
      currentCustomerFinancialScopeForWorkCountry("TR"),
    );
    assert.equal(books.openDebtUsd >= 180, true);

    const ledger = await buildCustomerAccountLedger({
      customerId,
      sourceCountry: "TURKEY",
    });
    const ledgerOrder = ledger.rows.find((item) => item.orderId === order.id && item.kind === "ORDER");
    assert.ok(ledgerOrder);
    assert.equal(ledgerOrder?.orderOpenRemainingUsd, "180.00");
    assert.equal(Number(ledger.openDebtUsd) >= 180, true);

    const collectible = await loadCollectibleRemainingUsdByOrderId([customerId], "TR");
    assert.equal(collectible.get(order.id), 180);

    const cashflowSrc = readFileSync("src/lib/flow-control/services/cashflow-kpi-drill-service.ts", "utf8");
    assert.equal(cashflowSrc.includes("isCompleted"), false);
    const cashflowOrder = await prisma.order.findFirst({
      where: { id: order.id, weekCode: WEEK, countryCode: "TR", deletedAt: null },
      select: { id: true, totalUsd: true, amountUsd: true, commissionUsd: true, status: true },
    });
    assert.ok(cashflowOrder);
    assert.equal(cashflowOrder?.status, OS.COMPLETED);
    assert.equal(await remainingUsd(order.id), 180);
    const drill = await loadCashflowKpiDrill("remainingToPay", [WEEK], "TR");
    assert.ok((drill?.rows.length ?? 0) > 0);

    const debt = collectibleDebtFromIntakeSnapshot(intake.orders, books.openDebtUsd);
    assert.equal(debt >= 180, true);

    const plan = planPaymentIntentAdjustments({
      orders: intake.orders.filter((item) => item.id === order.id),
      intents: [{ method: "CASH", currency: "USD", amountNative: 180 }],
      exchangeRate: RATE,
      customerOpenDebtUsd: 180,
    });
    assert.equal(plan.ok, true);
    if (plan.ok) assert.equal(plan.orderChanges.length > 0, true);

    const locked = await prisma.order.findUnique({
      where: { id: order.id },
      select: { status: true, isCompleted: true },
    });
    assert.equal(
      orderEditDeniedReason({ id: "admin", role: "ADMIN" }, locked!),
      ORDER_OPERATION_COMPLETED_READONLY_ERROR,
    );
  });

  it("saves full, partial, overpay, and cancel across supported methods without leaving completed", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }
    if (!cookie) {
      t.skip("isolated Next 3001 login required");
      return;
    }

    for (const method of METHODS) {
      const methodCustomer = await prisma.customer.create({
        data: {
          customerCode: `${MARK}-${method.name}`.slice(0, 32),
          displayName: `${MARK} ${method.name}`,
          nameHe: MARK,
          countryCode: "TR",
          isActive: true,
        },
        select: { id: true },
      });
      const previousCustomerId = customerId;
      customerId = methodCustomer.id;
      const full = await createCompletedUnpaid(`FULL-${method.name}`, 40, method.method);
      const fullSave = await saveIntake(cookie, {
        customerId,
        receivedToday: false,
        paymentDateYmd: "2026-12-31",
        paymentTimeHm: "10:00",
        intakeDateYmd: "2026-12-31",
        weekCode: WEEK,
        workCountry: "TURKEY",
        dollarRate: String(RATE),
        payments: [paymentLine(method, 40, `full-${method.name}`)],
        includedOrderIds: [full.id],
      });
      assert.equal(fullSave.ok, true, `${method.name} full: ${fullSave.error ?? ""}`);
      const fullAfter = await prisma.order.findUnique({
        where: { id: full.id },
        select: { isCompleted: true, status: true },
      });
      assert.equal(fullAfter?.isCompleted, true);
      assert.equal(fullAfter?.status, OS.COMPLETED);
      assert.equal(await remainingUsd(full.id) <= 0.02, true);

      const partial = await createCompletedUnpaid(`PART-${method.name}`, 50, method.method);
      const partSave = await saveIntake(cookie, {
        customerId,
        receivedToday: false,
        paymentDateYmd: "2026-12-31",
        paymentTimeHm: "10:05",
        intakeDateYmd: "2026-12-31",
        weekCode: WEEK,
        workCountry: "TURKEY",
        dollarRate: String(RATE),
        payments: [paymentLine(method, 20, `part-${method.name}`)],
        includedOrderIds: [partial.id],
      });
      assert.equal(partSave.ok, true, `${method.name} partial: ${partSave.error ?? ""}`);
      const partAfter = await prisma.order.findUnique({
        where: { id: partial.id },
        select: { isCompleted: true, status: true },
      });
      assert.equal(partAfter?.isCompleted, true);
      assert.equal(partAfter?.status, OS.COMPLETED);
      assert.equal(Math.abs((await remainingUsd(partial.id)) - 30) <= 0.05, true);
      const closePartial = await saveIntake(cookie, {
        customerId,
        receivedToday: false,
        paymentDateYmd: "2026-12-31",
        paymentTimeHm: "10:06",
        intakeDateYmd: "2026-12-31",
        weekCode: WEEK,
        workCountry: "TURKEY",
        dollarRate: String(RATE),
        payments: [paymentLine(method, 30, `part-close-${method.name}`)],
        includedOrderIds: [partial.id],
      });
      assert.equal(closePartial.ok, true, `${method.name} close partial: ${closePartial.error ?? ""}`);

      const over = await createCompletedUnpaid(`OVER-${method.name}`, 25, method.method);
      const overSave = await saveIntake(cookie, {
        customerId,
        receivedToday: false,
        paymentDateYmd: "2026-12-31",
        paymentTimeHm: "10:10",
        intakeDateYmd: "2026-12-31",
        weekCode: WEEK,
        workCountry: "TURKEY",
        dollarRate: String(RATE),
        payments: [paymentLine(method, 30, `over-${method.name}`)],
        includedOrderIds: [over.id],
        surplusDisposition: "credit",
        autoAdjustIntents: [
          {
            method: method.method,
            currency: method.currency,
            amountNative: method.currency === "ILS" ? convertUsdToIlsNet(30, RATE) : 30,
          },
        ],
      });
      assert.equal(overSave.ok, true, `${method.name} overpay: ${overSave.error ?? ""}`);
      const overAfter = await prisma.order.findUnique({
        where: { id: over.id },
        select: { isCompleted: true, status: true },
      });
      assert.equal(overAfter?.isCompleted, true);
      assert.equal(await remainingUsd(over.id) <= 0.02, true);

      const cancelOrder = await createCompletedUnpaid(`CAN-${method.name}`, 35, method.method);
      const cancelSave = await saveIntake(cookie, {
        customerId,
        receivedToday: false,
        paymentDateYmd: "2026-12-31",
        paymentTimeHm: "10:15",
        intakeDateYmd: "2026-12-31",
        weekCode: WEEK,
        workCountry: "TURKEY",
        dollarRate: String(RATE),
        payments: [paymentLine(method, 35, `can-${method.name}`)],
        includedOrderIds: [cancelOrder.id],
      });
      assert.equal(cancelSave.ok, true, `${method.name} cancel-setup: ${cancelSave.error ?? ""}`);
      assert.ok(cancelSave.saved?.primaryPaymentId);
      try {
        await executePaymentCancellation({
          paymentId: cancelSave.saved!.primaryPaymentId!,
          actorUserId: adminId,
          reason: "QA completed debt cancel",
          directByAdmin: true,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!message.includes("static generation store missing")) throw error;
      }
      const cancelAfter = await prisma.order.findUnique({
        where: { id: cancelOrder.id },
        select: { isCompleted: true, status: true },
      });
      assert.equal(cancelAfter?.isCompleted, true);
      assert.equal(cancelAfter?.status, OS.COMPLETED);
      assert.equal(Math.abs((await remainingUsd(cancelOrder.id)) - 35) <= 0.05, true);
      customerId = previousCustomerId;
    }

    const comboCustomer = await prisma.customer.create({
      data: {
        customerCode: `${MARK}-COMBO`,
        displayName: `${MARK} combo`,
        nameHe: MARK,
        countryCode: "TR",
        isActive: true,
      },
      select: { id: true },
    });
    customerId = comboCustomer.id;
    const combo = await createCompletedUnpaid("COMBO", 60, "CASH");
    const comboSave = await saveIntake(cookie, {
      customerId,
      receivedToday: false,
      paymentDateYmd: "2026-12-31",
      paymentTimeHm: "10:20",
      intakeDateYmd: "2026-12-31",
      weekCode: WEEK,
      workCountry: "TURKEY",
      dollarRate: String(RATE),
      payments: [
        paymentLine(METHODS[0]!, 25, "combo-cash"),
        paymentLine(METHODS[1]!, 35, "combo-bank"),
      ],
      includedOrderIds: [combo.id],
      autoAdjustIntents: [
        { method: "CASH", currency: "USD", amountNative: 25 },
        { method: "BANK_TRANSFER", currency: "USD", amountNative: 35 },
      ],
    });
    assert.equal(comboSave.ok, true, `combo: ${comboSave.error ?? ""}`);
    const comboAfter = await prisma.order.findUnique({
      where: { id: combo.id },
      select: { isCompleted: true },
    });
    assert.equal(comboAfter?.isCompleted, true);

    const cashflowPays = await prisma.payment.findMany({
      where: {
        AND: [{ customerId }, cashControlWeekReconciliationPaymentsWhere(WEEK, "TR")],
      },
      select: {
        id: true,
        paymentDate: true,
        createdAt: true,
        amountUsd: true,
        amountIls: true,
        currency: true,
        paymentMethod: true,
        usdPaymentMethod: true,
        ilsPaymentMethod: true,
        paymentNumber: true,
        paymentCode: true,
        businessType: true,
        orderId: true,
      },
    });
    const daily = aggregateDailyIntakes(cashflowPays);
    const intakeTotal = [...daily.values()].reduce((sum, day) => {
      return sum + Object.values(day).reduce((inner, value) => inner + value, 0);
    }, 0);
    assert.equal(intakeTotal > 0, true);
  });

  it("auto-completes a fully paid order that is not yet completed", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }
    const order = await prisma.order.create({
      data: {
        customerId,
        customerNameSnapshot: MARK,
        orderNumber: `${MARK}-AUTO`,
        status: OS.COMPLETED,
        isCompleted: false,
        amountUsd: new Prisma.Decimal(22),
        commissionUsd: new Prisma.Decimal(0),
        totalUsd: new Prisma.Decimal(22),
        sourceCountry: "TURKEY",
        countryCode: "TR",
        weekCode: WEEK,
        orderDate: ORDER_DATE,
      },
      select: { id: true },
    });
    await prisma.payment.create({
      data: {
        customerId,
        orderId: order.id,
        countryCode: "TR",
        weekCode: WEEK,
        paymentDate: new Date("2026-12-31T12:00:00"),
        amountUsd: 22,
        currency: "USD",
        paymentMethod: "CASH",
        isPaid: true,
        status: "ACTIVE",
      },
    });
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
    assert.equal(after?.status, OS.COMPLETED);
  });
});
