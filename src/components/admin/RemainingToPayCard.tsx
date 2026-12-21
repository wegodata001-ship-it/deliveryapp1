"use client";

/**
 * כרטיס יתרת לקוח בקליטת תשלום — תצוגה בלבד.
 * המספר מגיע מ-projectCustomerNetBalanceUsd / formatCustomerNetBalanceUsd.
 */
import { AnimatedMoneyValue } from "@/components/ui/AnimatedMoneyValue";
import {
  customerNetBalanceTone,
  formatCustomerNetBalanceUsd,
} from "@/lib/customer-account-balances-shared";
import { balanceAmountClass } from "@/lib/balance-color";
import { convertDebtUsdToIlsIncludingVat } from "@/lib/usd-balance-ils-vat";
import { formatIlsDisplay } from "@/lib/money-format";

type Props = {
  netBalanceUsd: number;
  exchangeRate: number;
};

function formatSignedIls(netBalanceUsd: number, exchangeRate: number): string {
  const net = Number(netBalanceUsd) || 0;
  const ils = convertDebtUsdToIlsIncludingVat(Math.abs(net), exchangeRate);
  if (Math.abs(net) <= 0.01) return formatIlsDisplay(0);
  const body = `${formatIlsDisplay(ils)} כולל מע״מ`;
  return net > 0 ? `+${body}` : `-${body}`;
}

export function RemainingToPayCard({ netBalanceUsd, exchangeRate }: Props) {
  const tone = customerNetBalanceTone(netBalanceUsd);
  const usdLine = formatCustomerNetBalanceUsd(netBalanceUsd);
  const ilsLine = formatSignedIls(netBalanceUsd, exchangeRate);
  const hint = tone === "credit" ? "יתרת זכות" : tone === "debt" ? "יתרת חוב" : "מאוזן";

  return (
    <div
      className={[
        "payment-modal-live-kpi",
        "payment-remaining-to-pay",
        `payment-remaining-to-pay--${tone}`,
      ].join(" ")}
      role="status"
      aria-label={`יתרת לקוח — ${hint}`}
    >
      <div className="payment-modal-live-kpi__lbl">יתרת לקוח</div>
      <AnimatedMoneyValue
        className={balanceAmountClass(tone, "payment-modal-live-kpi__hero-v")}
        dir="ltr"
        value={usdLine}
      />
      <div className="payment-modal-live-kpi__sub" dir="ltr">
        <AnimatedMoneyValue
          className={balanceAmountClass(tone, "payment-modal-live-kpi__sub-ils")}
          dir="ltr"
          value={ilsLine}
        />
        <span className="payment-modal-live-kpi__status-hint">{hint}</span>
      </div>
    </div>
  );
}
