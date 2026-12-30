import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Prisma } from "@prisma/client";
import { computeFromUsdAmount } from "@/lib/financial-calc";
import { previewOrderIlsSummary } from "@/lib/order-capture-preview";
import { computeOrderCaptureMoneyBreakdown } from "@/lib/order-usd-payment-model";
import {
  calculatePaymentLine,
  createDefaultPaymentLine,
  effectiveVatModeForLine,
  paymentIntakeIlsBreakdown,
  paymentIntakeIlsTotal,
  vatModeForPaymentMethodChange,
  type PaymentLine,
} from "@/lib/payment-updated";
import { calculatePaymentIntentDeduction } from "@/lib/payment-intent-vat";

function line(partial: Partial<PaymentLine>): PaymentLine {
  return { ...createDefaultPaymentLine(partial.id ?? "p"), ...partial };
}

describe("payment intake VAT total", () => {
  it("adds VAT on top of order amount plus commission", () => {
    const preview = previewOrderIlsSummary(1000, 10, 3.5, 18);
    assert.ok(preview);
    assert.equal(preview.amountNisFromRate, 3500);
    assert.equal(preview.totalIlsWithoutVat, 3535);
    assert.equal(preview.vatAmount, 636.3);
    assert.equal(preview.totalIlsWithVat, 4171.3);

    const breakdown = computeOrderCaptureMoneyBreakdown({
      dealUsd: 1000,
      commissionUsd: 10,
      commissionPct: 1,
      rate: 3.5,
    });
    assert.ok(breakdown);
    assert.equal(breakdown.dealIls, 3500);
    assert.equal(breakdown.commissionIls, 35);
    assert.equal(breakdown.afterCommissionIls, 3535);
    assert.equal(breakdown.beforeVatIls, 3535);
    assert.equal(breakdown.vatIls, 636.3);
    assert.equal(breakdown.totalWithVatIls, 4171.3);

    const saved = computeFromUsdAmount(new Prisma.Decimal("1010"), {
      baseDollarRate: new Prisma.Decimal("3.4"),
      dollarFee: new Prisma.Decimal("0.1"),
      finalDollarRate: new Prisma.Decimal("3.5"),
      vatRate: new Prisma.Decimal("18"),
    });
    assert.equal(saved.totalIlsWithoutVat.toFixed(2), "3535.00");
    assert.equal(saved.vatAmount.toFixed(2), "636.30");
    assert.equal(saved.totalIlsWithVat.toFixed(2), "4171.30");

    const bankUsd = line({
      paymentMethod: "BANK_TRANSFER",
      usdPaymentMethod: "BANK_TRANSFER",
      ilsPaymentMethod: "BANK_TRANSFER",
      vatMode: "INCLUDING_VAT",
      usdAmount: 1010,
    });
    const display = paymentIntakeIlsBreakdown([bankUsd], 3.5);
    assert.equal(display.totalIlsWithoutVat, 3535);
    assert.equal(display.vatAmount, 636.3);
    assert.equal(display.totalIlsWithVat, 4171.3);
    assert.equal(display.totalIlsWithVat, Number(saved.totalIlsWithVat));
  });

  it("keeps VAT at zero when the payment is exempt", () => {
    const exempt = line({
      paymentMethod: "CREDIT",
      usdPaymentMethod: "CREDIT",
      ilsPaymentMethod: "CREDIT",
      vatMode: "EXEMPT",
      ilsAmount: 3535,
    });
    const calc = calculatePaymentLine(exempt, 3.5);
    assert.equal(effectiveVatModeForLine(exempt), "EXEMPT");
    assert.equal(calc.ils.vatAmount, 0);
    assert.equal(calc.ils.finalAmount, 3535);
    assert.equal(calc.finalUsd, 1010);
    assert.equal(paymentIntakeIlsTotal([exempt], 3.5), 3535);
  });

  it("defaults bank, credit, and check to including VAT", () => {
    for (const method of ["BANK_TRANSFER", "CREDIT", "CHECK"] as const) {
      assert.equal(vatModeForPaymentMethodChange(method), "INCLUDING_VAT");
    }
    assert.equal(vatModeForPaymentMethodChange("CASH"), "EXEMPT");
  });

  it("adds VAT for bank, credit and checks, and switches back to exempt", () => {
    for (const method of ["BANK_TRANSFER", "CREDIT", "CHECK"] as const) {
      const including = line({
        paymentMethod: method,
        usdPaymentMethod: method,
        ilsPaymentMethod: method,
        vatMode: "BEFORE_VAT",
        usdAmount: 1010,
      });
      assert.equal(paymentIntakeIlsTotal([including], 3.5), 4171.3);

      const exempt = { ...including, vatMode: "EXEMPT" as const };
      assert.equal(paymentIntakeIlsTotal([exempt], 3.5), 3535);
    }
  });

  it("keeps BEFORE_VAT ILS conversion on the entered before-VAT amount", () => {
    const before = calculatePaymentIntentDeduction({
      amountNative: 3535,
      currency: "ILS",
      exchangeRate: 3.5,
      method: "CREDIT",
      vatMode: "BEFORE_VAT",
    });
    assert.equal(before.vatIls, 0);
    assert.equal(before.netNative, 3535);
    assert.equal(before.amountUsd, 1010);

    const including = calculatePaymentIntentDeduction({
      amountNative: 4171.3,
      currency: "ILS",
      exchangeRate: 3.5,
      method: "BANK_TRANSFER",
      vatMode: "INCLUDING_VAT",
    });
    assert.equal(including.netNative, 3535);
    assert.equal(including.amountUsd, 1010);
  });
});
