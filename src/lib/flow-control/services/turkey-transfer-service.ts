/**
 * TurkeyTransferService — העברות לטורקיה.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

function numDec(v: Prisma.Decimal | null | undefined): number {
  const n = Number(v?.toString() ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export async function loadFlowWeekTurkeyTransfer(
  weekCode: string,
  workCountry: import("@/lib/work-country").WorkCountryCode,
): Promise<number> {
  const row = await prisma.cashWeekFlow.findUnique({
    where: { countryCode_weekCode: { countryCode: workCountry, weekCode: weekCode.trim() } },
    select: { turkeyTransferUsd: true },
  });
  return row?.turkeyTransferUsd != null ? numDec(row.turkeyTransferUsd) : 0;
}

export async function saveFlowWeekTurkeyTransfer(input: {
  weekCode: string;
  turkeyTransferUsd: Prisma.Decimal | null;
  updatedById: string;
  workCountry: import("@/lib/work-country").WorkCountryCode;
}): Promise<void> {
  const wk = input.weekCode.trim();
  await prisma.cashWeekFlow.upsert({
    where: { countryCode_weekCode: { countryCode: input.workCountry, weekCode: wk } },
    create: {
      countryCode: input.workCountry,
      weekCode: wk,
      turkeyTransferUsd: input.turkeyTransferUsd,
      updatedById: input.updatedById,
    },
    update: {
      turkeyTransferUsd: input.turkeyTransferUsd,
      updatedById: input.updatedById,
    },
  });
}
