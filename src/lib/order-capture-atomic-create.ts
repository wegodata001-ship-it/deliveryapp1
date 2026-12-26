import { randomUUID } from "crypto";
import { Prisma, type PaymentPlanStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";

type CaptureDb = Prisma.TransactionClient | typeof prisma;
import {
  orderCounterKey,
  orderNumberCountryPrefix,
  weekNumericPart,
  type WorkCountryCode,
} from "@/lib/work-country";
import { ensureWeekCounterRowReady } from "@/lib/order-week-counter";

export type AtomicCaptureBreakdownRow = {
  paymentMethod: string;
  amount: Prisma.Decimal;
  currency: string;
  remainingAmount: Prisma.Decimal;
};

export type AtomicCaptureCustomer = {
  id: string;
  customerCode: string | null;
  displayName: string;
  customerType: string | null;
  nameAr: string | null;
  nameEn: string | null;
  nameHe: string | null;
};

export type AtomicCaptureCreateInput = {
  customerId: string;
  autoAllocateNumber: boolean;
  requestedOrderNumber: string | null;
  requestedOldOrderNumber: string | null;
  requestedSequence: number;
  weekCode: string;
  workCountry: WorkCountryCode;
  sourceCountry: string;
  typeSnap: string;
  orderDate: Date;
  orderExecutionDate: Date;
  intakeDateTime: Date;
  status: string;
  paymentMethod: string;
  paymentPointId: string | null;
  locationId: string | null;
  amountUsd: Prisma.Decimal;
  commissionUsd: Prisma.Decimal;
  totalUsd: Prisma.Decimal;
  exchangeRate: Prisma.Decimal;
  commissionPercent: Prisma.Decimal;
  vatRate: Prisma.Decimal;
  amountWithoutVat: Prisma.Decimal;
  snapshotBaseDollarRate: Prisma.Decimal;
  snapshotDollarFee: Prisma.Decimal;
  snapshotFinalDollarRate: Prisma.Decimal;
  totalIlsWithVat: Prisma.Decimal;
  totalIlsWithoutVat: Prisma.Decimal;
  vatAmount: Prisma.Decimal;
  amountIls: Prisma.Decimal;
  commissionIls: Prisma.Decimal;
  notes: string | null;
  createdById: string;
  writeFreshBreakdown: boolean;
  breakdownRows: AtomicCaptureBreakdownRow[];
  planStatus: PaymentPlanStatus;
};

export type AtomicCaptureCreateResult =
  | {
      ok: true;
      orderId: string;
      orderNumber: string;
      oldOrderNumber: string;
      sequence: number;
      paymentPlanId: string | null;
      customer: AtomicCaptureCustomer;
    }
  | { ok: false; reason: "customer_missing" | "counter_missing" | "duplicate_number" };

type AtomicRow = {
  order_id: string | null;
  order_number: string | null;
  old_order_number: string | null;
  sequence: number | null;
  customer_id: string | null;
  customer_code: string | null;
  display_name: string | null;
  customer_type: string | null;
  name_ar: string | null;
  name_en: string | null;
  name_he: string | null;
};

function isUniqueViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  const code =
    error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code ?? "") : "";
  return (
    code === "P2002" ||
    code === "23505" ||
    message.includes("23505") ||
    message.toLowerCase().includes("ordernumber")
  );
}

function decimalSql(value: Prisma.Decimal): Prisma.Sql {
  return Prisma.sql`${value.toString()}::decimal`;
}

export async function createCaptureOrderAtomic(
  input: AtomicCaptureCreateInput,
  db: CaptureDb = prisma,
): Promise<AtomicCaptureCreateResult> {
  const orderId = randomUUID();
  const planId = input.writeFreshBreakdown ? randomUUID() : null;
  const counterKey = orderCounterKey(input.workCountry, input.weekCode);
  const prefix = orderNumberCountryPrefix(input.workCountry);
  const weekNum = weekNumericPart(input.weekCode);
  const requestedNumber = input.requestedOrderNumber?.trim() || "";
  const requestedOld = input.requestedOldOrderNumber?.trim() || "";

  const breakdownCte =
    input.writeFreshBreakdown && input.breakdownRows.length > 0
      ? Prisma.sql`
          ins_bd AS (
            INSERT INTO "OrderPaymentBreakdown" (
              id, "orderId", "paymentMethod", amount, currency, "paidUsd", "remainingUsd", "createdAt", "updatedAt"
            )
            SELECT v.id, ${orderId}, v.payment_method, v.amount, v.currency, 0, v.remaining, NOW(), NOW()
            FROM (
              VALUES ${Prisma.join(
                input.breakdownRows.map(
                  (row) =>
                    Prisma.sql`(${randomUUID()}, ${row.paymentMethod}, ${decimalSql(row.amount)}, ${row.currency}, ${decimalSql(row.remainingAmount)})`,
                ),
              )}
            ) AS v(id, payment_method, amount, currency, remaining)
            WHERE EXISTS (SELECT 1 FROM ins_order)
            RETURNING id
          )
        `
      : Prisma.sql`ins_bd AS (SELECT NULL::text AS id)`;

  const planCte =
    input.writeFreshBreakdown && planId
      ? Prisma.sql`
          ins_plan AS (
            INSERT INTO "payment_plan" (
              id, order_id, customer_id, source_week_code, created_in_week_code, status,
              created_by_id, created_at, updated_at
            )
            SELECT
              ${planId},
              ins_order.id,
              cust.id,
              ${input.weekCode},
              ${input.weekCode},
              ${input.planStatus}::"PaymentPlanStatus",
              ${input.createdById},
              NOW(),
              NOW()
            FROM ins_order, cust
            RETURNING id
          )
        `
      : Prisma.sql`ins_plan AS (SELECT NULL::text AS id)`;

  try {
    const rows = await db.$queryRaw<AtomicRow[]>(Prisma.sql`
      WITH cust AS (
        SELECT
          id,
          "customerCode" AS customer_code,
          "displayName" AS display_name,
          "customerType" AS customer_type,
          "nameAr" AS name_ar,
          "nameEn" AS name_en,
          "nameHe" AS name_he
        FROM "Customer"
        WHERE id = ${input.customerId}
          AND "deletedAt" IS NULL
          AND "isActive" = true
      ),
      bumped AS (
        UPDATE "order_week_counter"
        SET "next_number" = "next_number" + 1,
            "updated_at" = CURRENT_TIMESTAMP
        WHERE "week_code" = ${counterKey}
          AND ${input.autoAllocateNumber}
          AND EXISTS (SELECT 1 FROM cust)
        RETURNING "next_number"
      ),
      nums AS (
        SELECT
          CASE
            WHEN ${input.autoAllocateNumber} THEN
              ${prefix} || '-' || ${weekNum} || '-' || lpad(bumped."next_number"::text, 4, '0')
            ELSE ${requestedNumber}
          END AS order_number,
          CASE
            WHEN ${input.autoAllocateNumber} THEN lpad(bumped."next_number"::text, 4, '0')
            ELSE ${requestedOld}
          END AS old_order_number,
          CASE
            WHEN ${input.autoAllocateNumber} THEN bumped."next_number"
            ELSE ${input.requestedSequence}
          END AS sequence
        FROM cust
        LEFT JOIN bumped ON true
        WHERE
          (${input.autoAllocateNumber} = false)
          OR bumped."next_number" IS NOT NULL
      ),
      ins_order AS (
        INSERT INTO "Order" (
          id, "orderNumber", "oldOrderNumber", "customerId", "customerCodeSnapshot",
          "customerNameSnapshot", "customerTypeSnapshot", "weekCode", "sourceCountry",
          "countryCode", "orderDate", "orderExecutionDate", "intakeDateTime", status,
          "paymentMethod", "paymentPointId", "amountUsd", "commissionUsd", "totalUsd",
          "exchangeRate", "commissionPercent", "vatRate", "amountWithoutVat",
          "snapshotBaseDollarRate", "snapshotDollarFee", "snapshotFinalDollarRate",
          "totalIlsWithVat", "totalIlsWithoutVat", "vatAmount", "totalIls", "amountIls",
          "commissionIls", notes, "locationId", "createdById", "createdAt", "updatedAt",
          "isCompleted", "isActive"
        )
        SELECT
          ${orderId},
          nums.order_number,
          nums.old_order_number,
          cust.id,
          cust.customer_code,
          cust.display_name,
          COALESCE(NULLIF(${input.typeSnap}, ''), cust.customer_type, 'רגיל'),
          ${input.weekCode},
          ${input.sourceCountry}::"OrderSourceCountry",
          ${input.workCountry}::"WorkCountryCode",
          ${input.orderDate},
          ${input.orderExecutionDate},
          ${input.intakeDateTime},
          ${input.status},
          ${input.paymentMethod},
          ${input.paymentPointId},
          ${decimalSql(input.amountUsd)},
          ${decimalSql(input.commissionUsd)},
          ${decimalSql(input.totalUsd)},
          ${decimalSql(input.exchangeRate)},
          ${decimalSql(input.commissionPercent)},
          ${decimalSql(input.vatRate)},
          ${decimalSql(input.amountWithoutVat)},
          ${decimalSql(input.snapshotBaseDollarRate)},
          ${decimalSql(input.snapshotDollarFee)},
          ${decimalSql(input.snapshotFinalDollarRate)},
          ${decimalSql(input.totalIlsWithVat)},
          ${decimalSql(input.totalIlsWithoutVat)},
          ${decimalSql(input.vatAmount)},
          ${decimalSql(input.totalIlsWithVat)},
          ${decimalSql(input.amountIls)},
          ${decimalSql(input.commissionIls)},
          ${input.notes},
          ${input.locationId},
          ${input.createdById},
          NOW(),
          NOW(),
          false,
          true
        FROM cust, nums
        RETURNING id, "orderNumber", "oldOrderNumber"
      ),
      ${breakdownCte},
      ${planCte}
      SELECT
        ins_order.id AS order_id,
        ins_order."orderNumber" AS order_number,
        ins_order."oldOrderNumber" AS old_order_number,
        nums.sequence AS sequence,
        cust.id AS customer_id,
        cust.customer_code,
        cust.display_name,
        cust.customer_type,
        cust.name_ar,
        cust.name_en,
        cust.name_he
      FROM cust
      LEFT JOIN nums ON true
      LEFT JOIN ins_order ON true
    `);

    const row = rows[0];
    if (!row?.customer_id) return { ok: false, reason: "customer_missing" };
    if (input.autoAllocateNumber && !row.order_id) {
      await ensureWeekCounterRowReady(input.weekCode, input.workCountry);
      return { ok: false, reason: "counter_missing" };
    }
    if (!row.order_id || !row.order_number) return { ok: false, reason: "duplicate_number" };

    return {
      ok: true,
      orderId: row.order_id,
      orderNumber: row.order_number,
      oldOrderNumber: row.old_order_number ?? "",
      sequence: Number(row.sequence ?? 0),
      paymentPlanId: planId,
      customer: {
        id: row.customer_id,
        customerCode: row.customer_code,
        displayName: row.display_name ?? "",
        customerType: row.customer_type,
        nameAr: row.name_ar,
        nameEn: row.name_en,
        nameHe: row.name_he,
      },
    };
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, reason: "duplicate_number" };
    throw error;
  }
}
