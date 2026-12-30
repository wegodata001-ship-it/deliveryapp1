import { VAT_RATE } from "./vat";
import { convertUsdToIlsWithAddedVat } from "./usd-balance-ils-vat";
import { normalizePaymentMethodId, PM } from "./payment-method-slugs";

export type PaymentLineCurrency = "ILS" | "USD";

export type PaymentLineVatMode = "EXEMPT" | "BEFORE_VAT" | "INCLUDING_VAT";

export type PaymentLineMethod = string;

export type PaymentLineCheck = {
  id: string;
  checkNumber: string;
  /** YYYY-MM-DD */
  dueDateYmd: string;
  amount: number | "";
};

export type PaymentLine = {
  id: string;
  vatMode: PaymentLineVatMode;
  /** סכום בדולר — ללא המרה לשקל */
  usdAmount: number | "";
  /** סכום בשקל — ללא המרה לדולר */
  ilsAmount: number | "";
  usdPaymentMethod: PaymentLineMethod;
  ilsPaymentMethod: PaymentLineMethod;
  usdNote?: string;
  ilsNote?: string;
  usdChecks?: PaymentLineCheck[];
  ilsChecks?: PaymentLineCheck[];
  /** @deprecated — תאימות לאחור; ממופה ל-usdAmount / ilsAmount */
  amount?: number | "";
  currency?: PaymentLineCurrency;
  paymentMethod?: PaymentLineMethod;
  note?: string;
  checks?: PaymentLineCheck[];
};

export type VatCalc = {
  baseAmount: number;
  vatAmount: number;
  finalAmount: number;
};

export type PaymentLineSectionCalc = VatCalc & {
  currency: PaymentLineCurrency;
  hasAmount: boolean;
};

export type PaymentLineCalc = {
  usd: PaymentLineSectionCalc;
  ils: PaymentLineSectionCalc;
  /** סכום סופי בדולר אחרי המרת רכיב שקלי לפי שער */
  finalUsd: number;
  /** סכום סופי בשקל (רק ממדד ILS) */
  finalIls: number;
  /** הסכום השקלי שמשמש להמרה לדולר: ברוטו בפטור, נטו כשהתשלום כולל מע״מ */
  ilsUsdBaseAmount: number;
  /** רכיב שקלי שהומר לדולר לצורך הקצאה/יתרה */
  convertedIlsUsd: number;
};

export type PaymentTotals = {
  totalUsd: number;
  totalIls: number;
  totalPaymentsCount: number;
};

export const DEFAULT_VAT_RATE = VAT_RATE;

function safeNum(n: unknown): number {
  const x = typeof n === "number" ? n : Number(n);
  return Number.isFinite(x) ? x : 0;
}

export function roundMoney2(n: number): number {
  const x = safeNum(n);
  return Math.round(x * 100) / 100;
}

function sanitizeLineAmount(raw: number | "" | undefined): number | "" {
  if (raw === "" || raw == null) return "";
  if (!Number.isFinite(raw) || raw < 0) return "";
  return raw;
}

/** ממפה שורות ישנות (מטבע יחיד) לשדות דו-מטבעיים */
export function normalizePaymentLine(line: PaymentLine): PaymentLine {
  let usdAmount = sanitizeLineAmount(line.usdAmount);
  let ilsAmount = sanitizeLineAmount(line.ilsAmount);

  const legacyAmt = sanitizeLineAmount(line.amount);
  const legacyCur = line.currency;
  if (legacyAmt !== "" && legacyCur === "USD" && usdAmount === "") usdAmount = legacyAmt;
  if (legacyAmt !== "" && legacyCur === "ILS" && ilsAmount === "") ilsAmount = legacyAmt;
  if (legacyAmt !== "" && !legacyCur && usdAmount === "" && ilsAmount === "") {
    usdAmount = legacyAmt;
  }

  const paymentMethod =
    line.paymentMethod ??
    line.usdPaymentMethod ??
    line.ilsPaymentMethod ??
    (legacyCur === "USD" || legacyCur === "ILS" ? line.paymentMethod : undefined) ??
    "CASH";
  const usdPaymentMethod = paymentMethod;
  const ilsPaymentMethod = paymentMethod;

  const note = (
    line.note ??
    line.usdNote ??
    line.ilsNote ??
    (legacyCur === "USD" || legacyCur === "ILS" ? line.note : undefined) ??
    ""
  ).trim();

  const usdChecks =
    line.usdChecks ?? (legacyCur === "USD" && line.paymentMethod === "CHECK" ? line.checks : undefined);
  const ilsChecks =
    line.ilsChecks ?? (legacyCur === "ILS" && line.paymentMethod === "CHECK" ? line.checks : undefined);

  return {
    ...line,
    usdAmount,
    ilsAmount,
    paymentMethod,
    usdPaymentMethod,
    ilsPaymentMethod,
    note,
    usdChecks,
    ilsChecks,
  };
}

export function paymentLineHasAmount(line: PaymentLine): boolean {
  const n = normalizePaymentLine(line);
  const u = typeof n.usdAmount === "number" && n.usdAmount > 0;
  const i = typeof n.ilsAmount === "number" && n.ilsAmount > 0;
  return u || i;
}

export function createDefaultPaymentLine(id: string): PaymentLine {
  return {
    id,
    vatMode: "INCLUDING_VAT",
    usdAmount: "",
    ilsAmount: "",
    paymentMethod: "CASH",
    usdPaymentMethod: "CASH",
    ilsPaymentMethod: "CASH",
    note: "",
  };
}

export type PaymentAmountSlot = {
  amount: number | "";
  currency: PaymentLineCurrency;
};

/** אשראי וצ׳ק בקליטת תשלום נקלטים בשקלים בלבד. */
export function paymentMethodRequiresIlsOnly(method: PaymentLineMethod | null | undefined): boolean {
  const id = normalizePaymentMethodId(String(method ?? "").trim()).toUpperCase();
  return id === PM.CREDIT || id === PM.CHECK;
}

function paymentLineUsdEntered(line: PaymentLine): boolean {
  return typeof line.usdAmount === "number" && line.usdAmount > 0;
}

/** מעביר סכום דולר וצ׳קים לצד השקלי. בלי שער, המספר נשאר כפי שהוקלד. */
export function coercePaymentLineToIlsOnly(line: PaymentLine, usdRate: number): PaymentLine {
  const p = normalizePaymentLine(line);
  if (!paymentMethodRequiresIlsOnly(linePaymentMethod(p))) return p;

  const usd = paymentLineUsdEntered(p) ? (p.usdAmount as number) : 0;
  const ils = typeof p.ilsAmount === "number" && p.ilsAmount > 0 ? p.ilsAmount : 0;
  const rate = Number.isFinite(usdRate) && usdRate > 0 ? usdRate : 0;
  const converted = usd > 0 ? (rate > 0 ? roundMoney2(usd * rate) : usd) : 0;
  const nextIls = roundMoney2(ils + converted);
  const usdChecks = (p.usdChecks ?? []).map((check) => {
    const amount = typeof check.amount === "number" && check.amount > 0 ? check.amount : check.amount;
    if (typeof amount !== "number" || !(amount > 0) || !(usd > 0)) return check;
    return { ...check, amount: rate > 0 ? roundMoney2(amount * rate) : amount };
  });
  const ilsChecks = p.ilsChecks ?? [];
  const nextChecks =
    usdChecks.length || ilsChecks.length ? [...ilsChecks, ...usdChecks] : p.ilsChecks;

  return {
    ...p,
    usdAmount: "",
    ilsAmount: nextIls > 0 ? nextIls : p.ilsAmount === "" ? "" : p.ilsAmount,
    usdChecks: undefined,
    ilsChecks: nextChecks,
  };
}

/** שורה 1 = דולר, שורה 2 = שקל. אשראי וצ׳ק תמיד בשקלים בלבד. */
export function derivePaymentAmountSlots(line: PaymentLine): [PaymentAmountSlot, PaymentAmountSlot] {
  const p = normalizePaymentLine(line);
  if (paymentMethodRequiresIlsOnly(linePaymentMethod(p))) {
    return [
      { amount: p.ilsAmount, currency: "ILS" },
      { amount: "", currency: "ILS" },
    ];
  }
  return [
    { amount: p.usdAmount, currency: "USD" },
    { amount: p.ilsAmount, currency: "ILS" },
  ];
}

export function paymentSlotsToAmounts(
  slot1: PaymentAmountSlot,
  slot2: PaymentAmountSlot,
): Pick<PaymentLine, "usdAmount" | "ilsAmount"> {
  let usdAmount: number | "" = "";
  let ilsAmount: number | "" = "";
  for (const slot of [slot1, slot2]) {
    if (slot.amount === "" || slot.amount == null) continue;
    if (slot.currency === "USD") usdAmount = slot.amount;
    else if (ilsAmount === "") ilsAmount = slot.amount;
    else ilsAmount = roundMoney2(Number(ilsAmount) + Number(slot.amount));
  }
  return { usdAmount, ilsAmount };
}

export function linePaymentMethod(line: PaymentLine): PaymentLineMethod {
  const p = normalizePaymentLine(line);
  return p.paymentMethod ?? p.usdPaymentMethod ?? "CASH";
}

/** גילום עמלה — רק העברה בנקאית. ברירת מע״מ של אשראי וצ׳ק נפרדת מכלל זה. */
export function paymentMethodUsesCommissionCloaking(method: PaymentLineMethod): boolean {
  return method === "BANK_TRANSFER";
}

export function paymentMethodAllowsVatMode(method: PaymentLineMethod): boolean {
  const id = normalizePaymentMethodId(String(method ?? "").trim()).toUpperCase();
  return id === PM.BANK_TRANSFER || id === PM.CREDIT || id === PM.CHECK || method === "BANK_TRANSFER" || method === "CREDIT" || method === "CHECK";
}

/** העברה בנקאית, אשראי וצ׳ק נפתחים כברירת מחדל על «כולל מע״מ». */
export function paymentMethodDefaultsToIncludingVat(method: PaymentLineMethod): boolean {
  return paymentMethodAllowsVatMode(method);
}

export function effectiveVatModeForPaymentMethod(method: PaymentLineMethod): PaymentLineVatMode {
  return paymentMethodDefaultsToIncludingVat(method) ? "INCLUDING_VAT" : "EXEMPT";
}

export function effectiveVatModeForLine(line: PaymentLine): PaymentLineVatMode {
  const p = normalizePaymentLine(line);
  const method = linePaymentMethod(p);
  if (!paymentMethodAllowsVatMode(method)) {
    return "EXEMPT";
  }
  if (p.vatMode === "BEFORE_VAT" || p.vatMode === "INCLUDING_VAT" || p.vatMode === "EXEMPT") {
    return p.vatMode;
  }
  return "INCLUDING_VAT";
}

export function vatModeForPaymentMethodChange(method: PaymentLineMethod): PaymentLineVatMode {
  return effectiveVatModeForPaymentMethod(method);
}

export function paymentLineAppliesVat(line: PaymentLine): boolean {
  return effectiveVatModeForLine(line) !== "EXEMPT";
}

export function calculateVat(amount: number | "", vatMode: PaymentLineVatMode, vatRate: number = DEFAULT_VAT_RATE): VatCalc {
  const a = typeof amount === "number" && Number.isFinite(amount) ? amount : 0;
  const r = Number.isFinite(vatRate) && vatRate >= 0 ? vatRate : DEFAULT_VAT_RATE;
  const f = 1 + r;

  if (a <= 0) return { baseAmount: 0, vatAmount: 0, finalAmount: 0 };

  if (vatMode === "EXEMPT") {
    return { baseAmount: roundMoney2(a), vatAmount: 0, finalAmount: roundMoney2(a) };
  }

  if (vatMode === "BEFORE_VAT") {
    const base = a;
    const vat = base * r;
    const fin = base * f;
    return { baseAmount: roundMoney2(base), vatAmount: roundMoney2(vat), finalAmount: roundMoney2(fin) };
  }

  const final = a;
  const base = final / f;
  const vat = final - base;
  return { baseAmount: roundMoney2(base), vatAmount: roundMoney2(vat), finalAmount: roundMoney2(final) };
}

function sectionCalc(
  amount: number | "",
  currency: PaymentLineCurrency,
  vatMode: PaymentLineVatMode,
  vatRate: number,
): PaymentLineSectionCalc {
  const vat = calculateVat(amount, vatMode, vatRate);
  return {
    ...vat,
    currency,
    hasAmount: vat.finalAmount > 0,
  };
}

/** סכום דולר גולמי (סכום 1) + שקל מומר (סכום 2 / שער) — לתצוגה, הקצאה ושמירה */
export function calculateLineTotalPaymentUsd(
  line: PaymentLine,
  usdRate: number,
  vatRate: number = DEFAULT_VAT_RATE,
): number {
  const n = normalizePaymentLine(line);
  const vatMode = effectiveVatModeForLine(n);
  const usdRaw = typeof n.usdAmount === "number" && n.usdAmount > 0 ? n.usdAmount : 0;
  const ils = sectionCalc(n.ilsAmount, "ILS", vatMode, vatRate);
  const rate = Number.isFinite(usdRate) && usdRate > 0 ? usdRate : 0;
  const ilsUsdBaseAmount = paymentLineAppliesVat(n) ? ils.baseAmount : ils.finalAmount;
  const convertedIlsUsd = rate > 0 && ils.hasAmount ? roundMoney2(ilsUsdBaseAmount / rate) : 0;
  return roundMoney2(usdRaw + convertedIlsUsd);
}

/** חישוב שורת תשלום — כל חישובי החוב/הקצאה נעשים בדולר; שקלים מומרים לפי שער */
export function calculatePaymentLine(line: PaymentLine, usdRate: number, vatRate: number = DEFAULT_VAT_RATE): PaymentLineCalc {
  const n = normalizePaymentLine(line);
  const vatMode = effectiveVatModeForLine(n);
  const usd = sectionCalc(n.usdAmount, "USD", "EXEMPT", vatRate);
  const ils = sectionCalc(n.ilsAmount, "ILS", vatMode, vatRate);
  const rate = Number.isFinite(usdRate) && usdRate > 0 ? usdRate : 0;
  const ilsUsdBaseAmount = paymentLineAppliesVat(n) ? ils.baseAmount : ils.finalAmount;
  const convertedIlsUsd = rate > 0 && ils.hasAmount ? roundMoney2(ilsUsdBaseAmount / rate) : 0;
  const totalPaymentUsd = calculateLineTotalPaymentUsd(line, usdRate, vatRate);
  return {
    usd,
    ils,
    finalUsd: totalPaymentUsd,
    finalIls: ils.hasAmount ? ils.finalAmount : 0,
    ilsUsdBaseAmount: ils.hasAmount ? ilsUsdBaseAmount : 0,
    convertedIlsUsd,
  };
}

/** סיכום כל שורות התשלום — totalUsd = Σ(דולר גולמי + שקל/שער) */
export function calculateTotals(lines: PaymentLine[], usdRate: number, vatRate: number = DEFAULT_VAT_RATE): PaymentTotals {
  let totalUsd = 0;
  let totalIls = 0;

  for (const l of lines) {
    if (!paymentLineHasAmount(l)) continue;
    const calc = calculatePaymentLine(l, usdRate, vatRate);
    totalUsd += calc.finalUsd;
    totalIls += calc.finalIls;
  }

  return {
    totalUsd: roundMoney2(totalUsd),
    totalIls: roundMoney2(totalIls),
    /** מספר שורות תשלום פעילות בטופס (לא תשלומים שמורים ב-DB) */
    totalPaymentsCount: lines.length,
  };
}

export type PaymentIntakeIlsBreakdown = {
  totalIlsWithoutVat: number;
  vatAmount: number;
  totalIlsWithVat: number;
};

/** סכום שקלי לתצוגה ולשמירה: שקל שהוזן + דולר×שער, ומע״מ מתווסף רק כשהשורה אינה פטורה. */
export function paymentIntakeIlsBreakdown(
  lines: PaymentLine[],
  usdRate: number,
  vatRate: number = DEFAULT_VAT_RATE,
): PaymentIntakeIlsBreakdown {
  let withoutVat = 0;
  let withVat = 0;
  const rate = Number.isFinite(usdRate) && usdRate > 0 ? usdRate : 0;
  for (const line of lines) {
    if (!paymentLineHasAmount(line)) continue;
    const calc = calculatePaymentLine(line, rate, vatRate);
    const n = normalizePaymentLine(line);
    const usd = typeof n.usdAmount === "number" && n.usdAmount > 0 ? n.usdAmount : 0;
    if (calc.ils.hasAmount) {
      withoutVat += paymentLineAppliesVat(n) ? calc.ils.baseAmount : calc.ils.finalAmount;
      withVat += calc.ils.finalAmount;
    }
    if (usd > 0 && rate > 0) {
      const converted = convertUsdToIlsWithAddedVat(usd, rate, paymentLineAppliesVat(n));
      withoutVat += converted.ilsNet;
      withVat += converted.ilsGrossWithVat;
    }
  }
  const totalIlsWithoutVat = roundMoney2(withoutVat);
  const totalIlsWithVat = roundMoney2(withVat);
  return {
    totalIlsWithoutVat,
    vatAmount: roundMoney2(totalIlsWithVat - totalIlsWithoutVat),
    totalIlsWithVat,
  };
}

export function paymentIntakeIlsTotal(lines: PaymentLine[], usdRate: number, vatRate: number = DEFAULT_VAT_RATE): number {
  return paymentIntakeIlsBreakdown(lines, usdRate, vatRate).totalIlsWithVat;
}

/** סכום בסיס לפני מע״מ בדולרים — רק ממדד דולר */
export function calculateTotalBaseUsd(
  lines: PaymentLine[],
  _usdRate: number,
  vatRate: number = DEFAULT_VAT_RATE,
): number {
  let total = 0;
  for (const l of lines) {
    const c = calculatePaymentLine(l, _usdRate, vatRate);
    if (c.usd.hasAmount) total += c.usd.baseAmount;
  }
  return roundMoney2(total);
}

/** סכום בסיס לפני מע״מ בשקלים — רק ממדד שקל */
export function calculateTotalBaseIls(
  lines: PaymentLine[],
  _usdRate: number,
  vatRate: number = DEFAULT_VAT_RATE,
): number {
  let total = 0;
  for (const l of lines) {
    const c = calculatePaymentLine(l, _usdRate, vatRate);
    if (c.ils.hasAmount) total += c.ils.baseAmount;
  }
  return roundMoney2(total);
}
