"use client";

import type { SimpleCashFlowRange, SimpleCashFlowSnapshot } from "@/app/admin/cash-flow/simple-cash-flow-action";
import {
  cashWorkspaceFromRange,
  draftFromFacts,
  previewCashWorkspaceWeek,
  type CashWorkspaceDraft,
  type CashWorkspaceWeek,
} from "@/lib/flow-control/cash-workspace-engine";
import { computeCashFlowRange } from "@/lib/flow-control/cash-flow-formulas";
import { openingBooks, roundMoney } from "@/lib/flow-control/simple-cash-flow";

export type WorkspaceForm = {
  sentUsd: string;
  sentIls: string;
  toBankIls: string;
  psCommissionUsd: string;
  ilCommissionIls: string;
  psTurkeyUsd: string;
  ilTurkeyUsd: string;
};

export const EMPTY_WORKSPACE_FORM: WorkspaceForm = {
  sentUsd: "",
  sentIls: "",
  toBankIls: "",
  psCommissionUsd: "",
  ilCommissionIls: "",
  psTurkeyUsd: "",
  ilTurkeyUsd: "",
};

export function formFromWorkspace(row: SimpleCashFlowSnapshot): WorkspaceForm {
  const draft = draftFromFacts(row.facts);
  return {
    sentUsd: amountText(draft.sentUsd),
    sentIls: amountText(draft.sentIls),
    toBankIls: amountText(draft.toBankIls),
    psCommissionUsd: amountText(draft.psCommissionUsd),
    ilCommissionIls: amountText(draft.ilCommissionIls),
    psTurkeyUsd: amountText(draft.psTurkeyUsd),
    ilTurkeyUsd: amountText(draft.ilTurkeyUsd),
  };
}

export function draftFromWorkspaceForm(form: WorkspaceForm): CashWorkspaceDraft {
  return {
    sentUsd: parseAmount(form.sentUsd),
    sentIls: parseAmount(form.sentIls),
    toBankIls: parseAmount(form.toBankIls),
    psCommissionUsd: parseAmount(form.psCommissionUsd),
    ilCommissionIls: parseAmount(form.ilCommissionIls),
    psTurkeyUsd: parseAmount(form.psTurkeyUsd),
    ilTurkeyUsd: parseAmount(form.ilTurkeyUsd),
  };
}

export function workspaceFormKey(form: WorkspaceForm): string {
  return JSON.stringify(draftFromWorkspaceForm(form));
}

function amountText(value: number): string {
  return value !== 0 ? String(value) : "";
}

function parseAmount(value: string): number {
  const n = Number(String(value).replace(/,/g, "").trim());
  return Number.isFinite(n) ? roundMoney(n) : 0;
}

function money(n: number, currency: "USD" | "ILS"): string {
  const formatted = new Intl.NumberFormat("he-IL", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
  return currency === "USD" ? `$${formatted}` : `₪${formatted}`;
}

function rangeTitle(from: string, to: string): string {
  return from === to ? from : `${from} עד ${to}`;
}

function workspaceView(range: SimpleCashFlowRange, form: WorkspaceForm): CashWorkspaceWeek {
  const single = range.from === range.to ? range.weeks.find((row) => row.week === range.from) ?? range.weeks[0] : null;
  if (single) {
    return previewCashWorkspaceWeek(
      single.facts,
      openingBooks(single.books),
      draftFromWorkspaceForm(form),
      single.ordersUsd,
    ).workspace;
  }
  return cashWorkspaceFromRange(computeCashFlowRange(range.weeks.map((row) => row.calc)));
}

function Card({ label, value, amount }: { label: string; value: string; amount: number }) {
  return (
    <div className={`scf-ws-card${amount < 0 ? " is-debt" : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function AutoRow({ label, value, debt }: { label: string; value: string; debt?: boolean }) {
  return (
    <div className={`scf-ws-row scf-ws-row--auto${debt ? " is-debt" : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function ManualRow({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className="scf-ws-row scf-ws-row--manual">
      <span>{label}</span>
      <input inputMode="decimal" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function Movement({
  label,
  amount,
  currency,
  editable,
  saving,
  draft,
  onChange,
}: {
  label: string;
  amount: number;
  currency: "USD" | "ILS";
  editable: boolean;
  saving: boolean;
  draft: string;
  onChange: (value: string) => void;
}) {
  if (!editable) return <AutoRow label={label} value={money(amount, currency)} />;
  return <ManualRow label={label} value={draft} disabled={saving} onChange={onChange} />;
}

export function CashflowWorkspaceDialog({
  range,
  form,
  saving,
  saveError,
  saveOk,
  confirm,
  cancelConfirm,
  onChange,
  onClose,
  onSave,
  onCancel,
  onFx,
}: {
  range: SimpleCashFlowRange;
  form: WorkspaceForm;
  saving: boolean;
  saveError: string;
  saveOk: string;
  confirm: boolean;
  cancelConfirm: boolean;
  onChange: (form: WorkspaceForm) => void;
  onClose: () => void;
  onSave: () => void;
  onCancel: () => void;
  onFx: (week: string, side: "PS" | "IL") => void;
}) {
  const editable = range.from === range.to;
  const week = range.from;
  const view = workspaceView(range, form);
  const title = rangeTitle(range.from, range.to);
  return (
    <div className="scf-dialog" role="dialog" aria-label={`מסך עבודה ${title}`} data-work-range={`${range.from}:${range.to}`}>
      <div className="scf-work scf-work--excel">
        <header className="scf-work__head">
          <h2>מסך עבודה — {title}</h2>
          <span>{editable ? "שבוע אחד" : "נתונים מצטברים לטווח השבועות"}</span>
          <button type="button" className="scf-btn" onClick={onClose} disabled={saving}>
            סגירה
          </button>
        </header>
        <div className="scf-work__body">
          <div className="scf-ws-pair" dir="rtl">
            <section className="scf-ws-week" data-workspace-side="PS">
              <h3>PS</h3>
              <div className="scf-ws-block">
                <div className="scf-ws-cards">
                  <Card label="קופה $ PS" value={money(view.ps.cashUsd, "USD")} amount={view.ps.cashUsd} />
                  <Card label="קופה ₪ PS" value={money(view.ps.cashIls, "ILS")} amount={view.ps.cashIls} />
                  <Card label="יתרת פתיחה קופה $ PS" value={money(view.ps.openingPsUsd, "USD")} amount={view.ps.openingPsUsd} />
                  <Card label="יתרת פתיחה קופה ₪ PS" value={money(view.ps.openingPsIls, "ILS")} amount={view.ps.openingPsIls} />
                  <Card label="קופה $ IL" value={money(view.ps.cashIlUsd, "USD")} amount={view.ps.cashIlUsd} />
                  <Card label="קופה ש״ח IL" value={money(view.ps.cashIlIls, "ILS")} amount={view.ps.cashIlIls} />
                  <Card label="יתרת פתיחה דולר IL" value={money(view.ps.openingIlUsd, "USD")} amount={view.ps.openingIlUsd} />
                  <Card label="יתרת פתיחה שקל IL" value={money(view.ps.openingIlIls, "ILS")} amount={view.ps.openingIlIls} />
                </div>
                <AutoRow label="דולר התקבל" value={money(view.ps.receivedUsd, "USD")} />
                <AutoRow label="שקל נתקבל" value={money(view.ps.receivedIls, "ILS")} />
                <Movement
                  label="דולר נשלח"
                  amount={view.ps.sentUsd}
                  currency="USD"
                  editable={editable}
                  saving={saving}
                  draft={form.sentUsd}
                  onChange={(sentUsd) => onChange({ ...form, sentUsd })}
                />
                <Movement
                  label="שקל נשלח"
                  amount={view.ps.sentIls}
                  currency="ILS"
                  editable={editable}
                  saving={saving}
                  draft={form.sentIls}
                  onChange={(sentIls) => onChange({ ...form, sentIls })}
                />
                <button
                  type="button"
                  className="scf-ws-row scf-ws-row--manual scf-ws-fx"
                  disabled={!editable || saving}
                  onClick={() => onFx(week, "PS")}
                >
                  <span>שקל לרכישה</span>
                  <strong>{money(view.ps.purchaseIls, "ILS")}</strong>
                </button>
                <Movement
                  label="לבנק IL"
                  amount={view.ps.toBankIls}
                  currency="ILS"
                  editable={editable}
                  saving={saving}
                  draft={form.toBankIls}
                  onChange={(toBankIls) => onChange({ ...form, toBankIls })}
                />
                <button
                  type="button"
                  className="scf-ws-row scf-ws-row--auto scf-ws-fx"
                  disabled={!editable || saving}
                  onClick={() => onFx(week, "PS")}
                >
                  <span>נרכש</span>
                  <strong>{money(view.ps.purchasedUsd, "USD")}</strong>
                </button>
                <Movement
                  label="עמלה"
                  amount={view.ps.commissionUsd}
                  currency="USD"
                  editable={editable}
                  saving={saving}
                  draft={form.psCommissionUsd}
                  onChange={(psCommissionUsd) => onChange({ ...form, psCommissionUsd })}
                />
                <AutoRow label="יתרה זמינה להעברה" value={money(view.ps.availableUsd, "USD")} debt={view.ps.availableUsd < 0} />
                <Movement
                  label="הועבר לטורקיה"
                  amount={view.ps.turkeyUsd}
                  currency="USD"
                  editable={editable}
                  saving={saving}
                  draft={form.psTurkeyUsd}
                  onChange={(psTurkeyUsd) => onChange({ ...form, psTurkeyUsd })}
                />
              </div>
            </section>
            <section className="scf-ws-week" data-workspace-side="IL">
              <h3>IL</h3>
              <div className="scf-ws-block">
                <div className="scf-ws-cards">
                  <Card label="יתרת דולר זמינה בבנק" value={money(view.il.bankUsd, "USD")} amount={view.il.bankUsd} />
                  <Card label="יתרת שקל זמינה בבנק" value={money(view.il.bankIls, "ILS")} amount={view.il.bankIls} />
                  <Card label="יתרת פתיחה $" value={money(view.il.openingUsd, "USD")} amount={view.il.openingUsd} />
                  <Card label="יתרת פתיחה ₪" value={money(view.il.openingIls, "ILS")} amount={view.il.openingIls} />
                </div>
                <AutoRow label="העברה בשקל" value={money(view.il.transferIls, "ILS")} />
                <AutoRow label="אשראי" value={money(view.il.creditIls, "ILS")} />
                <AutoRow label="שיקים" value={money(view.il.checksIls, "ILS")} />
                <AutoRow label="העברה בדולר" value={money(view.il.transferUsd, "USD")} />
                <button
                  type="button"
                  className="scf-ws-row scf-ws-row--manual scf-ws-fx"
                  disabled={!editable || saving}
                  onClick={() => onFx(week, "IL")}
                >
                  <span>סכום לרכישה</span>
                  <strong>{money(view.il.purchaseIls, "ILS")}</strong>
                </button>
                <button
                  type="button"
                  className="scf-ws-row scf-ws-row--auto scf-ws-fx"
                  disabled={!editable || saving}
                  onClick={() => onFx(week, "IL")}
                >
                  <span>רכישת מטח</span>
                  <strong>{money(view.il.purchasedUsd, "USD")}</strong>
                </button>
                <AutoRow label="יתרה זמינה להעברה" value={money(view.il.availableUsd, "USD")} debt={view.il.availableUsd < 0} />
                <Movement
                  label="עמלה"
                  amount={view.il.commissionIls}
                  currency="ILS"
                  editable={editable}
                  saving={saving}
                  draft={form.ilCommissionIls}
                  onChange={(ilCommissionIls) => onChange({ ...form, ilCommissionIls })}
                />
                <Movement
                  label="העברה לטורקיה"
                  amount={view.il.turkeyUsd}
                  currency="USD"
                  editable={editable}
                  saving={saving}
                  draft={form.ilTurkeyUsd}
                  onChange={(ilTurkeyUsd) => onChange({ ...form, ilTurkeyUsd })}
                />
              </div>
            </section>
          </div>
          {!editable ? (
            <p className="scf-note">עריכת תנועה ידנית נשמרת בשבוע שאליו היא שייכת. בחרו שבוע אחד כדי לערוך.</p>
          ) : null}
          {confirm ? (
            <div className="scf-work__confirm" role="status">
              <strong>אישור לפני שמירה</strong>
              <p>
                קופה $ PS {money(view.ps.cashUsd, "USD")} · קופה ₪ PS {money(view.ps.cashIls, "ILS")} · קופה $ IL{" "}
                {money(view.ps.cashIlUsd, "USD")} · קופה ש״ח IL {money(view.ps.cashIlIls, "ILS")}
              </p>
            </div>
          ) : null}
          {cancelConfirm ? (
            <div className="scf-work__confirm" role="status">
              <strong>ביטול פעולות השבוע</strong>
              <p>הביטול יחזיר את תנועות מסך העבודה של השבוע הנבחר.</p>
            </div>
          ) : null}
        </div>
        <div className="scf-work__footer">
          {saveError ? (
            <p className="scf-msg scf-msg--error" role="alert">
              {saveError}
            </p>
          ) : null}
          {saveOk ? (
            <p className="scf-msg" role="status">
              {saveOk}
            </p>
          ) : null}
          <div className="scf-work__bar">
            <button type="button" className="scf-btn scf-btn--save" disabled={saving || !editable} onClick={onSave}>
              אישור ושמירה
            </button>
            <button type="button" className="scf-btn" disabled={saving || !editable} onClick={onCancel}>
              {cancelConfirm ? "אשר ביטול" : "ביטול פעולות"}
            </button>
            <button type="button" className="scf-btn" onClick={onClose} disabled={saving}>
              סגור
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export { draftFromFacts };
