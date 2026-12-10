import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { OS } from "@/lib/order-status-slugs";
import { buildCustomerStatement, type CustomerStatementOrderInput, type CustomerStatementPaymentInput } from "@/lib/customer-statement";
import { buildCustomerStatementPdfHtml } from "@/lib/customer-statement-pdf-html";

const CUSTOMER = "cust-a";
const OTHER = "cust-b";
const FROM = new Date(2026, 5, 1, 0, 0, 0, 0);
const TO = new Date(2026, 5, 30, 23, 59, 59, 999);

function order(partial: Partial<CustomerStatementOrderInput> & Pick<CustomerStatementOrderInput, "id">): CustomerStatementOrderInput {
  return {
    customerId: CUSTOMER,
    orderNumber: partial.id,
    orderDate: new Date(2026, 5, 10),
    status: OS.OPEN,
    totalUsd: "100",
    amountUsd: "100",
    commissionUsd: "0",
    ...partial,
  };
}

function payment(
  partial: Partial<CustomerStatementPaymentInput> & Pick<CustomerStatementPaymentInput, "id">,
): CustomerStatementPaymentInput {
  return {
    customerId: CUSTOMER,
    paymentCode: partial.id,
    paymentDate: new Date(2026, 5, 12),
    amountUsd: "40",
    amountIls: null,
    exchangeRate: null,
    status: "ACTIVE",
    businessType: "ORDER_PAYMENT",
    isPaid: true,
    ...partial,
  };
}

function statement(orders: CustomerStatementOrderInput[], payments: CustomerStatementPaymentInput[]) {
  return buildCustomerStatement({ customerId: CUSTOMER, from: FROM, to: TO, orders, payments });
}

const font = { family: "Noto Sans Hebrew", mimeType: "font/ttf", base64: "AA==" };

describe("customer statement PDF", () => {
  it("לקוח עם הזמנות ותשלומים — שני הסכומים בלבד", () => {
    const built = statement(
      [order({ id: "o1", orderNumber: "TR-1", totalUsd: "250" })],
      [payment({ id: "p1", paymentCode: "PAY-1", amountUsd: "100" })],
    );
    assert.equal(built.totalOrdersUsd, 250);
    assert.equal(built.totalPaymentsUsd, 100);
    const html = buildCustomerStatementPdfHtml({
      meta: {
        displayName: "עבדאללה",
        customerCode: "110",
        fromYmd: "2026-06-01",
        toYmd: "2026-06-30",
        generatedYmd: "2026-12-11",
      },
      statement: built,
      font,
    });
    assert.match(html, /dir="rtl"/);
    assert.match(html, /lang="he"/);
    assert.match(html, /WEGO DELIVER/);
    assert.match(html, /דוח הזמנות ותשלומים/);
    assert.match(html, /עבדאללה/);
    assert.match(html, /110/);
    assert.match(html, /11\/12\/2026/);
    assert.match(html, /01\/06\/2026/);
    assert.match(html, /TR-1/);
    assert.match(html, /PAY-1/);
    assert.match(html, /סה״כ הזמנות/);
    assert.match(html, /סה״כ תשלומים/);
    assert.doesNotMatch(html, /חוב|יתרה|FIFO|עמלה|איפוס|קופה|מנהל|התאמה|audit|שער|\bPS\b|\bIL\b/i);
  });

  it("הזמנות בלבד", () => {
    const built = statement([order({ id: "o1", totalUsd: "80" })], []);
    assert.equal(built.orders.length, 1);
    assert.equal(built.payments.length, 0);
    assert.equal(built.totalPaymentsUsd, 0);
  });

  it("תשלום חלקי נשאר תשלום, בלי יתרה", () => {
    const built = statement(
      [order({ id: "o1", totalUsd: "200" })],
      [payment({ id: "p1", amountUsd: "80" })],
    );
    assert.equal(built.totalOrdersUsd, 200);
    assert.equal(built.totalPaymentsUsd, 80);
  });

  it("תשלום מפוצל נספר פעם אחת לפי מספר התשלום", () => {
    const built = statement(
      [],
      [
        payment({ id: "a", paymentCode: null, paymentNumber: 7, amountUsd: "40" }),
        payment({ id: "b", paymentCode: null, paymentNumber: 7, amountUsd: "25" }),
      ],
    );
    assert.equal(built.payments.length, 1);
    assert.equal(built.payments[0]?.number, "7");
    assert.equal(built.totalPaymentsUsd, 65);
  });

  it("תשלום מבוטל, עמלה ואיפוס לא נכנסים", () => {
    const built = statement(
      [],
      [
        payment({ id: "ok", paymentCode: "PAY-OK", amountUsd: "15" }),
        payment({ id: "cancel", paymentCode: "PAY-X", amountUsd: "90", status: "CANCELLED" }),
        payment({ id: "fee", paymentCode: "FEE-1", amountUsd: "12", businessType: "ADJUSTMENT_FEE" }),
        payment({ id: "reset", paymentCode: "RST-1", amountUsd: "30", businessType: "BALANCE_RESET" }),
        payment({ id: "credit", paymentCode: null, amountUsd: "8", businessType: "CREDIT_APPLICATION" }),
        payment({ id: "unpaid", amountUsd: "50", isPaid: false }),
      ],
    );
    assert.deepEqual(built.payments.map((row) => row.number), ["PAY-OK"]);
    assert.equal(built.totalPaymentsUsd, 15);
  });

  it("טווח תאריכים וסכום רשמי אחרי שינוי הזמנה", () => {
    const built = statement(
      [
        order({ id: "in", orderNumber: "IN", orderDate: new Date(2026, 5, 4), totalUsd: "150", amountUsd: "100", commissionUsd: "20" }),
        order({ id: "out", orderNumber: "OUT", orderDate: new Date(2026, 4, 1), totalUsd: "999" }),
        order({ id: "cancelled", orderNumber: "CAN", status: OS.CANCELLED, totalUsd: "70" }),
        order({ id: "withdraw", orderNumber: "DW", status: OS.DEBT_WITHDRAWAL, totalUsd: "40", debtWithdrawalUsd: "40" }),
      ],
      [payment({ id: "late", paymentCode: "LATE", paymentDate: new Date(2026, 6, 2), amountUsd: "10" })],
    );
    assert.deepEqual(built.orders.map((row) => row.number), ["IN"]);
    assert.equal(built.orders[0]?.amountUsd, 150);
    assert.equal(built.payments.length, 0);
  });

  it("הרבה רשומות נשארות במסמך עם חלוקה לעמודים", () => {
    const orders = Array.from({ length: 40 }, (_, index) =>
      order({
        id: `o${index}`,
        orderNumber: `ORD-${index + 1}`,
        orderDate: new Date(2026, 5, 1 + (index % 28)),
        totalUsd: "10",
      }),
    );
    const built = statement(orders, []);
    assert.equal(built.orders.length, 40);
    assert.equal(built.totalOrdersUsd, 400);
    const html = buildCustomerStatementPdfHtml({
      meta: { displayName: "לקוח", customerCode: "1", fromYmd: "2026-06-01", toYmd: "2026-06-30" },
      statement: built,
      font,
    });
    assert.match(html, /size:\s*A4/);
    assert.match(html, /page-break-inside:\s*avoid/);
    assert.match(html, /display:\s*table-header-group/);
    assert.match(html, /ORD-1/);
    assert.match(html, /ORD-40/);
  });

  it("רק נתוני הלקוח שנבחר, כולל המרת שקל בלי להציג שער", () => {
    const built = statement(
      [order({ id: "mine", orderNumber: "MINE" }), order({ id: "theirs", customerId: OTHER, orderNumber: "THEIRS", totalUsd: "500" })],
      [
        payment({ id: "ils", paymentCode: "ILS-PAY", amountUsd: null, amountIls: "300", exchangeRate: "3" }),
        payment({ id: "other", customerId: OTHER, paymentCode: "OTHER-PAY", amountUsd: "77" }),
      ],
    );
    assert.deepEqual(built.orders.map((row) => row.number), ["MINE"]);
    assert.deepEqual(built.payments.map((row) => row.number), ["ILS-PAY"]);
    assert.equal(built.totalPaymentsUsd, 100);
    const html = buildCustomerStatementPdfHtml({
      meta: { displayName: "לקוח", customerCode: "1" },
      statement: built,
      font,
    });
    assert.doesNotMatch(html, /THEIRS|OTHER-PAY|3\.0000|שער/);
  });
});
