/**
 * Split and partial payment intake.
 * Run:
 *   $env:DATABASE_URL="postgresql://wego@127.0.0.1:55440/wego_intake?pgbouncer=false"
 *   node -r ./scripts/shims/register-server-only.cjs --import tsx --test src/lib/payment-intake-split-save.qa.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { OS } from "@/lib/order-status-slugs";
import { convertDebtUsdToIlsIncludingVat, convertUsdToIlsNet } from "@/lib/usd-balance-ils-vat";
import { getCustomerAccountBalances } from "@/lib/customer-account-balances";
import { currentCustomerFinancialScopeForWorkCountry } from "@/lib/customer-financial-scope";
import { applyDualCurrencyMatching } from "@/lib/payment-method-matching-engine";
import type { PaymentLine } from "@/lib/payment-updated";

const MARK = "QA-SPLIT-SAVE-QA";
const RATE = 3.5;
const WEEK = "AH-155";
const ORDER_DATE = new Date("2026-12-30T00:00:00.000Z");
const SAVE_URL = "http://127.0.0.1:3001/api/payment-intake/save";
const LOGIN_URL = "http://127.0.0.1:3001/api/auth/login";

function isolatedDb(): boolean {
  const url = process.env.DATABASE_URL ?? "";
  return url.includes("127.0.0.1:55440") || url.includes("wego_intake");
}

function usdLine(method: string, amount: number, id: string): PaymentLine {
  return {
    id,
    vatMode: "EXEMPT",
    usdAmount: amount,
    ilsAmount: "",
    usdPaymentMethod: method,
    ilsPaymentMethod: method,
    paymentMethod: method,
  };
}

function ilsVatLine(method: string, usd: number, id: string): PaymentLine {
  const ils = convertDebtUsdToIlsIncludingVat(usd, RATE);
  return {
    id,
    vatMode: "INCLUDING_VAT",
    usdAmount: "",
    ilsAmount: ils,
    usdPaymentMethod: method,
    ilsPaymentMethod: method,
    paymentMethod: method,
    ...(method === "CHECK"
      ? {
          ilsChecks: [
            {
              id: `${id}-chk`,
              checkNumber: "2001",
              dueDateYmd: "2027-01-15",
              amount: ils,
            },
          ],
        }
      : {}),
  };
}

function ilsCreditLine(usd: number, id: string): PaymentLine {
  return ilsVatLine("CREDIT", usd, id);
}

function ilsNetLine(method: string, usd: number, id: string): PaymentLine {
  const ils = convertUsdToIlsNet(usd, RATE);
  return {
    id,
    vatMode: "EXEMPT",
    usdAmount: "",
    ilsAmount: ils,
    usdPaymentMethod: method,
    ilsPaymentMethod: method,
    paymentMethod: method,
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
    return cookie.match(/wego_admin_session=[^;]+/)?.[0] ?? null;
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
  return (await res.json()) as { ok: boolean; error?: string };
}

describe("split and partial payment save", () => {
  let cookie: string | null = null;

  before(async () => {
    if (!isolatedDb()) return;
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

  async function createCustomerOrder(params: {
    suffix: string;
    status: string;
    isCompleted: boolean;
    methods: Array<{ method: string; amount: number; currency: "USD" | "ILS"; remaining: number }>;
  }) {
    const code = `${MARK}-${params.suffix}`;
    const existing = await prisma.customer.findFirst({ where: { customerCode: code }, select: { id: true } });
    if (existing) await deleteCustomerTree(existing.id);
    const customer = await prisma.customer.create({
      data: { customerCode: code, displayName: code, nameHe: code, countryCode: "TR", isActive: true },
      select: { id: true },
    });
    const order = await prisma.order.create({
      data: {
        customerId: customer.id,
        customerNameSnapshot: code,
        customerCodeSnapshot: code,
        orderNumber: `${code}-1000`,
        status: params.status,
        isCompleted: params.isCompleted,
        amountUsd: new Prisma.Decimal(1000),
        commissionUsd: new Prisma.Decimal(0),
        totalUsd: new Prisma.Decimal(1000),
        usdRateUsed: new Prisma.Decimal(RATE),
        snapshotFinalDollarRate: new Prisma.Decimal(RATE),
        exchangeRate: new Prisma.Decimal(RATE),
        paymentMethod: params.methods.length === 1 ? params.methods[0]!.method : "OTHER",
        sourceCountry: "TURKEY",
        countryCode: "TR",
        weekCode: WEEK,
        orderDate: ORDER_DATE,
      },
      select: { id: true },
    });
    for (const row of params.methods) {
      await prisma.orderPaymentBreakdown.create({
        data: {
          orderId: order.id,
          paymentMethod: row.method,
          amount: new Prisma.Decimal(row.amount),
          currency: row.currency,
          paidAmount: new Prisma.Decimal(0),
          remainingAmount: new Prisma.Decimal(row.remaining),
        },
      });
    }
    return { customer, order, code };
  }

  async function remainingUsd(orderId: string) {
    const order = await prisma.order.findUnique({ where: { id: orderId }, select: { totalUsd: true } });
    const paid = await prisma.payment.aggregate({
      where: { orderId, status: "ACTIVE", amountUsd: { not: null } },
      _sum: { amountUsd: true },
    });
    return Math.round((Number(order?.totalUsd ?? 0) - Number(paid._sum.amountUsd ?? 0)) * 100) / 100;
  }

  function saveBody(customerId: string, orderId: string, payments: PaymentLine[], extra?: Record<string, unknown>) {
    return {
      customerId,
      receivedToday: false,
      paymentDateYmd: "2026-12-31",
      paymentTimeHm: "11:00",
      intakeDateYmd: "2026-12-31",
      weekCode: WEEK,
      workCountry: "TURKEY",
      dollarRate: String(RATE),
      payments,
      includedOrderIds: [orderId],
      ...extra,
    };
  }

  it("matching converts ILS credit including VAT to the net USD debt", () => {
    const dual = applyDualCurrencyMatching({
      balances: [
        {
          breakdownId: "cr",
          orderId: "o1",
          method: "CREDIT",
          bucket: "CREDIT",
          label: "אשראי",
          currency: "ILS",
          planned: 4130,
          paid: 0,
          remaining: 4130,
          status: "open",
        },
      ],
      enteredByBucket: [{ bucket: "CREDIT", label: "אשראי", currency: "ILS", entered: 4130 }],
      orderIdsOldestFirst: ["o1"],
      rateByOrderId: new Map([["o1", RATE]]),
      vatModeByBucket: { CREDIT: "INCLUDING_VAT" },
      orderUsdByOrderId: new Map([["o1", 1000]]),
    });
    assert.equal(dual.amountUsdByOrderId.get("o1"), 1000);
  });

  it("saves sequential partial payments and a planned cash+bank split", async (t) => {
    if (!isolatedDb() || !cookie) {
      t.skip("isolated 3001 QA is required");
      return;
    }

    const seq = await createCustomerOrder({
      suffix: "SEQ",
      status: OS.OPEN,
      isCompleted: false,
      methods: [{ method: "CASH", amount: 1000, currency: "USD", remaining: 1000 }],
    });
    const part = await saveIntake(cookie, saveBody(seq.customer.id, seq.order.id, [usdLine("CASH", 400, "seq-400")]));
    assert.equal(part.ok, true, part.error);
    assert.equal(await remainingUsd(seq.order.id), 600);
    const close = await saveIntake(cookie, saveBody(seq.customer.id, seq.order.id, [usdLine("CASH", 600, "seq-600")]));
    assert.equal(close.ok, true, close.error);
    assert.equal(await remainingUsd(seq.order.id), 0);

    const plan = await createCustomerOrder({
      suffix: "PLAN",
      status: OS.COMPLETED,
      isCompleted: true,
      methods: [
        { method: "CASH", amount: 400, currency: "USD", remaining: 400 },
        { method: "BANK_TRANSFER", amount: 600, currency: "USD", remaining: 600 },
      ],
    });
    const split = await saveIntake(
      cookie,
      saveBody(plan.customer.id, plan.order.id, [
        usdLine("CASH", 400, "plan-cash"),
        usdLine("BANK_TRANSFER", 600, "plan-bank"),
      ]),
    );
    assert.equal(split.ok, true, split.error);
    assert.equal(await remainingUsd(plan.order.id), 0);
    const after = await prisma.order.findUnique({
      where: { id: plan.order.id },
      select: { status: true, isCompleted: true },
    });
    assert.equal(after?.isCompleted, true);
    assert.equal(after?.status, OS.COMPLETED);

    const partialSplit = await createCustomerOrder({
      suffix: "PART",
      status: OS.OPEN,
      isCompleted: false,
      methods: [
        { method: "CASH", amount: 400, currency: "USD", remaining: 400 },
        { method: "BANK_TRANSFER", amount: 600, currency: "USD", remaining: 600 },
      ],
    });
    const first = await saveIntake(
      cookie,
      saveBody(partialSplit.customer.id, partialSplit.order.id, [
        usdLine("CASH", 400, "part-cash"),
        usdLine("BANK_TRANSFER", 300, "part-bank"),
      ]),
    );
    assert.equal(first.ok, true, first.error);
    assert.equal(await remainingUsd(partialSplit.order.id), 300);
    const bankRow = await prisma.orderPaymentBreakdown.findFirst({
      where: { orderId: partialSplit.order.id, paymentMethod: "BANK_TRANSFER" },
      select: { remainingAmount: true, paidAmount: true },
    });
    assert.equal(Number(bankRow?.paidAmount ?? 0), 300);
    assert.equal(Number(bankRow?.remainingAmount ?? 0), 300);
    const second = await saveIntake(
      cookie,
      saveBody(partialSplit.customer.id, partialSplit.order.id, [usdLine("BANK_TRANSFER", 300, "part-close")]),
    );
    assert.equal(second.ok, true, second.error);
    assert.equal(await remainingUsd(partialSplit.order.id), 0);
  });

  it("keeps method-deviation and overpayment blocks, then saves cash+credit after auto-adjust", async (t) => {
    if (!isolatedDb() || !cookie) {
      t.skip("isolated 3001 QA is required");
      return;
    }

    const unplanned = await createCustomerOrder({
      suffix: "UNPLAN",
      status: OS.OPEN,
      isCompleted: false,
      methods: [{ method: "CASH", amount: 1000, currency: "USD", remaining: 1000 }],
    });
    const blocked = await saveIntake(
      cookie,
      saveBody(unplanned.customer.id, unplanned.order.id, [
        usdLine("CASH", 400, "un-cash"),
        usdLine("BANK_TRANSFER", 600, "un-bank"),
      ]),
    );
    assert.equal(blocked.ok, false);
    assert.match(blocked.error ?? "", /אמצעי התשלום/);

    const over = await createCustomerOrder({
      suffix: "OVER",
      status: OS.COMPLETED,
      isCompleted: true,
      methods: [{ method: "CASH", amount: 1000, currency: "USD", remaining: 1000 }],
    });
    const overBlocked = await saveIntake(
      cookie,
      saveBody(over.customer.id, over.order.id, [usdLine("CASH", 1100, "over-1100")]),
    );
    assert.equal(overBlocked.ok, false);
    const credited = await saveIntake(
      cookie,
      saveBody(over.customer.id, over.order.id, [usdLine("CASH", 1100, "over-1100b")], {
        surplusDisposition: "credit",
        saveSurplusAsCredit: true,
      }),
    );
    assert.equal(credited.ok, true, credited.error);
    const books = await getCustomerAccountBalances(
      over.customer.id,
      currentCustomerFinancialScopeForWorkCountry("TR"),
    );
    assert.equal(Number(books.openDebtUsd), 0);
    assert.ok(Number(books.availableCreditUsd) >= 99.9);

    const creditIls = convertDebtUsdToIlsIncludingVat(1000, RATE);
    const creditOnly = await createCustomerOrder({
      suffix: "CREDIT",
      status: OS.COMPLETED,
      isCompleted: true,
      methods: [{ method: "CREDIT", amount: creditIls, currency: "ILS", remaining: creditIls }],
    });
    const creditSave = await saveIntake(
      cookie,
      saveBody(creditOnly.customer.id, creditOnly.order.id, [ilsCreditLine(1000, "credit-1000")]),
    );
    assert.equal(creditSave.ok, true, creditSave.error);
    assert.equal(await remainingUsd(creditOnly.order.id), 0);
    const creditPay = await prisma.payment.findFirst({
      where: { customerId: creditOnly.customer.id, status: "ACTIVE", orderId: creditOnly.order.id },
      select: { amountUsd: true },
    });
    assert.equal(Number(creditPay?.amountUsd ?? 0), 1000);
    const creditRem = await prisma.orderPaymentBreakdown.findFirst({
      where: { orderId: creditOnly.order.id, paymentMethod: "CREDIT" },
      select: { remainingAmount: true },
    });
    assert.equal(Number(creditRem?.remainingAmount ?? 0), 0);

    const creditNetIls = convertUsdToIlsNet(1000, RATE);
    const creditNet = await createCustomerOrder({
      suffix: "CREDITNET",
      status: OS.OPEN,
      isCompleted: false,
      methods: [{ method: "CREDIT", amount: creditNetIls, currency: "ILS", remaining: creditNetIls }],
    });
    const creditNetSave = await saveIntake(
      cookie,
      saveBody(creditNet.customer.id, creditNet.order.id, [ilsCreditLine(1000, "credit-net-1000")]),
    );
    assert.equal(creditNetSave.ok, true, creditNetSave.error);
    assert.equal(await remainingUsd(creditNet.order.id), 0);
    const creditNetPay = await prisma.payment.findFirst({
      where: { customerId: creditNet.customer.id, status: "ACTIVE", orderId: creditNet.order.id },
      select: { amountUsd: true },
    });
    assert.equal(Number(creditNetPay?.amountUsd ?? 0), 1000);

    const combo = await createCustomerOrder({
      suffix: "COMBO",
      status: OS.OPEN,
      isCompleted: false,
      methods: [{ method: "CASH", amount: 1000, currency: "USD", remaining: 1000 }],
    });
    const comboLines = [usdLine("CASH", 400, "combo-cash"), ilsCreditLine(600, "combo-credit")];
    const comboBlocked = await saveIntake(cookie, saveBody(combo.customer.id, combo.order.id, comboLines));
    assert.equal(comboBlocked.ok, false);
    const comboSaved = await saveIntake(
      cookie,
      saveBody(combo.customer.id, combo.order.id, comboLines, {
        autoAdjustIntents: [
          { method: "CASH", currency: "USD", amountNative: 400, vatMode: "EXEMPT" },
          {
            method: "CREDIT",
            currency: "ILS",
            amountNative: convertDebtUsdToIlsIncludingVat(600, RATE),
            vatMode: "INCLUDING_VAT",
          },
        ],
      }),
    );
    assert.equal(comboSaved.ok, true, comboSaved.error);
    assert.equal(await remainingUsd(combo.order.id), 0);
    const comboPay = await prisma.payment.findFirst({
      where: { customerId: combo.customer.id, status: "ACTIVE", orderId: combo.order.id },
      select: { amountUsd: true },
    });
    assert.equal(Number(comboPay?.amountUsd ?? 0), 1000);
  });

  it("saves supported method combinations and two cash lines without duplicating the capture", async (t) => {
    if (!isolatedDb() || !cookie) {
      t.skip("isolated 3001 QA is required");
      return;
    }

    const twoCash = await createCustomerOrder({
      suffix: "TWOCASH",
      status: OS.OPEN,
      isCompleted: false,
      methods: [{ method: "CASH", amount: 1000, currency: "USD", remaining: 1000 }],
    });
    const twoCashSave = await saveIntake(
      cookie,
      saveBody(twoCash.customer.id, twoCash.order.id, [
        usdLine("CASH", 400, "two-a"),
        usdLine("CASH", 600, "two-b"),
      ]),
    );
    assert.equal(twoCashSave.ok, true, twoCashSave.error);
    assert.equal(await remainingUsd(twoCash.order.id), 0);
    const twoCashPays = await prisma.payment.findMany({
      where: { customerId: twoCash.customer.id, status: "ACTIVE" },
      select: { amountUsd: true, paymentNumber: true },
    });
    assert.equal(twoCashPays.length, 1);
    assert.equal(Number(twoCashPays[0]?.amountUsd ?? 0), 1000);

    const combos: Array<{
      suffix: string;
      methods: Array<{ method: string; amount: number; currency: "USD" | "ILS"; remaining: number }>;
      lines: PaymentLine[];
    }> = [
      {
        suffix: "CASHBANKILS",
        methods: [
          { method: "CASH", amount: 400, currency: "USD", remaining: 400 },
          {
            method: "BANK_TRANSFER",
            amount: convertDebtUsdToIlsIncludingVat(600, RATE),
            currency: "ILS",
            remaining: convertDebtUsdToIlsIncludingVat(600, RATE),
          },
        ],
        lines: [usdLine("CASH", 400, "cb-cash"), ilsVatLine("BANK_TRANSFER", 600, "cb-bank")],
      },
      {
        suffix: "CASHCHECK",
        methods: [
          { method: "CASH", amount: 400, currency: "USD", remaining: 400 },
          {
            method: "CHECK",
            amount: convertDebtUsdToIlsIncludingVat(600, RATE),
            currency: "ILS",
            remaining: convertDebtUsdToIlsIncludingVat(600, RATE),
          },
        ],
        lines: [usdLine("CASH", 400, "ck-cash"), ilsVatLine("CHECK", 600, "ck-check")],
      },
      {
        suffix: "BANKCREDIT",
        methods: [
          {
            method: "BANK_TRANSFER",
            amount: convertDebtUsdToIlsIncludingVat(400, RATE),
            currency: "ILS",
            remaining: convertDebtUsdToIlsIncludingVat(400, RATE),
          },
          {
            method: "CREDIT",
            amount: convertDebtUsdToIlsIncludingVat(600, RATE),
            currency: "ILS",
            remaining: convertDebtUsdToIlsIncludingVat(600, RATE),
          },
        ],
        lines: [ilsVatLine("BANK_TRANSFER", 400, "bc-bank"), ilsCreditLine(600, "bc-credit")],
      },
      {
        suffix: "OTHERUSD",
        methods: [
          { method: "CASH", amount: 700, currency: "USD", remaining: 700 },
          { method: "OTHER", amount: 300, currency: "USD", remaining: 300 },
        ],
        lines: [usdLine("CASH", 700, "ot-cash"), usdLine("OTHER", 300, "ot-other")],
      },
    ];

    for (const combo of combos) {
      const created = await createCustomerOrder({
        suffix: combo.suffix,
        status: OS.COMPLETED,
        isCompleted: true,
        methods: combo.methods,
      });
      const saved = await saveIntake(
        cookie,
        saveBody(created.customer.id, created.order.id, combo.lines),
      );
      assert.equal(saved.ok, true, `${combo.suffix}: ${saved.error ?? ""}`);
      assert.equal(await remainingUsd(created.order.id), 0, combo.suffix);
      const pay = await prisma.payment.findFirst({
        where: { customerId: created.customer.id, status: "ACTIVE", orderId: created.order.id },
        select: { amountUsd: true },
      });
      assert.equal(Number(pay?.amountUsd ?? 0), 1000, combo.suffix);
      const allocs = await prisma.paymentMethodAllocation.findMany({
        where: { payment: { customerId: created.customer.id } },
        select: { method: true, amountUsd: true },
      });
      assert.ok(allocs.length >= 2, combo.suffix);
    }

    const cashIls = await createCustomerOrder({
      suffix: "CASHILS",
      status: OS.OPEN,
      isCompleted: false,
      methods: [
        {
          method: "CASH",
          amount: convertUsdToIlsNet(1000, RATE),
          currency: "ILS",
          remaining: convertUsdToIlsNet(1000, RATE),
        },
      ],
    });
    const cashIlsSave = await saveIntake(
      cookie,
      saveBody(cashIls.customer.id, cashIls.order.id, [ilsNetLine("CASH", 1000, "cash-ils")]),
    );
    assert.equal(cashIlsSave.ok, true, cashIlsSave.error);
    assert.equal(await remainingUsd(cashIls.order.id), 0);
  });
});
