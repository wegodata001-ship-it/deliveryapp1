import "server-only";

import { prisma } from "@/lib/prisma";
import {
  formatNextPaymentCaptureCode,
  maxPaymentSequenceForWorkCountry,
} from "@/lib/country-document-numbering";
import {
  CHINA_CAPTURE_LEGACY_PREFIX,
  PAYMENT_CODE_PREFIX,
  parsePaymentNumberFromCode,
} from "@/lib/country-document-numbering.shared";
import {
  normalizeWorkCountryCode,
  paymentCodePrefix,
  workCountryFromOrderSourceCountry,
  type WorkCountryCode as WorkCountryCodeLib,
} from "@/lib/work-country";

export {
  CHINA_CAPTURE_LEGACY_PREFIX,
  PAYMENT_CODE_PREFIX,
  parsePaymentNumberFromCode,
} from "@/lib/country-document-numbering.shared";

/** מדינת עבודה לקליטת תשלום — לקוח / הזמנה / מדינה מפורשת */
export async function resolvePaymentWorkCountry(opts: {
  orderId?: string | null;
  customerId?: string | null;
  workCountry?: string | null;
}): Promise<WorkCountryCodeLib> {
  const explicit = normalizeWorkCountryCode(opts.workCountry);
  if (explicit) return explicit;
  throw new Error("יש לבחור מדינה תקינה לפני קליטת תשלום");
}

/**
 * הקצאת קוד קליטה הבא — מונה נפרד לכל מדינה (TR-P-… / CH-P-… / AE-P-…).
 * סריקה לפי countryCode + קידומת המדינה בלבד.
 */
export async function peekNextPaymentCapture(
  workCountry: WorkCountryCodeLib,
): Promise<{ code: string; paymentNumber: number }> {
  if (!workCountry) throw new Error("יש לבחור מדינה תקינה לפני קליטת תשלום");
  const maxN = await maxPaymentSequenceForWorkCountry(workCountry);
  const paymentNumber = maxN + 1;
  return { code: formatNextPaymentCaptureCode(workCountry, paymentNumber), paymentNumber };
}

export async function allocateNextPaymentCapture(
  workCountry: WorkCountryCodeLib,
): Promise<{ code: string; paymentNumber: number }> {
  if (!workCountry) throw new Error("יש לבחור מדינה תקינה לפני קליטת תשלום");
  const maxN = await maxPaymentSequenceForWorkCountry(workCountry);

  for (let bump = 0; bump < 400; bump++) {
    const n = maxN + 1 + bump;
    const code = formatNextPaymentCaptureCode(workCountry, n);
    const dup = await prisma.payment.findFirst({
      where: { paymentCode: code },
      select: { id: true },
    });
    if (!dup) return { code, paymentNumber: n };
  }

  const n = maxN + 401;
  const code = `${paymentCodePrefix(workCountry)}${Date.now().toString(36).toUpperCase()}`;
  return { code, paymentNumber: n };
}
