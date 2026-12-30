/**
 * Isolated DB + isolated Next on 3001.
 * Run:
 *   $env:DATABASE_URL="postgresql://wego@127.0.0.1:55440/wego_intake?pgbouncer=false"
 *   node -r ./scripts/shims/register-server-only.cjs --import tsx --test src/lib/historical-week-order-status.qa.test.ts
 */
import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { SignJWT } from "jose";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { OS } from "@/lib/order-status-slugs";
import { PM } from "@/lib/payment-method-slugs";
import { HISTORICAL_OPEN_ORDER_NOT_SAVED_MESSAGE } from "@/lib/historical-week-order-status";
import { runWeekOpenOrderAutoCancel } from "@/lib/week-open-order-auto-cancel";
import { getAhWeekRange } from "@/lib/weeks/ah-week";

const MARK = "QA-HIST-WEEK";
const BASE = "http://localhost:3001";
const AH154 = getAhWeekRange("AH-154");
const AH155 = getAhWeekRange("AH-155");
const AH155_NOW = new Date("2026-12-29T12:00:00+02:00");
const AH156_NOW = new Date("2027-01-03T00:30:00+02:00");

function isolatedDb(): boolean {
  const url = process.env.DATABASE_URL ?? "";
  return url.includes("127.0.0.1:55440") || url.includes("wego_intake");
}

async function signCookie(user: { id: string; role: "ADMIN" | "EMPLOYEE"; fullName: string; perms: string[] }) {
  const secret = process.env.SESSION_SECRET?.trim();
  const key = secret && secret.length >= 16 ? secret : "wego-local-dev-only-session-secret-32chars";
  const token = await new SignJWT({ role: user.role, name: user.fullName, perms: user.perms })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime("2h")
    .sign(new TextEncoder().encode(key));
  return `wego_admin_session=${token}`;
}

describe("historical week order creation isolated", () => {
  let customerId = "";
  let adminCookie = "";
  let createdIds: string[] = [];

  before(async () => {
    if (!isolatedDb()) return;
    const db = await prisma.$queryRaw<Array<{ db: string }>>`SELECT current_database() AS db`;
    if (db[0]?.db !== "wego_intake") throw new Error(`wrong db: ${db[0]?.db}`);

    const admin = await prisma.user.findFirst({
      where: { username: "intake-bench", isActive: true, role: "ADMIN" },
      select: { id: true, fullName: true },
    });
    if (!admin) throw new Error("missing intake-bench admin");
    adminCookie = await signCookie({ id: admin.id, role: "ADMIN", fullName: admin.fullName, perms: [] });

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
        displayName: MARK,
        customerCode: MARK,
        countryCode: "TR",
        isActive: true,
      },
      select: { id: true },
    });
    customerId = customer.id;
  });

  after(async () => {
    if (!isolatedDb()) return;
    if (createdIds.length > 0) {
      await prisma.payment.deleteMany({ where: { orderId: { in: createdIds } } });
      await prisma.order.deleteMany({ where: { id: { in: createdIds } } });
    }
    if (customerId) {
      await prisma.payment.deleteMany({ where: { customerId } });
      await prisma.order.deleteMany({ where: { customerId } });
      await prisma.customer.delete({ where: { id: customerId } }).catch(() => {});
    }
  });

  function createPayload(status: string, dateYmd: string, weekCode: string) {
    return {
      mode: "create",
      customerId,
      amountUsd: "100.00",
      feeUsd: "5.00",
      commissionPercent: "5.00",
      paymentMethod: PM.CASH,
      status,
      notes: MARK,
      sourceCountry: "TURKEY",
      weekCode,
      orderExecutionDateYmd: dateYmd,
      intakeDateYmd: dateYmd,
      intakeTimeHm: "10:00",
      vatPercent: "18",
      finalRateOverride: "3.5000",
      financialSnapshot: {
        baseDollarRate: "3.5000",
        dollarFee: "0",
        finalDollarRate: "3.5000",
      },
    };
  }

  async function postCreate(body: Record<string, unknown>) {
    const res = await fetch(`${BASE}/api/orders/capture`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: adminCookie },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as {
      ok?: boolean;
      error?: string;
      saved?: { orderId?: string };
      orderNumber?: string;
    };
    return { status: res.status, json };
  }

  it("TEST 01-05: previous-week create stays open; OPEN is rejected; WAITING/COMPLETED/current OPEN save", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }
    assert.ok(AH154?.from);
    assert.ok(AH155?.from);

    const openPrev = await postCreate(createPayload(OS.OPEN, AH154!.from, "AH-154"));
    assert.equal(openPrev.json.ok, false);
    assert.equal(openPrev.json.error, HISTORICAL_OPEN_ORDER_NOT_SAVED_MESSAGE);
    const leakedOpen = await prisma.order.findFirst({
      where: { customerId, weekCode: "AH-154", status: OS.OPEN, notes: MARK },
      select: { id: true },
    });
    assert.equal(leakedOpen, null);

    const waiting = await postCreate(createPayload(OS.WAITING_FOR_EXECUTION, AH154!.from, "AH-154"));
    assert.equal(waiting.json.ok, true, waiting.json.error);
    assert.ok(waiting.json.saved?.orderId);
    createdIds.push(waiting.json.saved!.orderId!);
    const waitingRow = await prisma.order.findUnique({
      where: { id: waiting.json.saved!.orderId! },
      select: { status: true, weekCode: true },
    });
    assert.equal(waitingRow?.status, OS.WAITING_FOR_EXECUTION);
    assert.equal(waitingRow?.weekCode, "AH-154");

    const completed = await postCreate(createPayload(OS.COMPLETED, AH154!.from, "AH-154"));
    assert.equal(completed.json.ok, true, completed.json.error);
    assert.ok(completed.json.saved?.orderId);
    createdIds.push(completed.json.saved!.orderId!);
    const completedRow = await prisma.order.findUnique({
      where: { id: completed.json.saved!.orderId! },
      select: { status: true, weekCode: true },
    });
    assert.equal(completedRow?.status, OS.COMPLETED);
    assert.equal(completedRow?.weekCode, "AH-154");

    const openCurrent = await postCreate(createPayload(OS.OPEN, "2026-12-29", "AH-155"));
    assert.equal(openCurrent.json.ok, true, openCurrent.json.error);
    assert.ok(openCurrent.json.saved?.orderId);
    createdIds.push(openCurrent.json.saved!.orderId!);
    const currentRow = await prisma.order.findUnique({
      where: { id: openCurrent.json.saved!.orderId! },
      select: { status: true, weekCode: true },
    });
    assert.equal(currentRow?.status, OS.OPEN);
    assert.equal(currentRow?.weekCode, "AH-155");
  });

  it("existing WAITING order changed to OPEN in a closed week is hard-deleted unless finance exists", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }
    const unpaid = await prisma.order.create({
      data: {
        customerId,
        orderNumber: `${MARK}-WAIT`,
        weekCode: "AH-154",
        countryCode: "TR",
        sourceCountry: "TURKEY",
        status: OS.WAITING_FOR_EXECUTION,
        orderDate: new Date("2026-12-22T12:00:00"),
        orderExecutionDate: new Date("2026-12-22T12:00:00"),
        intakeDateTime: new Date("2026-12-22T10:00:00"),
        amountUsd: new Prisma.Decimal(100),
        commissionUsd: new Prisma.Decimal(5),
        totalUsd: new Prisma.Decimal(105),
        commissionPercent: new Prisma.Decimal(5),
        paymentMethod: PM.CASH,
        usdRateUsed: new Prisma.Decimal("3.5000"),
        snapshotFinalDollarRate: new Prisma.Decimal("3.5000"),
        exchangeRate: new Prisma.Decimal("3.5000"),
        customerCodeSnapshot: MARK,
        customerNameSnapshot: MARK,
        notes: MARK,
      },
      select: { id: true },
    });
    createdIds.push(unpaid.id);

    const paid = await prisma.order.create({
      data: {
        customerId,
        orderNumber: `${MARK}-PAID`,
        weekCode: "AH-154",
        countryCode: "TR",
        sourceCountry: "TURKEY",
        status: OS.WAITING_FOR_EXECUTION,
        orderDate: new Date("2026-12-22T12:00:00"),
        orderExecutionDate: new Date("2026-12-22T12:00:00"),
        intakeDateTime: new Date("2026-12-22T10:00:00"),
        amountUsd: new Prisma.Decimal(80),
        commissionUsd: new Prisma.Decimal(4),
        totalUsd: new Prisma.Decimal(84),
        commissionPercent: new Prisma.Decimal(5),
        paymentMethod: PM.CASH,
        usdRateUsed: new Prisma.Decimal("3.5000"),
        snapshotFinalDollarRate: new Prisma.Decimal("3.5000"),
        exchangeRate: new Prisma.Decimal("3.5000"),
        customerCodeSnapshot: MARK,
        customerNameSnapshot: MARK,
        notes: MARK,
      },
      select: { id: true },
    });
    createdIds.push(paid.id);
    await prisma.payment.create({
      data: {
        customerId,
        orderId: paid.id,
        countryCode: "TR",
        weekCode: "AH-154",
        paymentDate: new Date("2026-12-22T12:00:00"),
        amountUsd: new Prisma.Decimal(10),
        currency: "USD",
        paymentMethod: PM.CASH,
        isPaid: true,
        status: "ACTIVE",
      },
    });

    const unpaidRes = await fetch(`${BASE}/api/orders/status`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: adminCookie },
      body: JSON.stringify({ orderId: unpaid.id, status: OS.OPEN }),
    });
    const unpaidJson = (await unpaidRes.json()) as { ok?: boolean; error?: string };
    assert.equal(unpaidJson.ok, true, unpaidJson.error);
    const unpaidAfter = await prisma.order.findUnique({ where: { id: unpaid.id }, select: { id: true } });
    assert.equal(unpaidAfter, null);

    const paidRes = await fetch(`${BASE}/api/orders/status`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: adminCookie },
      body: JSON.stringify({ orderId: paid.id, status: OS.OPEN }),
    });
    const paidJson = (await paidRes.json()) as { ok?: boolean; error?: string };
    assert.equal(paidJson.ok, false);
    const paidAfter = await prisma.order.findUnique({
      where: { id: paid.id },
      select: { status: true, deletedAt: true },
    });
    assert.equal(paidAfter?.status, OS.WAITING_FOR_EXECUTION);
    assert.equal(paidAfter?.deletedAt, null);
    const paymentStill = await prisma.payment.count({ where: { orderId: paid.id } });
    assert.equal(paymentStill, 1);
  });

  it("TEST 06-08: week move deletes eligible OPEN orders, keeps WAITING, and protects payments", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }

    const unpaid = await prisma.order.create({
      data: {
        customerId,
        orderNumber: `${MARK}-155-OPEN`,
        weekCode: "AH-155",
        countryCode: "TR",
        sourceCountry: "TURKEY",
        status: OS.OPEN,
        orderDate: new Date("2026-12-29T12:00:00"),
        amountUsd: 50,
        commissionUsd: 2,
        totalUsd: 52,
        customerCodeSnapshot: MARK,
        customerNameSnapshot: MARK,
      },
    });
    const waiting = await prisma.order.create({
      data: {
        customerId,
        orderNumber: `${MARK}-154-WAIT`,
        weekCode: "AH-154",
        countryCode: "TR",
        sourceCountry: "TURKEY",
        status: OS.WAITING_FOR_EXECUTION,
        orderDate: new Date("2026-12-22T12:00:00"),
        amountUsd: 40,
        commissionUsd: 2,
        totalUsd: 42,
        customerCodeSnapshot: MARK,
        customerNameSnapshot: MARK,
      },
    });
    const paid = await prisma.order.create({
      data: {
        customerId,
        orderNumber: `${MARK}-155-PAID`,
        weekCode: "AH-155",
        countryCode: "TR",
        sourceCountry: "TURKEY",
        status: OS.OPEN,
        orderDate: new Date("2026-12-29T12:00:00"),
        amountUsd: 30,
        commissionUsd: 1,
        totalUsd: 31,
        customerCodeSnapshot: MARK,
        customerNameSnapshot: MARK,
      },
    });
    createdIds.push(unpaid.id, waiting.id, paid.id);
    await prisma.payment.create({
      data: {
        customerId,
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

    const during155 = await runWeekOpenOrderAutoCancel({ now: AH155_NOW, onlyCustomerId: customerId });
    assert.equal(during155.currentWeekCode, "AH-155");
    const stillOpen = await prisma.order.findUnique({ where: { id: unpaid.id }, select: { status: true } });
    assert.equal(stillOpen?.status, OS.OPEN);

    const rolled = await runWeekOpenOrderAutoCancel({ now: AH156_NOW, onlyCustomerId: customerId });
    assert.equal(rolled.currentWeekCode, "AH-156");
    const unpaidAfter = await prisma.order.findUnique({ where: { id: unpaid.id } });
    const waitingAfter = await prisma.order.findUnique({
      where: { id: waiting.id },
      select: { status: true },
    });
    const paidAfter = await prisma.order.findUnique({
      where: { id: paid.id },
      select: { status: true, deletedAt: true },
    });
    assert.equal(unpaidAfter, null);
    assert.equal(waitingAfter?.status, OS.WAITING_FOR_EXECUTION);
    assert.equal(paidAfter?.status, OS.OPEN);
    assert.equal(paidAfter?.deletedAt, null);
    assert.equal(await prisma.payment.count({ where: { orderId: paid.id } }), 1);
  });
});
