/**
 * Isolated DB + isolated Next on 3001.
 * Run:
 *   $env:DATABASE_URL="postgresql://wego@127.0.0.1:55440/wego_intake?pgbouncer=false"
 *   node -r ./scripts/shims/register-server-only.cjs --import tsx --test src/lib/order-edit-permission.qa.test.ts
 */
import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { SignJWT } from "jose";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { OS } from "@/lib/order-status-slugs";
import { ORDER_OPERATION_COMPLETED_READONLY_ERROR } from "@/lib/order-completion-lock";
import { ORDER_EXECUTED_EMPLOYEE_EDIT_DENIED } from "@/lib/order-edit-lock";
import { paymentIntakeOrderRateGate } from "@/lib/payment-intake-order-rate-match";
import { PM } from "@/lib/payment-method-slugs";

const MARK = "QA-ORDER-EDIT-PERM";
const BASE = "http://localhost:3001";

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

function updatePayload(order: {
  id: string;
  customerId: string;
  amountUsd: Prisma.Decimal | null;
  commissionUsd: Prisma.Decimal | null;
  commissionPercent: Prisma.Decimal;
  paymentMethod: string | null;
  status: string;
  notes: string | null;
  usdRateUsed: Prisma.Decimal | null;
  sourceCountry: string | null;
  weekCode?: string | null;
}, patch: Record<string, unknown> = {}) {
  const rate = order.usdRateUsed ? Number(order.usdRateUsed).toFixed(4) : "3.5000";
  return {
    mode: "update",
    orderId: order.id,
    customerId: order.customerId,
    amountUsd: Number(order.amountUsd ?? 0).toFixed(2),
    feeUsd: Number(order.commissionUsd ?? 0).toFixed(2),
    commissionPercent: Number(order.commissionPercent ?? 0).toFixed(2),
    paymentMethod: order.paymentMethod || PM.CASH,
    status: order.status,
    notes: order.notes ?? "",
    sourceCountry: order.sourceCountry || "TURKEY",
    weekCode: order.weekCode ?? "AH-155",
    orderExecutionDateYmd: "2026-12-29",
    intakeDateYmd: "2026-12-29",
    intakeTimeHm: "10:00",
    keepExistingOrderRates: true,
    finalRateOverride: rate,
    financialSnapshot: {
      baseDollarRate: rate,
      dollarFee: "0",
      finalDollarRate: rate,
    },
    ...patch,
  };
}

describe("order edit permission isolated", () => {
  let customerId = "";
  let adminId = "";
  let employeeId = "";
  let executedId = "";
  let lockedId = "";
  let openId = "";
  let paidExecutedId = "";
  let adminCookie = "";
  let employeeCookie = "";
  let paymentId = "";

  before(async () => {
    if (!isolatedDb()) return;
    const db = await prisma.$queryRaw<Array<{ db: string }>>`SELECT current_database() AS db`;
    if (db[0]?.db !== "wego_intake") throw new Error(`wrong db: ${db[0]?.db}`);

    const admin = await prisma.user.findFirst({
      where: { username: "intake-bench", isActive: true, role: "ADMIN" },
      select: { id: true, fullName: true, role: true },
    });
    if (!admin) throw new Error("missing intake-bench admin");
    adminId = admin.id;

    const editPerm = await prisma.permission.findFirst({ where: { key: "edit_orders" }, select: { id: true } });
    const viewPerm = await prisma.permission.findFirst({ where: { key: "view_orders" }, select: { id: true } });
    if (!editPerm || !viewPerm) throw new Error("missing order permissions");

    const employee = await prisma.user.create({
      data: {
        fullName: MARK,
        username: `qa-edit-emp-${Date.now().toString().slice(-6)}`,
        passwordHash: "qa-not-used",
        role: "EMPLOYEE",
        isActive: true,
        permissions: {
          create: [{ permissionId: editPerm.id }, { permissionId: viewPerm.id }],
        },
      },
      select: { id: true, fullName: true },
    });
    employeeId = employee.id;

    adminCookie = await signCookie({ id: admin.id, role: "ADMIN", fullName: admin.fullName, perms: [] });
    employeeCookie = await signCookie({
      id: employee.id,
      role: "EMPLOYEE",
      fullName: employee.fullName,
      perms: ["edit_orders", "view_orders"],
    });

    const customer = await prisma.customer.create({
      data: {
        displayName: MARK,
        customerCode: `QAEP${Date.now().toString().slice(-6)}`,
        isActive: true,
      },
      select: { id: true, customerCode: true },
    });
    customerId = customer.id;

    const common = {
      customerId,
      customerNameSnapshot: MARK,
      customerCodeSnapshot: customer.customerCode,
      amountUsd: new Prisma.Decimal(100),
      commissionUsd: new Prisma.Decimal(5),
      totalUsd: new Prisma.Decimal(105),
      commissionPercent: new Prisma.Decimal(5),
      paymentMethod: PM.CASH,
      usdRateUsed: new Prisma.Decimal("3.5000"),
      snapshotFinalDollarRate: new Prisma.Decimal("3.5000"),
      exchangeRate: new Prisma.Decimal("3.5000"),
      sourceCountry: "TURKEY" as const,
      countryCode: "TR" as const,
      weekCode: "AH-155",
      orderDate: new Date("2026-12-29T00:00:00.000Z"),
      orderExecutionDate: new Date("2026-12-29T00:00:00.000Z"),
      intakeDateTime: new Date("2026-12-29T10:00:00.000Z"),
    };

    const executed = await prisma.order.create({
      data: { ...common, orderNumber: `${MARK}-EXEC`, status: OS.COMPLETED, isCompleted: false, notes: "before-exec" },
      select: { id: true },
    });
    const locked = await prisma.order.create({
      data: { ...common, orderNumber: `${MARK}-LOCK`, status: OS.COMPLETED, isCompleted: true, notes: "before-lock" },
      select: { id: true },
    });
    const open = await prisma.order.create({
      data: { ...common, orderNumber: `${MARK}-OPEN`, status: OS.OPEN, isCompleted: false, notes: "before-open" },
      select: { id: true },
    });
    const paid = await prisma.order.create({
      data: { ...common, orderNumber: `${MARK}-PAID`, status: OS.COMPLETED, isCompleted: false, notes: "before-paid" },
      select: { id: true },
    });
    executedId = executed.id;
    lockedId = locked.id;
    openId = open.id;
    paidExecutedId = paid.id;

    await prisma.orderPaymentBreakdown.create({
      data: {
        orderId: paidExecutedId,
        paymentMethod: PM.CASH,
        amount: new Prisma.Decimal(105),
        currency: "USD",
        paidAmount: new Prisma.Decimal(40),
        remainingAmount: new Prisma.Decimal(65),
      },
    });
    const payment = await prisma.payment.create({
      data: {
        customerId,
        orderId: paidExecutedId,
        countryCode: "TR",
        weekCode: "AH-155",
        paymentDate: new Date("2026-12-29T00:00:00.000Z"),
        currency: "USD",
        amountUsd: new Prisma.Decimal(40),
        exchangeRate: new Prisma.Decimal("3.5000"),
        snapshotFinalDollarRate: new Prisma.Decimal("3.5000"),
        paymentMethod: PM.CASH,
        usdPaymentMethod: PM.CASH,
        isPaid: true,
        status: "ACTIVE",
        createdById: adminId,
      },
      select: { id: true },
    });
    paymentId = payment.id;
  });

  after(async () => {
    if (!isolatedDb()) return;
    if (customerId) {
      await prisma.payment.deleteMany({ where: { customerId } });
      await prisma.order.deleteMany({ where: { customerId } });
      await prisma.customer.delete({ where: { id: customerId } }).catch(() => {});
    }
    if (employeeId) {
      await prisma.userPermission.deleteMany({ where: { userId: employeeId } });
      await prisma.user.delete({ where: { id: employeeId } }).catch(() => {});
    }
  });

  async function loadOrder(id: string) {
    const order = await prisma.order.findUniqueOrThrow({
      where: { id },
      select: {
        id: true,
        customerId: true,
        amountUsd: true,
        commissionUsd: true,
        commissionPercent: true,
        paymentMethod: true,
        status: true,
        notes: true,
        usdRateUsed: true,
        sourceCountry: true,
        weekCode: true,
        isCompleted: true,
        totalUsd: true,
      },
    });
    if (!order.customerId) throw new Error("order missing customer");
    return { ...order, customerId: order.customerId };
  }

  async function postUpdate(cookie: string, body: Record<string, unknown>) {
    const res = await fetch(`${BASE}/api/orders/capture`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as { ok?: boolean; error?: string };
    return { status: res.status, json };
  }

  async function postStatus(cookie: string, orderId: string, status: string) {
    const res = await fetch(`${BASE}/api/orders/status`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ orderId, status }),
    });
    const json = (await res.json()) as { ok?: boolean; error?: string };
    return { status: res.status, json };
  }

  it("TEST 01/07: admin edits an executed order and can change the dollar rate", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }
    const order = await loadOrder(executedId);
    const notesRes = await postUpdate(adminCookie, updatePayload(order, { notes: "admin-exec-edit" }));
    assert.equal(notesRes.json.ok, true, notesRes.json.error);
    const rateRes = await postUpdate(
      adminCookie,
      updatePayload(await loadOrder(executedId), {
        notes: "admin-exec-rate",
        keepExistingOrderRates: false,
        finalRateOverride: "3.7000",
        financialSnapshot: {
          baseDollarRate: "3.7000",
          dollarFee: "0",
          finalDollarRate: "3.7000",
        },
      }),
    );
    assert.equal(rateRes.json.ok, true, rateRes.json.error);
    const after = await prisma.order.findUniqueOrThrow({
      where: { id: executedId },
      select: { status: true, isCompleted: true, notes: true, usdRateUsed: true },
    });
    assert.equal(after.status, OS.COMPLETED);
    assert.equal(after.isCompleted, false);
    assert.equal(after.notes, "admin-exec-rate");
    assert.equal(Number(after.usdRateUsed), 3.7);
    const audit = await prisma.auditLog.findFirst({
      where: { entityType: "Order", entityId: executedId, actionType: "ORDER_UPDATED" },
      orderBy: { createdAt: "desc" },
      select: { userId: true, metadata: true },
    });
    assert.equal(audit?.userId, adminId);
    assert.ok(audit?.metadata);
  });

  it("TEST 02/05: employee cannot edit an executed order from UI payload or API", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }
    const before = await loadOrder(executedId);
    const res = await postUpdate(employeeCookie, updatePayload(before, { notes: "employee-exec-edit" }));
    assert.equal(res.json.ok, false);
    assert.equal(res.json.error, ORDER_EXECUTED_EMPLOYEE_EDIT_DENIED);
    const after = await prisma.order.findUniqueOrThrow({
      where: { id: executedId },
      select: { notes: true, status: true },
    });
    assert.equal(after.notes, before.notes);
    assert.equal(after.status, OS.COMPLETED);
  });

  it("TEST 03/04/06: completed orders stay locked for admin and employee", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }
    const order = await loadOrder(lockedId);
    const adminRes = await postUpdate(adminCookie, updatePayload(order, { notes: "admin-lock-edit" }));
    const employeeRes = await postUpdate(employeeCookie, updatePayload(order, { notes: "employee-lock-edit" }));
    assert.equal(adminRes.json.ok, false);
    assert.equal(adminRes.json.error, ORDER_OPERATION_COMPLETED_READONLY_ERROR);
    assert.equal(employeeRes.json.ok, false);
    assert.equal(employeeRes.json.error, ORDER_OPERATION_COMPLETED_READONLY_ERROR);
    const after = await prisma.order.findUniqueOrThrow({
      where: { id: lockedId },
      select: { notes: true, isCompleted: true },
    });
    assert.equal(after.notes, "before-lock");
    assert.equal(after.isCompleted, true);
  });

  it("TEST 08: editing an executed order with a partial payment keeps the historical payment", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }
    const beforePay = await prisma.payment.findUniqueOrThrow({
      where: { id: paymentId },
      select: { amountUsd: true, paymentMethod: true, exchangeRate: true, status: true },
    });
    const order = await loadOrder(paidExecutedId);
    const res = await postUpdate(adminCookie, updatePayload(order, { notes: "paid-order-edit" }));
    assert.equal(res.json.ok, true, res.json.error);
    const afterPay = await prisma.payment.findUniqueOrThrow({
      where: { id: paymentId },
      select: { amountUsd: true, paymentMethod: true, exchangeRate: true, status: true, orderId: true },
    });
    const payCount = await prisma.payment.count({ where: { orderId: paidExecutedId, status: "ACTIVE" } });
    const breakdown = await prisma.orderPaymentBreakdown.findFirst({
      where: { orderId: paidExecutedId },
      select: { paidAmount: true, paymentMethod: true },
    });
    assert.equal(Number(afterPay.amountUsd), Number(beforePay.amountUsd));
    assert.equal(afterPay.paymentMethod, beforePay.paymentMethod);
    assert.equal(Number(afterPay.exchangeRate), Number(beforePay.exchangeRate));
    assert.equal(afterPay.status, "ACTIVE");
    assert.equal(afterPay.orderId, paidExecutedId);
    assert.equal(payCount, 1);
    assert.equal(Number(breakdown?.paidAmount), 40);
    assert.equal(breakdown?.paymentMethod, PM.CASH);
  });

  it("TEST 09/10: payment rate mismatch stays blocked until the executed order rate is updated", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }
    const before = await loadOrder(executedId);
    const mismatch = paymentIntakeOrderRateGate({
      paymentRate: Number(before.usdRateUsed) + 0.2,
      orders: [{ id: executedId, orderNumber: `${MARK}-EXEC`, rate: Number(before.usdRateUsed) }],
      allocatedOrderIds: [executedId],
      hasIlsPayment: true,
    });
    assert.equal(mismatch.ok, false);
    const ordersRes = await fetch(
      `${BASE}/api/payment-intake/orders?customerId=${customerId}&country=TR`,
      { headers: { cookie: adminCookie } },
    );
    const ordersJson = (await ordersRes.json()) as { orders?: Array<{ id: string; rate?: string | number }> };
    const row = ordersJson.orders?.find((o) => o.id === executedId);
    assert.ok(row, "executed order missing from payment intake reload");
    const matched = paymentIntakeOrderRateGate({
      paymentRate: Number(row?.rate),
      orders: [{ id: executedId, orderNumber: `${MARK}-EXEC`, rate: row?.rate }],
      allocatedOrderIds: [executedId],
      hasIlsPayment: true,
    });
    assert.equal(matched.ok, true);
  });

  it("TEST 11: employee cannot change executed-order status to bypass the lock", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }
    const res = await postStatus(employeeCookie, executedId, OS.OPEN);
    assert.equal(res.json.ok, false);
    const after = await prisma.order.findUniqueOrThrow({
      where: { id: executedId },
      select: { status: true },
    });
    assert.equal(after.status, OS.COMPLETED);
    const bypass = await postUpdate(
      employeeCookie,
      updatePayload(await loadOrder(executedId), { status: OS.OPEN, notes: "status-bypass" }),
    );
    assert.equal(bypass.json.ok, false);
    const still = await prisma.order.findUniqueOrThrow({
      where: { id: executedId },
      select: { status: true, notes: true },
    });
    assert.equal(still.status, OS.COMPLETED);
    assert.notEqual(still.notes, "status-bypass");
  });

  it("TEST 12: open-order permissions stay unchanged", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }
    const order = await loadOrder(openId);
    const adminRes = await postUpdate(adminCookie, updatePayload(order, { notes: "admin-open-edit" }));
    assert.equal(adminRes.json.ok, true, adminRes.json.error);
    const employeeRes = await postUpdate(
      employeeCookie,
      updatePayload(await loadOrder(openId), { intakeTimeHm: "11:15" }),
    );
    assert.notEqual(employeeRes.json.error, ORDER_EXECUTED_EMPLOYEE_EDIT_DENIED);
    assert.notEqual(employeeRes.json.error, ORDER_OPERATION_COMPLETED_READONLY_ERROR);
    if (!employeeRes.json.ok) {
      assert.match(employeeRes.json.error ?? "", /אישור מנהל/);
    }
    const after = await prisma.order.findUniqueOrThrow({
      where: { id: openId },
      select: { notes: true, status: true },
    });
    assert.equal(after.status, OS.OPEN);
    assert.equal(after.notes, "admin-open-edit");
  });

  it("TEST 13: save is blocked if the order is marked completed while the edit form is open", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }
    const order = await loadOrder(executedId);
    await prisma.order.update({ where: { id: executedId }, data: { isCompleted: true } });
    const res = await postUpdate(adminCookie, updatePayload(order, { notes: "race-complete" }));
    assert.equal(res.json.ok, false);
    assert.equal(res.json.error, ORDER_OPERATION_COMPLETED_READONLY_ERROR);
    const after = await prisma.order.findUniqueOrThrow({
      where: { id: executedId },
      select: { notes: true, isCompleted: true },
    });
    assert.equal(after.isCompleted, true);
    assert.notEqual(after.notes, "race-complete");
    await prisma.order.update({ where: { id: executedId }, data: { isCompleted: false } });
  });

  it("TEST 14: balances stay consistent with the central paid and total amounts after edit", async (t) => {
    if (!isolatedDb()) {
      t.skip("isolated DATABASE_URL required");
      return;
    }
    const order = await prisma.order.findUniqueOrThrow({
      where: { id: paidExecutedId },
      select: { totalUsd: true, amountUsd: true, commissionUsd: true },
    });
    const paid = await prisma.payment.aggregate({
      where: { orderId: paidExecutedId, status: "ACTIVE", amountUsd: { not: null } },
      _sum: { amountUsd: true },
    });
    assert.equal(Number(order.totalUsd), Number(order.amountUsd) + Number(order.commissionUsd));
    assert.equal(Number(paid._sum.amountUsd), 40);
    assert.ok(Number(order.totalUsd) > 40);
  });
});
