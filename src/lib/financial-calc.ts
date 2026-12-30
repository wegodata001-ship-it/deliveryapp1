import { Prisma } from "@prisma/client";
import { VAT_RATE_PERCENT } from "@/lib/vat";
import { prismaVatGrossFactor } from "@/lib/vat-prisma";

const VAT_FACTOR_DEFAULT = prismaVatGrossFactor();

export type FinancialSnapshotInput = {
  baseDollarRate: Prisma.Decimal;
  dollarFee: Prisma.Decimal;
  finalDollarRate: Prisma.Decimal;
  vatRate?: Prisma.Decimal;
};

export type IlsVatBreakdown = {
  snapshotBaseDollarRate: Prisma.Decimal;
  snapshotDollarFee: Prisma.Decimal;
  snapshotFinalDollarRate: Prisma.Decimal;
  totalIlsWithVat: Prisma.Decimal;
  totalIlsWithoutVat: Prisma.Decimal;
  vatAmount: Prisma.Decimal;
};

const RM = 4 as const; // Decimal.ROUND_HALF_UP

function roundMoney4(d: Prisma.Decimal): Prisma.Decimal {
  return d.toDecimalPlaces(4, RM);
}

function roundMoney2(d: Prisma.Decimal): Prisma.Decimal {
  return d.toDecimalPlaces(2, RM);
}

/** סכום בשקל כולל מע״מ → פירוט לפני מע״מ ומע״מ (מע״מ כלול במחיר) */
export function breakdownIlsIncludingVat(
  totalIlsWithVat: Prisma.Decimal,
  vatFactor: Prisma.Decimal = VAT_FACTOR_DEFAULT,
): Pick<IlsVatBreakdown, "totalIlsWithVat" | "totalIlsWithoutVat" | "vatAmount"> {
  const withVat = roundMoney4(totalIlsWithVat);
  const withoutVat = roundMoney2(withVat.div(vatFactor));
  const vatAmount = roundMoney2(withVat.sub(withoutVat));
  return {
    totalIlsWithVat: roundMoney2(withVat),
    totalIlsWithoutVat: withoutVat,
    vatAmount,
  };
}

/** usdAmount × שער = לפני מע״מ; מע״מ מתווסף מעל. פטור: מע״מ 0. */
export function computeFromUsdAmount(
  usdAmount: Prisma.Decimal,
  snap: FinancialSnapshotInput,
  options?: { includeVat?: boolean },
): IlsVatBreakdown {
  const vatPercent = snap.vatRate ?? new Prisma.Decimal(String(VAT_RATE_PERCENT));
  const includeVat = options?.includeVat !== false;
  const totalIlsWithoutVat = roundMoney2(usdAmount.mul(snap.finalDollarRate));
  const vatAmount = includeVat
    ? roundMoney2(totalIlsWithoutVat.mul(vatPercent).div(new Prisma.Decimal(100)))
    : new Prisma.Decimal(0);
  const totalIlsWithVat = roundMoney2(totalIlsWithoutVat.add(vatAmount));

  return {
    snapshotBaseDollarRate: snap.baseDollarRate.toDecimalPlaces(4, RM),
    snapshotDollarFee: snap.dollarFee.toDecimalPlaces(4, RM),
    snapshotFinalDollarRate: snap.finalDollarRate.toDecimalPlaces(4, RM),
    totalIlsWithVat,
    totalIlsWithoutVat,
    vatAmount,
  };
}

export function finalRateFromBaseAndFee(base: Prisma.Decimal, fee: Prisma.Decimal): Prisma.Decimal {
  return base.add(fee).toDecimalPlaces(4, RM);
}
