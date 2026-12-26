const NEXT_SERVER_RENDER_ERROR = "An error occurred in the Server Components render";

export const PAYMENT_SAVE_FAILED_HE =
  "שמירת התשלום נכשלה. הנתונים שהוזנו נשמרו בטופס ואפשר לנסות שוב.";

export function paymentIntakeUserErrorMessage(error: unknown, fallback = PAYMENT_SAVE_FAILED_HE): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";
  const message = raw.trim();
  if (!message) return fallback;
  if (
    message.includes(NEXT_SERVER_RENDER_ERROR) ||
    message.includes("Server Components render") ||
    message.includes("omitted in production builds")
  ) {
    return fallback;
  }
  return message;
}
