import { paymentMethodBucketKey } from "@/lib/payment-breakdown-shared";
import { calculatePaymentIntentDeduction } from "@/lib/payment-intent-vat";
import type { PaymentBalanceCurrency } from "@/lib/payment-method-captured-balances";
import { intentsFromDraftPaymentLines } from "@/lib/payment-method-payment-intent";
import { effectivePaymentIntentVatMode } from "@/lib/payment-intent-vat";
import {
  calculateLineTotalPaymentUsd,
  paymentMethodRequiresIlsOnly,
  roundMoney2,
  type PaymentLine,
  type PaymentLineCheck,
  type PaymentLineVatMode,
} from "@/lib/payment-updated";

export const AUTO_ADJUST_METHOD_KEYS = ["CASH", "BANK_TRANSFER", "CREDIT", "CHECK", "OTHER"] as const;
export type AutoAdjustMethodKey = (typeof AUTO_ADJUST_METHOD_KEYS)[number];

export type AutoAdjustDraftSeed = {
  usdAmount?: number | "" | null;
  ilsAmount?: number | "" | null;
  usdPaymentMethod?: string | null;
  ilsPaymentMethod?: string | null;
  paymentMethod?: string | null;
  vatMode?: PaymentLineVatMode | null;
  usdNote?: string | null;
  ilsNote?: string | null;
  note?: string | null;
  usdChecks?: PaymentLineCheck[] | null;
  ilsChecks?: PaymentLineCheck[] | null;
  checks?: PaymentLineCheck[] | null;
};

export type AutoAdjustMethodDraft = {
  usd: string;
  ils: string;
  vatMode?: PaymentLineVatMode;
};

export type AutoAdjustDetailRow = {
  id: string;
  method: AutoAdjustMethodKey;
  usd: number;
  ils: number;
  vatMode: PaymentLineVatMode;
  usdNote: string;
  ilsNote: string;
  checks: PaymentLineCheck[];
};

export type AutoAdjustMethodTableRow = {
  method: AutoAdjustMethodKey;
  usd: number;
  ils: number;
  vatIls: number;
  vatLabel: string;
  netUsd: number | null;
  details: AutoAdjustDetailRow[];
};

function amountOf(raw: number | string | "" | null | undefined): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(n) && n > 0 ? roundMoney2(n) : 0;
}

function methodOf(line: AutoAdjustDraftSeed, currency: PaymentBalanceCurrency): AutoAdjustMethodKey | null {
  const raw =
    currency === "USD"
      ? line.usdPaymentMethod ?? line.paymentMethod
      : line.ilsPaymentMethod ?? line.paymentMethod;
  const key = paymentMethodBucketKey(String(raw ?? "").trim());
  return (AUTO_ADJUST_METHOD_KEYS as readonly string[]).includes(key) ? (key as AutoAdjustMethodKey) : null;
}

export function emptyAutoAdjustDrafts(): Record<AutoAdjustMethodKey, AutoAdjustMethodDraft> {
  return {
    CASH: { usd: "", ils: "", vatMode: "EXEMPT" },
    BANK_TRANSFER: { usd: "", ils: "", vatMode: "INCLUDING_VAT" },
    CREDIT: { usd: "", ils: "", vatMode: "INCLUDING_VAT" },
    CHECK: { usd: "", ils: "", vatMode: "INCLUDING_VAT" },
    OTHER: { usd: "", ils: "", vatMode: "EXEMPT" },
  };
}

/** טוען את כל רכיבי הטיוטה. רכיב דולרי נשמר גם כשיש שקלים באותו אמצעי. */
export function seedAutoAdjustDraftsFromPaymentLines(
  lines: AutoAdjustDraftSeed[] | undefined,
  usdRate: number | null,
): Record<AutoAdjustMethodKey, AutoAdjustMethodDraft> {
  const drafts = emptyAutoAdjustDrafts();
  if (!lines?.length) return drafts;
  const intents = intentsFromDraftPaymentLines(lines);
  for (const intent of intents) {
    const key = intent.method as AutoAdjustMethodKey;
    if (!(key in drafts)) continue;
    if (paymentMethodRequiresIlsOnly(key)) {
      const ilsAmount =
        intent.currency === "ILS"
          ? intent.amountNative
          : usdRate && usdRate > 0
            ? roundMoney2(intent.amountNative * usdRate)
            : intent.amountNative;
      const prevIls = amountOf(drafts[key].ils);
      drafts[key] = {
        usd: "",
        ils: String(roundMoney2(prevIls + ilsAmount)),
        vatMode: intent.vatMode ?? drafts[key].vatMode,
      };
      continue;
    }
    if (intent.currency === "ILS") {
      const prevIls = amountOf(drafts[key].ils);
      drafts[key] = {
        ...drafts[key],
        ils: String(roundMoney2(prevIls + intent.amountNative)),
        vatMode: intent.vatMode ?? drafts[key].vatMode,
      };
    } else {
      const prevUsd = amountOf(drafts[key].usd);
      drafts[key] = {
        ...drafts[key],
        usd: String(roundMoney2(prevUsd + intent.amountNative)),
        vatMode: intent.vatMode ?? drafts[key].vatMode,
      };
    }
  }
  return drafts;
}

export function autoAdjustDraftsToIntents(
  drafts: Record<AutoAdjustMethodKey, AutoAdjustMethodDraft>,
  lines?: AutoAdjustDraftSeed[],
): Array<{
  method: AutoAdjustMethodKey;
  currency: PaymentBalanceCurrency;
  amountNative: number;
  vatMode: PaymentLineVatMode;
}> {
  const vatByMethod = new Map<AutoAdjustMethodKey, PaymentLineVatMode>();
  for (const line of lines ?? []) {
    const usdMethod = methodOf(line, "USD");
    const ilsMethod = methodOf(line, "ILS");
    for (const method of [usdMethod, ilsMethod]) {
      if (!method || vatByMethod.has(method)) continue;
      vatByMethod.set(method, effectivePaymentIntentVatMode(method, line.vatMode));
    }
  }
  return AUTO_ADJUST_METHOD_KEYS.flatMap((method) => {
    const draft = drafts[method];
    const vatMode = vatByMethod.get(method) ?? effectivePaymentIntentVatMode(method, draft.vatMode);
    const rows = paymentMethodRequiresIlsOnly(method)
      ? [{ method, currency: "ILS" as const, amountNative: amountOf(draft.ils), vatMode }]
      : [
          { method, currency: "USD" as const, amountNative: amountOf(draft.usd), vatMode },
          { method, currency: "ILS" as const, amountNative: amountOf(draft.ils), vatMode },
        ];
    return rows.filter((row) => row.amountNative > 0);
  });
}

function vatLabelFor(method: AutoAdjustMethodKey, vatIls: number, vatModes: PaymentLineVatMode[]): string {
  if (method === "CASH" || method === "OTHER") return 'פטור ממע"מ';
  if (vatModes.includes("EXEMPT") && !vatModes.includes("INCLUDING_VAT") && !vatModes.includes("BEFORE_VAT")) {
    return 'פטור ממע"מ';
  }
  if (vatModes.includes("BEFORE_VAT") && !vatModes.includes("INCLUDING_VAT")) return 'לפני מע"מ';
  return vatIls > 0.005 ? 'כולל מע"מ' : 'דולר ללא נטרול מע"מ';
}

export function buildAutoAdjustMethodTable(
  drafts: Record<AutoAdjustMethodKey, AutoAdjustMethodDraft>,
  lines: AutoAdjustDraftSeed[] | undefined,
  usdRate: number | null,
): AutoAdjustMethodTableRow[] {
  const detailsByMethod = new Map<AutoAdjustMethodKey, AutoAdjustDetailRow[]>();
  for (const [index, line] of (lines ?? []).entries()) {
    const usd = amountOf(line.usdAmount);
    const ils = amountOf(line.ilsAmount);
    const usdMethod = usd > 0 ? methodOf(line, "USD") : null;
    const ilsMethod = ils > 0 ? methodOf(line, "ILS") : null;
    const methods = new Set<AutoAdjustMethodKey>([usdMethod, ilsMethod].filter(Boolean) as AutoAdjustMethodKey[]);
    for (const method of methods) {
      const row: AutoAdjustDetailRow = {
        id: `line-${index}-${method}`,
        method,
        usd: usdMethod === method ? usd : 0,
        ils: ilsMethod === method ? ils : 0,
        vatMode: effectivePaymentIntentVatMode(method, line.vatMode),
        usdNote: String(line.usdNote ?? line.note ?? "").trim(),
        ilsNote: String(line.ilsNote ?? line.note ?? "").trim(),
        checks: [...(line.ilsChecks ?? []), ...(line.usdChecks ?? []), ...(line.checks ?? [])],
      };
      const list = detailsByMethod.get(method) ?? [];
      list.push(row);
      detailsByMethod.set(method, list);
    }
  }

  return AUTO_ADJUST_METHOD_KEYS.flatMap((method) => {
    const usd = amountOf(drafts[method].usd);
    const ils = amountOf(drafts[method].ils);
    if (!(usd > 0) && !(ils > 0)) return [];
    const details = detailsByMethod.get(method) ?? [];
    const vatModes = details.map((item) => item.vatMode);
    const vatMode = vatModes.length > 0 && vatModes.every((mode) => mode === vatModes[0]) ? vatModes[0] : undefined;
    const usdDeduction =
      usd > 0
        ? calculatePaymentIntentDeduction({ amountNative: usd, currency: "USD", exchangeRate: usdRate, method, vatMode })
        : null;
    const ilsDeduction =
      ils > 0
        ? calculatePaymentIntentDeduction({ amountNative: ils, currency: "ILS", exchangeRate: usdRate, method, vatMode })
        : null;
    const usdNet = usdDeduction?.amountUsd ?? (usd > 0 ? usd : 0);
    const ilsNet = ilsDeduction?.amountUsd;
    const netUsd =
      usd > 0 && ils > 0
        ? ilsNet == null
          ? null
          : roundMoney2(usdNet + ilsNet)
        : usd > 0
          ? usdNet
          : ilsNet ?? null;
    const vatIls = ilsDeduction?.vatIls ?? 0;
    return [
      {
        method,
        usd,
        ils,
        vatIls,
        vatLabel: vatLabelFor(
          method,
          vatIls,
          details.map((item) => item.vatMode),
        ),
        netUsd,
        details,
      },
    ];
  });
}

export function summarizeAutoAdjustCapture(
  lines: AutoAdjustDraftSeed[] | undefined,
  usdRate: number | null,
): {
  receivedUsd: number;
  receivedIls: number;
  debtCloseUsd: number;
  estimatedIlsEquivalent: number | null;
} {
  let receivedUsd = 0;
  let receivedIls = 0;
  const paymentLines: PaymentLine[] = [];
  for (const [index, line] of (lines ?? []).entries()) {
    receivedUsd = roundMoney2(receivedUsd + amountOf(line.usdAmount));
    receivedIls = roundMoney2(receivedIls + amountOf(line.ilsAmount));
    paymentLines.push({
      id: `seed-${index}`,
      vatMode: effectivePaymentIntentVatMode(
        String(line.paymentMethod ?? line.usdPaymentMethod ?? line.ilsPaymentMethod ?? "CASH"),
        line.vatMode,
      ),
      usdAmount: amountOf(line.usdAmount) || "",
      ilsAmount: amountOf(line.ilsAmount) || "",
      paymentMethod: String(line.paymentMethod ?? line.usdPaymentMethod ?? line.ilsPaymentMethod ?? "CASH"),
      usdPaymentMethod: String(line.usdPaymentMethod ?? line.paymentMethod ?? "CASH"),
      ilsPaymentMethod: String(line.ilsPaymentMethod ?? line.paymentMethod ?? "CASH"),
    });
  }
  const rate = usdRate && usdRate > 0 ? usdRate : 0;
  const debtCloseUsd = rate > 0 || receivedIls === 0 ? calculateTotalsFromLines(paymentLines, rate) : 0;
  return {
    receivedUsd,
    receivedIls,
    debtCloseUsd,
    estimatedIlsEquivalent: rate > 0 ? roundMoney2(debtCloseUsd * rate) : null,
  };
}

function calculateTotalsFromLines(lines: PaymentLine[], usdRate: number): number {
  let total = 0;
  for (const line of lines) {
    total += calculateLineTotalPaymentUsd(line, usdRate);
  }
  return roundMoney2(total);
}

export function autoAdjustDraftsMatchPaymentLines(
  drafts: Record<AutoAdjustMethodKey, AutoAdjustMethodDraft>,
  lines: AutoAdjustDraftSeed[] | undefined,
  usdRate: number | null,
): boolean {
  const seeded = seedAutoAdjustDraftsFromPaymentLines(lines, usdRate);
  return AUTO_ADJUST_METHOD_KEYS.every(
    (method) => amountOf(drafts[method].usd) === amountOf(seeded[method].usd) && amountOf(drafts[method].ils) === amountOf(seeded[method].ils),
  );
}
