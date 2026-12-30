"use client";

import type { SimpleCashFlowSnapshot } from "@/app/admin/cash-flow/simple-cash-flow-action";
import {
  draftFromFacts,
  previewCashWorkspaceWeek,
  type CashWorkspaceDraft,
  type CashWorkspaceWeek,
} from "@/lib/flow-control/cash-workspace-engine";
import { roundMoney } from "@/lib/flow-control/simple-cash-flow";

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
  const draft = {
    sentUsd: row.workspace.ps.sentUsd,
    sentIls: row.workspace.ps.sentIls,
    toBankIls: row.workspace.ps.toBankIls,
    psCommissionUsd: row.workspace.ps.commissionUsd,
    ilCommissionIls: row.workspace.il.commissionIls,
    psTurkeyUsd: row.workspace.ps.turkeyUsd,
    ilTurkeyUsd: row.workspace.il.turkeyUsd,
  };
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

function factsFromSnapshot(row: SimpleCashFlowSnapshot) {
  return {
    week: row.week,
    intake: {
      CASH_USD: row.receipts.receivedUsd,
      CASH_ILS: row.receipts.receivedCashIls,
      BANK_TRANSFER_USD: row.receipts.transfer.usd,
      BANK_TRANSFER_ILS: row.receipts.transfer.ils,
      CREDIT_CARD_ILS: row.receipts.credit.ils,
      CHECK_ILS: row.receipts.checks.ils,
    },
    expenses: rebuildExpenses(row),
    fx: rebuildFx(row),
    turkey: rebuildTurkey(row),
  };
}

function rebuildExpenses(row: SimpleCashFlowSnapshot) {
  const expenses = [];
  if (row.workspace.ps.sentUsd) {
    expenses.push({
      id: `${row.week}-sent-usd`,
      amount: row.workspace.ps.sentUsd,
      currency: "USD" as const,
      paymentMethod: "CASH",
      notes: "SCF|TRANSFER|IL_TO_PS|USD",
    });
  }
  if (row.workspace.ps.sentIls) {
    expenses.push({
      id: `${row.week}-sent-ils`,
      amount: row.workspace.ps.sentIls,
      currency: "ILS" as const,
      paymentMethod: "CASH",
      notes: "SCF|TRANSFER|IL_TO_PS|ILS",
    });
  }
  if (row.workspace.ps.toBankIls) {
    expenses.push({
      id: `${row.week}-to-bank`,
      amount: row.workspace.ps.toBankIls,
      currency: "ILS" as const,
      paymentMethod: "CASH",
      notes: "SCF|TRANSFER|PS_TO_IL|ILS",
    });
  }
  if (row.activity.psToIlUsd) {
    expenses.push({
      id: `${row.week}-ps-to-il-usd`,
      amount: row.activity.psToIlUsd,
      currency: "USD" as const,
      paymentMethod: "CASH",
      notes: "SCF|TRANSFER|PS_TO_IL|USD",
    });
  }
  if (row.workspace.ps.commissionUsd) {
    expenses.push({
      id: `${row.week}-ps-com`,
      amount: row.workspace.ps.commissionUsd,
      currency: "USD" as const,
      paymentMethod: "CASH",
      notes: "SCF|COMMISSION",
    });
  }
  if (row.workspace.il.commissionIls) {
    expenses.push({
      id: `${row.week}-il-com`,
      amount: row.workspace.il.commissionIls,
      currency: "ILS" as const,
      paymentMethod: "BANK_TRANSFER",
      notes: "SCF|COMMISSION",
    });
  }
  if (row.activity.psUsdOut) {
    expenses.push({
      id: `${row.week}-ps-out-usd`,
      amount: row.activity.psUsdOut,
      currency: "USD" as const,
      paymentMethod: "CASH",
      notes: "SCF|PS_CASH_OUT",
    });
  }
  if (row.activity.psIlsOut) {
    expenses.push({
      id: `${row.week}-ps-out-ils`,
      amount: row.activity.psIlsOut,
      currency: "ILS" as const,
      paymentMethod: "CASH",
      notes: "SCF|PS_CASH_OUT",
    });
  }
  return expenses;
}

function rebuildFx(row: SimpleCashFlowSnapshot) {
  const fx = [];
  if (row.activity.fxPs.ils || row.activity.fxPs.usd) {
    fx.push({
      id: `${row.week}-fx-ps`,
      track: "PS" as const,
      ilsAmount: row.activity.fxPs.ils,
      usdReceived: row.activity.fxPs.usd,
      rate: row.activity.fxPs.rate ?? 0,
      commissionUsd: 0,
      commissionIls: 0,
      remainderBankIls: roundMoney(Math.max(0, row.activity.bankIls - row.workspace.ps.toBankIls)),
    });
  }
  if (row.activity.fxIl.ils || row.activity.fxIl.usd) {
    fx.push({
      id: `${row.week}-fx-il`,
      track: "IL" as const,
      ilsAmount: row.activity.fxIl.ils,
      usdReceived: row.activity.fxIl.usd,
      rate: row.activity.fxIl.rate ?? 0,
      commissionUsd: 0,
      commissionIls: 0,
      remainderBankIls: 0,
    });
  }
  return fx;
}

function rebuildTurkey(row: SimpleCashFlowSnapshot) {
  const turkey = [];
  if (row.workspace.ps.turkeyUsd) {
    turkey.push({
      id: `${row.week}-tr-ps`,
      type: "TRANSFER_TO_TURKEY",
      currency: "USD" as const,
      amount: row.workspace.ps.turkeyUsd,
      reference: "PS",
    });
  }
  if (row.workspace.il.turkeyUsd) {
    turkey.push({
      id: `${row.week}-tr-il`,
      type: "TRANSFER_TO_TURKEY",
      currency: "USD" as const,
      amount: row.workspace.il.turkeyUsd,
      reference: "IL",
    });
  }
  return turkey;
}

function openingOf(row: SimpleCashFlowSnapshot) {
  return {
    PS_USD: row.books.PS_USD.opening,
    PS_ILS: row.books.PS_ILS.opening,
    IL_CASH_USD: row.books.IL_CASH_USD.opening,
    IL_CASH_ILS: row.books.IL_CASH_ILS.opening,
    IL_USD: row.books.IL_USD.opening,
    IL_ILS: row.books.IL_ILS.opening,
  };
}

export function previewWorkspace(row: SimpleCashFlowSnapshot, form: WorkspaceForm): CashWorkspaceWeek {
  return previewCashWorkspaceWeek(row.facts, openingOf(row), draftFromWorkspaceForm(form), row.ordersUsd).workspace;
}

function Card({ label, value, amount, currency }: { label: string; value: string; amount: number; currency: "USD" | "ILS" }) {
  return (
    <div className={`scf-ws-card${amount < 0 ? " is-debt" : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      <em>{currency === "USD" ? "אוטומטי" : "אוטומטי"}</em>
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
  onOpen,
}: {
  label: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  onOpen?: () => void;
}) {
  return (
    <label className="scf-ws-row scf-ws-row--manual">
      <span>{label}</span>
      <input inputMode="decimal" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} />
      {onOpen ? (
        <button type="button" className="scf-ws-open" onClick={onOpen}>
          פירוט
        </button>
      ) : null}
    </label>
  );
}

function WeekColumn({
  row,
  form,
  editable,
  saving,
  onChange,
  onFx,
}: {
  row: SimpleCashFlowSnapshot;
  form: WorkspaceForm;
  editable: boolean;
  saving: boolean;
  onChange: (form: WorkspaceForm) => void;
  onFx: (side: "PS" | "IL") => void;
}) {
  const view = editable ? previewWorkspace(row, form) : row.workspace;
  return (
    <section className="scf-ws-week" data-workspace-week={row.week}>
      <h3>{row.week}</h3>
      <div className="scf-ws-block">
        <h4>PS</h4>
        <div className="scf-ws-cards">
          <Card label="קופה $ PS" value={money(view.ps.cashUsd, "USD")} amount={view.ps.cashUsd} currency="USD" />
          <Card label="קופה ₪ PS" value={money(view.ps.cashIls, "ILS")} amount={view.ps.cashIls} currency="ILS" />
          <Card label="יתרת פתיחה קופה $ PS" value={money(view.ps.openingPsUsd, "USD")} amount={view.ps.openingPsUsd} currency="USD" />
          <Card label="יתרת פתיחה קופה ₪ PS" value={money(view.ps.openingPsIls, "ILS")} amount={view.ps.openingPsIls} currency="ILS" />
          <Card label="קופה $ IL" value={money(view.ps.cashIlUsd, "USD")} amount={view.ps.cashIlUsd} currency="USD" />
          <Card label="קופה ש״ח IL" value={money(view.ps.cashIlIls, "ILS")} amount={view.ps.cashIlIls} currency="ILS" />
          <Card label="יתרת פתיחה דולר IL" value={money(view.ps.openingIlUsd, "USD")} amount={view.ps.openingIlUsd} currency="USD" />
          <Card label="יתרת פתיחה שקל IL" value={money(view.ps.openingIlIls, "ILS")} amount={view.ps.openingIlIls} currency="ILS" />
        </div>
        <AutoRow label="דולר התקבל" value={money(view.ps.receivedUsd, "USD")} />
        <AutoRow label="שקל נתקבל" value={money(view.ps.receivedIls, "ILS")} />
        {editable ? (
          <ManualRow label="דולר נשלח" value={form.sentUsd} disabled={saving} onChange={(sentUsd) => onChange({ ...form, sentUsd })} />
        ) : (
          <AutoRow label="דולר נשלח" value={money(view.ps.sentUsd, "USD")} />
        )}
        {editable ? (
          <ManualRow label="שקל נשלח" value={form.sentIls} disabled={saving} onChange={(sentIls) => onChange({ ...form, sentIls })} />
        ) : (
          <AutoRow label="שקל נשלח" value={money(view.ps.sentIls, "ILS")} />
        )}
        <button type="button" className="scf-ws-row scf-ws-row--manual scf-ws-fx" disabled={!editable || saving} onClick={() => onFx("PS")}>
          <span>שקל לרכישה</span>
          <strong>{money(view.ps.purchaseIls, "ILS")}</strong>
        </button>
        {editable ? (
          <ManualRow label="לבנק IL" value={form.toBankIls} disabled={saving} onChange={(toBankIls) => onChange({ ...form, toBankIls })} />
        ) : (
          <AutoRow label="לבנק IL" value={money(view.ps.toBankIls, "ILS")} />
        )}
        <button type="button" className="scf-ws-row scf-ws-row--auto scf-ws-fx" disabled={!editable || saving} onClick={() => onFx("PS")}>
          <span>נרכש</span>
          <strong>{money(view.ps.purchasedUsd, "USD")}</strong>
        </button>
        {editable ? (
          <ManualRow
            label="עמלה"
            value={form.psCommissionUsd}
            disabled={saving}
            onChange={(psCommissionUsd) => onChange({ ...form, psCommissionUsd })}
          />
        ) : (
          <AutoRow label="עמלה" value={money(view.ps.commissionUsd, "USD")} />
        )}
        <AutoRow label="יתרה זמינה להעברה" value={money(view.ps.availableUsd, "USD")} debt={view.ps.availableUsd < 0} />
        {editable ? (
          <ManualRow
            label="הועבר לטורקיה"
            value={form.psTurkeyUsd}
            disabled={saving}
            onChange={(psTurkeyUsd) => onChange({ ...form, psTurkeyUsd })}
          />
        ) : (
          <AutoRow label="הועבר לטורקיה" value={money(view.ps.turkeyUsd, "USD")} />
        )}
      </div>
      <div className="scf-ws-block">
        <h4>IL</h4>
        <div className="scf-ws-cards">
          <Card label="יתרת דולר זמינה בבנק" value={money(view.il.bankUsd, "USD")} amount={view.il.bankUsd} currency="USD" />
          <Card label="יתרת שקל זמינה בבנק" value={money(view.il.bankIls, "ILS")} amount={view.il.bankIls} currency="ILS" />
          <Card label="יתרת פתיחה $" value={money(view.il.openingUsd, "USD")} amount={view.il.openingUsd} currency="USD" />
          <Card label="יתרת פתיחה ₪" value={money(view.il.openingIls, "ILS")} amount={view.il.openingIls} currency="ILS" />
        </div>
        <AutoRow label="העברה בשקל" value={money(view.il.transferIls, "ILS")} />
        <AutoRow label="אשראי" value={money(view.il.creditIls, "ILS")} />
        <AutoRow label="שיקים" value={money(view.il.checksIls, "ILS")} />
        <AutoRow label="העברה בדולר" value={money(view.il.transferUsd, "USD")} />
        <button type="button" className="scf-ws-row scf-ws-row--manual scf-ws-fx" disabled={!editable || saving} onClick={() => onFx("IL")}>
          <span>סכום לרכישה</span>
          <strong>{money(view.il.purchaseIls, "ILS")}</strong>
        </button>
        <button type="button" className="scf-ws-row scf-ws-row--auto scf-ws-fx" disabled={!editable || saving} onClick={() => onFx("IL")}>
          <span>רכישת מטח</span>
          <strong>{money(view.il.purchasedUsd, "USD")}</strong>
        </button>
        <AutoRow label="יתרה זמינה להעברה" value={money(view.il.availableUsd, "USD")} debt={view.il.availableUsd < 0} />
        {editable ? (
          <ManualRow
            label="עמלה"
            value={form.ilCommissionIls}
            disabled={saving}
            onChange={(ilCommissionIls) => onChange({ ...form, ilCommissionIls })}
          />
        ) : (
          <AutoRow label="עמלה" value={money(view.il.commissionIls, "ILS")} />
        )}
        {editable ? (
          <ManualRow
            label="העברה לטורקיה"
            value={form.ilTurkeyUsd}
            disabled={saving}
            onChange={(ilTurkeyUsd) => onChange({ ...form, ilTurkeyUsd })}
          />
        ) : (
          <AutoRow label="העברה לטורקיה" value={money(view.il.turkeyUsd, "USD")} />
        )}
      </div>
    </section>
  );
}

export function CashflowWorkspaceDialog({
  current,
  previous,
  form,
  previousForm,
  saving,
  saveError,
  saveOk,
  confirm,
  cancelConfirm,
  onChange,
  onPreviousChange,
  onClose,
  onSave,
  onCancel,
  onFx,
}: {
  current: SimpleCashFlowSnapshot;
  previous: SimpleCashFlowSnapshot | null;
  form: WorkspaceForm;
  previousForm: WorkspaceForm;
  saving: boolean;
  saveError: string;
  saveOk: string;
  confirm: boolean;
  cancelConfirm: boolean;
  onChange: (form: WorkspaceForm) => void;
  onPreviousChange: (form: WorkspaceForm) => void;
  onClose: () => void;
  onSave: () => void;
  onCancel: () => void;
  onFx: (week: string, side: "PS" | "IL") => void;
}) {
  const preview = previewWorkspace(current, form);
  return (
    <div className="scf-dialog" role="dialog" aria-label={`מסך עבודה ${current.week}`} data-work-week={current.week}>
      <div className="scf-work scf-work--excel">
        <header className="scf-work__head">
          <h2>מסך עבודה — {current.week}</h2>
          <span>שבוע קודם מימין, השבוע הנבחר משמאל</span>
          <button type="button" className="scf-btn" onClick={onClose} disabled={saving}>
            סגירה
          </button>
        </header>
        <div className="scf-work__body">
          <div className="scf-ws-pair">
            {previous ? (
              <WeekColumn
                row={previous}
                form={previousForm}
                editable
                saving={saving}
                onChange={onPreviousChange}
                onFx={(side) => onFx(previous.week, side)}
              />
            ) : (
              <section className="scf-ws-week">
                <h3>אין שבוע קודם</h3>
              </section>
            )}
            <WeekColumn
              row={current}
              form={form}
              editable
              saving={saving}
              onChange={onChange}
              onFx={(side) => onFx(current.week, side)}
            />
          </div>
          {confirm ? (
            <div className="scf-work__confirm" role="status">
              <strong>אישור לפני שמירה</strong>
              <p>
                קופה $ PS {money(preview.ps.cashUsd, "USD")} · קופה ₪ PS {money(preview.ps.cashIls, "ILS")} · קופה $ IL{" "}
                {money(preview.ps.cashIlUsd, "USD")} · קופה ש״ח IL {money(preview.ps.cashIlIls, "ILS")}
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
            <button type="button" className="scf-btn scf-btn--save" disabled={saving} onClick={onSave}>
              אישור ושמירה
            </button>
            <button type="button" className="scf-btn" disabled={saving} onClick={onCancel}>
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
