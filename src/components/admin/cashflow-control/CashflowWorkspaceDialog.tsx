"use client";

import type { SimpleCashFlowSnapshot } from "@/app/admin/cash-flow/simple-cash-flow-action";
import {
  draftFromFacts,
  previewCashWorkspacePair,
  type CashWorkspaceDraft,
  type CashWorkspaceWeek,
} from "@/lib/flow-control/cash-workspace-engine";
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

function previewInput(row: SimpleCashFlowSnapshot, form: WorkspaceForm) {
  return { facts: row.facts, opening: openingBooks(row.books), draft: draftFromWorkspaceForm(form), ordersUsd: row.ordersUsd };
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
  view,
  editable,
  saving,
  onChange,
  onFx,
}: {
  row: SimpleCashFlowSnapshot;
  form: WorkspaceForm;
  view: CashWorkspaceWeek;
  editable: boolean;
  saving: boolean;
  onChange: (form: WorkspaceForm) => void;
  onFx: (side: "PS" | "IL") => void;
}) {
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
  const pair = previewCashWorkspacePair({
    previous: previous ? previewInput(previous, previousForm) : null,
    current: previewInput(current, form),
  });
  const preview = pair.current.workspace;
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
                view={pair.previous?.workspace ?? previous.workspace}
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
              view={preview}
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
