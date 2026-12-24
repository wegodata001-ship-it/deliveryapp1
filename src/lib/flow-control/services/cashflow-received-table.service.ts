/**
 * בניית שורות לטבלת קליטות — מקור: Payment בלבד (ללא מע״מ ב-₪).
 * סה״כ התקבל = סכום קליטות התשלום שנשמרו בפועל באותו יום/שבוע.
 */

import { Prisma } from "@prisma/client";
import {
  dayNameHe,
  emptyDailyIntake,
  formatDailyDateDisplay,
  paymentDayKeyJerusalem,
  sumIlsChannelIntake,
  sumUsdChannelIntake,
  type CashDailyIntakeTotals,
  type CashDailyMethodId,
  type DailyPaymentSplitInput,
} from "@/lib/cash-control-daily";
import { allCashControlChannels } from "@/lib/cash-control-channel";
import { aggregateFlowIntakesByDay } from "@/lib/flow-control/flow-calculation-service";
import { workEnvironmentLabelHe, type WorkCountryCode } from "@/lib/work-country";
import { listWeekDayYmds } from "@/lib/weeks/ah-week";
import type { FlowPaymentDailyRow } from "@/app/admin/cash-flow/flow-types";

function money(n: number): string {
  return new Prisma.Decimal(n).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2);
}

function intakeToDto(intake: CashDailyIntakeTotals): Record<CashDailyMethodId, string> {
  return Object.fromEntries(
    allCashControlChannels().map((id) => [id, money(intake[id] ?? 0)]),
  ) as Record<CashDailyMethodId, string>;
}

function sumIntake(a: CashDailyIntakeTotals, b: CashDailyIntakeTotals): CashDailyIntakeTotals {
  const out = emptyDailyIntake();
  for (const k of Object.keys(out) as CashDailyMethodId[]) {
    out[k] = Math.round((a[k] + b[k]) * 100) / 100;
  }
  return out;
}

type FlowPaymentRow = DailyPaymentSplitInput & {
  paymentDate: Date | string | null;
  createdAt: Date | string;
  intakeDate?: Date | string | null;
};

export function buildFlowPaymentDailyRows(
  weekCode: string,
  payments: FlowPaymentRow[],
  workCountry: WorkCountryCode,
): FlowPaymentDailyRow[] {
  const countryLabel = workEnvironmentLabelHe(workCountry);
  const intakeByDay = aggregateFlowIntakesByDay(payments, paymentDayKeyJerusalem);
  let weekIntake = emptyDailyIntake();
  const rows: FlowPaymentDailyRow[] = [];

  for (const dateYmd of listWeekDayYmds(weekCode)) {
    const intake = intakeByDay.get(dateYmd) ?? emptyDailyIntake();
    weekIntake = sumIntake(weekIntake, intake);
    const hasData = Object.values(intake).some((v) => v > 0.009);
    if (!hasData) continue;

    const totalIls = sumIlsChannelIntake(intake);
    const totalUsd = sumUsdChannelIntake(intake);
    rows.push({
      dateYmd,
      dayName: dayNameHe(dateYmd),
      dateDisplay: formatDailyDateDisplay(dateYmd),
      weekCode,
      countryLabel,
      intake: intakeToDto(intake),
      totalReceived: money(totalIls),
      totalReceivedIls: money(totalIls),
      totalReceivedUsd: money(totalUsd),
    });
  }

  if (rows.length === 0) return rows;

  const weekTotalIls = sumIlsChannelIntake(weekIntake);
  const weekTotalUsd = sumUsdChannelIntake(weekIntake);

  rows.push({
    dateYmd: "",
    dayName: "",
    dateDisplay: 'סה"כ שבוע',
    weekCode,
    countryLabel,
    intake: intakeToDto(weekIntake),
    totalReceived: money(weekTotalIls),
    totalReceivedIls: money(weekTotalIls),
    totalReceivedUsd: money(weekTotalUsd),
    isTotal: true,
  });

  return rows;
}
