import { Prisma } from "@prisma/client";
import { computeFromUsdAmount } from "@/lib/financial-calc";
import type { SerializedFinancial } from "@/lib/financial-settings.shared";

export type NewOrderFinanceDefaults = {
  commissionPercent: Prisma.Decimal;
  commissionUsd: Prisma.Decimal;
  totalUsd: Prisma.Decimal;
  exchangeRate: Prisma.Decimal;
  snapshotBaseDollarRate: Prisma.Decimal;
  snapshotDollarFee: Prisma.Decimal;
  snapshotFinalDollarRate: Prisma.Decimal;
  amountIls: Prisma.Decimal;
  commissionIls: Prisma.Decimal;
  totalIls: Prisma.Decimal;
  totalIlsWithVat: Prisma.Decimal;
  totalIlsWithoutVat: Prisma.Decimal;
  vatAmount: Prisma.Decimal;
  amountWithoutVat: Prisma.Decimal;
};

/** ברירת מחדל להזמנה חדשה מייבוא — אותם רכיבי עמלה ושער כמו קליטה ידנית. */
export function newOrderFinanceDefaults(
  settings: SerializedFinancial,
  amountUsd: Prisma.Decimal,
): NewOrderFinanceDefaults | null {
  const base = new Prisma.Decimal(settings.baseDollarRate);
  const fee = new Prisma.Decimal(settings.dollarFee);
  const finalRate = new Prisma.Decimal(settings.finalDollarRate);
  if (base.lte(0) || finalRate.lte(0) || amountUsd.lte(0)) return null;

  const pctN = Number(settings.defaultCommissionPercent);
  const commissionPercent = new Prisma.Decimal(Number.isFinite(pctN) && pctN > 0 ? pctN.toString() : "0").toDecimalPlaces(4, 4);
  const commissionUsd = amountUsd.mul(commissionPercent).div(100).toDecimalPlaces(4, 4);
  const totalUsd = amountUsd.add(commissionUsd).toDecimalPlaces(4, 4);
  const totals = computeFromUsdAmount(totalUsd, {
    baseDollarRate: base,
    dollarFee: fee,
    finalDollarRate: finalRate,
  });

  return {
    commissionPercent,
    commissionUsd,
    totalUsd,
    exchangeRate: finalRate,
    snapshotBaseDollarRate: totals.snapshotBaseDollarRate,
    snapshotDollarFee: totals.snapshotDollarFee,
    snapshotFinalDollarRate: totals.snapshotFinalDollarRate,
    amountIls: amountUsd.mul(finalRate).toDecimalPlaces(2, 4),
    commissionIls: commissionUsd.mul(finalRate).toDecimalPlaces(2, 4),
    totalIls: totals.totalIlsWithVat,
    totalIlsWithVat: totals.totalIlsWithVat,
    totalIlsWithoutVat: totals.totalIlsWithoutVat,
    vatAmount: totals.vatAmount,
    amountWithoutVat: totals.totalIlsWithoutVat,
  };
}
