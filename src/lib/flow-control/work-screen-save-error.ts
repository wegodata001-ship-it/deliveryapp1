const HEBREW = /[\u0590-\u05FF]/;

export function cashflowWorkSaveUserError(error: unknown, fallback = "שמירת מסך העבודה נכשלה. הנתונים נשארו בטופס ואפשר לנסות שוב."): string {
  if (typeof error === "string" && error.trim()) {
    return cashflowWorkSaveUserError(new Error(error), fallback);
  }
  if (error instanceof Error) {
    const message = error.message.trim();
    if (!message) return fallback;
    if (HEBREW.test(message)) return message;
    if (/Server Components render|digest property|An error occurred/i.test(message)) {
      return "השמירה נכשלה בשרת. הנתונים נשארו בטופס ואפשר לנסות שוב.";
    }
  }
  return fallback;
}
