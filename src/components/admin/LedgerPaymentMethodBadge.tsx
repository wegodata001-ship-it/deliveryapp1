"use client";

import { Banknote, Building2, CreditCard, FileText, MoreHorizontal, Wallet } from "lucide-react";
import { getPaymentMethodUI } from "@/lib/payment-method-ui";
import { ledgerPaymentMethodLabel } from "@/lib/ledger-payment-detail";

const ICONS = {
  cash: Banknote,
  bankTransfer: Building2,
  credit: Wallet,
  checks: FileText,
  card: CreditCard,
  codeWithdrawal: Wallet,
  other: MoreHorizontal,
} as const;

type Props = {
  method: string;
  label?: string;
  size?: number;
};

export function LedgerPaymentMethodBadge({ method, label, size = 13 }: Props) {
  const ui = getPaymentMethodUI(method, label ?? ledgerPaymentMethodLabel(method));
  const Icon = ICONS[ui.key] ?? MoreHorizontal;
  return (
    <span
      className="adm-ledger-method-badge"
      style={{
        color: ui.textColor,
        background: ui.background,
        borderColor: ui.border,
      }}
    >
      <Icon size={size} aria-hidden />
      <span>{ui.label}</span>
    </span>
  );
}
