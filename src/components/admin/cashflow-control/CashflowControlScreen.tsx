"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { CashFlowCapabilities } from "@/app/admin/cash-flow/types";
import type { DrillActionRequest } from "@/app/admin/cash-flow/simple-cash-flow-drill-action";
import { useAdminWindows } from "@/components/admin/AdminWindowProvider";
import { useAdminGlobal } from "@/components/admin/AdminGlobalContext";
import { isStaleCountryResponse } from "@/lib/country-data-scope";
import { normalizeWorkCountryCode, workEnvironmentLabelHe, type WorkCountryCode } from "@/lib/work-country";
import { CashflowDrillModal, type DrillStackItem } from "@/components/admin/cashflow-control/CashflowDrillModal";
import {
  loadSimpleCashFlowRangeAction,
  saveSimpleCashMovementAction,
  saveSimpleFxAction,
  type SimpleCashFlowRange,
  type SimpleCashFlowSnapshot,
} from "@/app/admin/cash-flow/simple-cash-flow-action";
import { ilBankIlsReceipts, ilBookBridges, ilFxRate, ilIlsBankBreakdown, movementWithinBalance, proposedPsBankTransferIls, psFxPurchaseQuote, psUsdTransferUsd, roundMoney, turkeySettlement, turkeySettlementTone, usdFromIls, type TurkeySettlement } from "@/lib/flow-control/simple-cash-flow";
import type { TurkeyHistorySourceFilter } from "@/lib/flow-control/turkey-transfer-history";
import {
  amountText,
  availableBeforeWork,
  hasSavedWork,
  parseWorkAmount,
  parseWorkRate,
  pendingCommissionUsd,
  pendingFxUsd,
  planWorkScreen,
  purchaseRateFromAmounts,
  purchasedUsdFromIls,
  selectedFxUsd,
  suggestedTurkeyUsd,
  alignTurkeySources,
  type WorkSideDraft,
} from "@/lib/flow-control/work-screen-plan";
import { cancelSimpleWorkAction, saveSimpleWorkAction } from "@/app/admin/cash-flow/work-screen-action";
import {
  cancelCashWorkspaceAction,
  loadCashWorkspacePairAction,
  saveCashWorkspaceAction,
} from "@/app/admin/cash-flow/cash-workspace-action";
import {
  CashflowWorkspaceDialog,
  EMPTY_WORKSPACE_FORM,
  draftFromWorkspaceForm,
  formFromWorkspace,
  workspaceFormKey,
  type WorkspaceForm,
} from "@/components/admin/cashflow-control/CashflowWorkspaceDialog";
import { cashflowWorkSaveUserError } from "@/lib/flow-control/work-screen-save-error";
import { balanceToneFromTurkeyDue } from "@/lib/balance-color";
import { CashflowClassicTable } from "@/components/admin/cashflow-control/CashflowClassicTable";
import { TurkeyTransferHistoryModal } from "@/components/admin/cashflow-control/TurkeyTransferHistoryModal";
import { IlCashHistoryModal } from "@/components/admin/cashflow-control/IlCashHistoryModal";
import type { IlCashCurrency } from "@/lib/flow-control/il-cash-history";
import { ACTIVE_WORK_WEEK_CODE } from "@/lib/active-work-week";
import { WEGO_CASH_CONTROL_REFRESH_EVENT } from "@/lib/cash-control-refresh-bus";
import { getAhWeekRange } from "@/lib/weeks/ah-week";
import { parseAhWeekNumber, shiftAhWeekNumber, toAhWeekCode } from "@/lib/weeks/ah-week-nav";
import "./simple-cash-flow.css";

type Side = "PS" | "IL";

type FormState = {
  fromUsd: string;
  fxUsd: string;
  fxIls: string;
  fxRate: string;
  commissionUsd: string;
  commissionIls: string;
  commissionDirection: "IN" | "OUT";
  turkeyUsd: string;
  fxTransferUsd: string;
  fxToCashUsd: string;
  transferUsd: string;
  transferIls: string;
  cashOutUsd: string;
  cashOutIls: string;
};

const EMPTY_FORM: FormState = {
  fromUsd: "",
  fxUsd: "",
  fxIls: "",
  fxRate: "",
  commissionUsd: "",
  commissionIls: "",
  commissionDirection: "OUT",
  turkeyUsd: "",
  fxTransferUsd: "",
  fxToCashUsd: "",
  transferUsd: "",
  transferIls: "",
  cashOutUsd: "",
  cashOutIls: "",
};

export function CashflowControlScreen({
  caps,
  initialWeek,
}: {
  caps: CashFlowCapabilities;
  initialWeek: string;
}) {
  const [fromWeek, setFromWeek] = useState(initialWeek);
  const [toWeek, setToWeek] = useState(initialWeek);
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const placeRef = useRef({ left: 0, top: 0 });
  const [range, setRange] = useState<SimpleCashFlowRange | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadToken, setReloadToken] = useState(0);
  const [message, setMessage] = useState("");
  const [messageError, setMessageError] = useState(false);
  const [saving, setSaving] = useState<Side | null>(null);
  const [workSaving, setWorkSaving] = useState(false);
  const [workWeek, setWorkWeek] = useState<string | null>(null);
  const [workPs, setWorkPs] = useState<FormState>(EMPTY_FORM);
  const [workIl, setWorkIl] = useState<FormState>(EMPTY_FORM);
  const [workBaseline, setWorkBaseline] = useState("");
  const [workConfirm, setWorkConfirm] = useState(false);
  const [workCancel, setWorkCancel] = useState(false);
  const [workSaveError, setWorkSaveError] = useState("");
  const [workSaveOk, setWorkSaveOk] = useState("");
  const workSaveRequestId = useRef("");
  const [psTurkeyEdited, setPsTurkeyEdited] = useState(false);
  const [ilTurkeyEdited, setIlTurkeyEdited] = useState(false);
  const [psFxEdited, setPsFxEdited] = useState(false);
  const [ilFxEdited, setIlFxEdited] = useState(false);
  const [pickOpen, setPickOpen] = useState(false);
  const [pickedWeek, setPickedWeek] = useState(initialWeek);
  const [fxBuy, setFxBuy] = useState<{ week: string; side: Side; country: WorkCountryCode } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historySource, setHistorySource] = useState<TurkeyHistorySourceFilter>("ALL");
  const [historyFromWeek, setHistoryFromWeek] = useState("");
  const [historyToWeek, setHistoryToWeek] = useState("");
  const [ilHistoryOpen, setIlHistoryOpen] = useState(false);
  const [ilHistoryCurrency, setIlHistoryCurrency] = useState<IlCashCurrency>("USD");
  const [ilHistoryToWeek, setIlHistoryToWeek] = useState("");
  const [ilHistorySource, setIlHistorySource] = useState("");
  const [fxIls, setFxIls] = useState("");
  const [fxRate, setFxRate] = useState("");
  const [fxDate, setFxDate] = useState("");
  const [workPair, setWorkPair] = useState<SimpleCashFlowSnapshot[]>([]);
  const [workspaceForm, setWorkspaceForm] = useState<WorkspaceForm>(EMPTY_WORKSPACE_FORM);
  const [previousWorkspaceForm, setPreviousWorkspaceForm] = useState<WorkspaceForm>(EMPTY_WORKSPACE_FORM);
  const [workspaceBaseline, setWorkspaceBaseline] = useState("");
  const saveGate = useRef(false);
  const preserveFromUsd = useRef<{ ps?: string; il?: string } | null>(null);
  const workSyncHold = useRef(false);
  const [drillStack, setDrillStack] = useState<DrillStackItem[]>([]);
  const { openWindow } = useAdminWindows();
  const { globalCountry } = useAdminGlobal();
  const workCountry = normalizeWorkCountryCode(globalCountry);
  const workCountryRef = useRef(workCountry);
  workCountryRef.current = workCountry;
  const fxCountryRef = useRef<WorkCountryCode | null>(null);

  useEffect(() => {
    setRange(null);
    setWorkWeek(null);
    setWorkPs(EMPTY_FORM);
    setWorkIl(EMPTY_FORM);
    setWorkBaseline("");
    setWorkConfirm(false);
    setWorkCancel(false);
    setWorkSaveError("");
    setWorkSaveOk("");
    workSaveRequestId.current = "";
    setDrillStack([]);
    setFxBuy(null);
    setFxIls("");
    setFxRate("");
    fxCountryRef.current = null;
    setHistoryOpen(false);
    setHistorySource("ALL");
    setHistoryFromWeek("");
    setHistoryToWeek("");
    setIlHistoryOpen(false);
    setIlHistoryToWeek("");
    setIlHistorySource("");
  }, [workCountry]);

  const years = useMemo(() => yearOptions(toWeek), [toWeek]);
  const selectedYear = weekYear(toWeek);
  const weekChoices = useMemo(() => weekOptions(toWeek), [toWeek]);
  const singleWeek = fromWeek === toWeek;
  const data = range?.weeks.find((row) => row.week === toWeek) ?? range?.weeks.at(-1) ?? null;

  useEffect(() => {
    if (loading) return;
    const node = tableScrollRef.current;
    if (node) node.scrollLeft = placeRef.current.left;
  }, [loading, range]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const requestedCountry = workCountry;
    setRange(null);
    if (!requestedCountry) {
      setLoading(false);
      setMessage("יש לבחור מדינה תקינה לפני פעולה פיננסית");
      setMessageError(true);
      return;
    }
    loadSimpleCashFlowRangeAction(fromWeek, toWeek, requestedCountry)
      .then((res) => {
        if (cancelled) return;
        if (isStaleCountryResponse(requestedCountry, workCountryRef.current)) return;
        if (!res.ok) {
          setRange(null);
          setMessage(res.error);
          setMessageError(true);
          return;
        }
        setRange(res.data);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setMessage(e instanceof Error ? e.message : "טעינה נכשלה");
        setMessageError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fromWeek, toWeek, reloadToken, workCountry]);

  useEffect(() => {
    const onRefresh = () => setReloadToken((n) => n + 1);
    window.addEventListener(WEGO_CASH_CONTROL_REFRESH_EVENT, onRefresh);
    return () => window.removeEventListener(WEGO_CASH_CONTROL_REFRESH_EVENT, onRefresh);
  }, []);

  useEffect(() => {
    if (!workWeek || !range) return;
    if (formKey(workPs, workIl) !== workBaseline) return;
    const row = range.weeks.find((item) => item.week === workWeek);
    if (!row) return;
    const ps = proposePsBankTransfer(formFromDraft(row.work.ps, "PS"), row);
    const il = formFromDraft(row.work.il, "IL");
    const kept = preserveFromUsd.current;
    if (kept?.ps != null) ps.fromUsd = kept.ps;
    if (kept?.il != null) il.fromUsd = kept.il;
    preserveFromUsd.current = null;
    const nextKey = formKey(ps, il);
    workSyncHold.current = false;
    if (nextKey === workBaseline) return;
    setWorkPs(ps);
    setWorkIl(il);
    setWorkBaseline(nextKey);
  }, [range, workWeek, workBaseline, workPs, workIl]);

  useEffect(() => {
    if (!workWeek || !range) return;
    const row = range.weeks.find((item) => item.week === workWeek);
    if (!row) return;
    const savedPs = formFromDraft(row.work.ps, "PS");
    const savedIl = formFromDraft(row.work.il, "IL");
    setWorkPs((current) => applySavedFxFields(current, savedPs));
    setWorkIl((current) => applySavedFxFields(current, savedIl));
    setWorkBaseline((current) => applySavedFxToBaseline(current, savedPs, savedIl));
  }, [range, workWeek]);

  function moveWeek(delta: -1 | 1) {
    if (!singleWeek) return;
    const n = parseAhWeekNumber(fromWeek);
    if (n == null) return;
    const next = toAhWeekCode(shiftAhWeekNumber(n, delta));
    setFromWeek(next);
    setToWeek(next);
  }

  function changeYear(year: string) {
    if (!singleWeek) return;
    const target = Number(year);
    const current = parseAhWeekNumber(toWeek) ?? parseAhWeekNumber(ACTIVE_WORK_WEEK_CODE) ?? 1;
    let match = toWeek;
    for (let n = 1; n <= current + 8; n += 1) {
      const code = toAhWeekCode(n);
      if (weekYear(code) === target) {
        match = code;
        break;
      }
    }
    setFromWeek(match);
    setToWeek(match);
  }

  function changeFrom(code: string) {
    const from = parseAhWeekNumber(code);
    const to = parseAhWeekNumber(toWeek);
    if (from == null || to == null) return;
    setFromWeek(code);
    if (from > to) setToWeek(code);
  }

  function openDrill(item: DrillStackItem) {
    setDrillStack((current) => (current.length === 0 ? [item] : [...current, item]));
  }

  function openClassic(week: string, key: string) {
    const row = range?.weeks.find((item) => item.week === week);
    if (!row) return;
    if (key === "bIlUsd" || key === "bIlIls") {
      openIlHistory(key === "bIlUsd" ? "USD" : "ILS", row.week);
      return;
    }
    const item = classicDrill(row, key);
    if (item) setDrillStack([item]);
  }

  function rememberPlace() {
    const scroller = document.querySelector(".adm-chrome-main");
    placeRef.current = {
      left: tableScrollRef.current?.scrollLeft ?? placeRef.current.left,
      top: scroller instanceof HTMLElement ? scroller.scrollTop : placeRef.current.top,
    };
  }

  function restorePlace() {
    const apply = () => {
      if (tableScrollRef.current) tableScrollRef.current.scrollLeft = placeRef.current.left;
      const scroller = document.querySelector(".adm-chrome-main");
      if (scroller instanceof HTMLElement) scroller.scrollTop = placeRef.current.top;
    };
    requestAnimationFrame(apply);
    window.setTimeout(apply, 60);
  }

  function openWork(week: string) {
    rememberPlace();
    setPickOpen(false);
    const row = range?.weeks.find((item) => item.week === week);
    const ps = row ? proposePsBankTransfer(formFromDraft(row.work.ps, "PS"), row) : EMPTY_FORM;
    const il = row ? formFromDraft(row.work.il, "IL") : EMPTY_FORM;
    setWorkWeek(week);
    setWorkPs(ps);
    setWorkIl(il);
    setWorkBaseline(formKey(ps, il));
    setWorkConfirm(false);
    setWorkCancel(false);
    setWorkSaveError("");
    setWorkSaveOk("");
    workSaveRequestId.current = "";
    setPsTurkeyEdited(false);
    setIlTurkeyEdited(false);
    setPsFxEdited(false);
    setIlFxEdited(false);
    setMessage("");
    if (!workCountry) return;
    void loadCashWorkspacePairAction(week, workCountry).then((loaded) => {
      if (!loaded.ok) {
        setWorkSaveError(loaded.error);
        return;
      }
      const current = loaded.data.weeks.find((item) => item.week === week) ?? row ?? null;
      const previous = loaded.data.weeks.find((item) => item.week !== week) ?? null;
      setWorkPair(loaded.data.weeks);
      if (current) {
        const next = formFromWorkspace(current);
        setWorkspaceForm(next);
        setWorkspaceBaseline(`${workspaceFormKey(next)}|${previous ? workspaceFormKey(formFromWorkspace(previous)) : ""}`);
      }
      if (previous) setPreviousWorkspaceForm(formFromWorkspace(previous));
      else setPreviousWorkspaceForm(EMPTY_WORKSPACE_FORM);
    });
  }

  function openWorkFromBar() {
    if (singleWeek) {
      openWork(fromWeek);
      return;
    }
    const active = parseAhWeekNumber(ACTIVE_WORK_WEEK_CODE);
    const from = parseAhWeekNumber(fromWeek);
    const to = parseAhWeekNumber(toWeek);
    if (active != null && from != null && to != null && active >= from && active <= to) {
      openWork(ACTIVE_WORK_WEEK_CODE);
      return;
    }
    setPickedWeek(toWeek);
    setPickOpen(true);
  }

  function closeWork() {
    if (workSaving || saving) return;
    if (
      (formKey(workPs, workIl) !== workBaseline ||
        `${workspaceFormKey(workspaceForm)}|${workspaceFormKey(previousWorkspaceForm)}` !== workspaceBaseline) &&
      !window.confirm("יש שינויים שלא נשמרו. לסגור בלי שמירה?")
    )
      return;
    setWorkWeek(null);
    setWorkPair([]);
    setWorkspaceForm(EMPTY_WORKSPACE_FORM);
    setPreviousWorkspaceForm(EMPTY_WORKSPACE_FORM);
    setWorkPs(EMPTY_FORM);
    setWorkIl(EMPTY_FORM);
    setWorkConfirm(false);
    setWorkCancel(false);
    setWorkSaveError("");
    setWorkSaveOk("");
    workSaveRequestId.current = "";
    setPsTurkeyEdited(false);
    setIlTurkeyEdited(false);
    setPsFxEdited(false);
    setIlFxEdited(false);
    restorePlace();
  }

  async function saveWork() {
    if (!workWeek || workSaving || saving || saveGate.current) return;
    const row = workPair.find((item) => item.week === workWeek) ?? range?.weeks.find((item) => item.week === workWeek);
    if (!row) {
      setWorkSaveError("לא ניתן לטעון את נתוני השבוע. רעננו את המסך ונסו שוב.");
      setWorkSaveOk("");
      return;
    }
    if (!workCountry) {
      setWorkSaveError("יש לבחור מדינה תקינה לפני פעולה פיננסית");
      setWorkSaveOk("");
      setMessage("יש לבחור מדינה תקינה לפני פעולה פיננסית");
      setMessageError(true);
      return;
    }
    if (!workConfirm) {
      setWorkConfirm(true);
      setWorkSaveError("");
      setWorkSaveOk("");
      if (!workSaveRequestId.current) workSaveRequestId.current = crypto.randomUUID();
      return;
    }
    saveGate.current = true;
    setWorkSaving(true);
    setWorkSaveError("");
    setWorkSaveOk("");
    try {
      const previous = workPair.find((item) => item.week !== workWeek) ?? null;
      if (previous && workspaceFormKey(previousWorkspaceForm) !== workspaceFormKey(formFromWorkspace(previous))) {
        const previousSaved = await saveCashWorkspaceAction({
          week: previous.week,
          expectedRevision: previous.revision,
          draft: draftFromWorkspaceForm(previousWorkspaceForm),
          workCountry,
        });
        if (!previousSaved.ok) {
          const error = previousSaved.error || "שמירת השבוע הקודם נכשלה";
          setWorkSaveError(error);
          setMessage(error);
          setMessageError(true);
          return;
        }
      }
      const saved = await saveCashWorkspaceAction({
        week: row.week,
        expectedRevision: row.revision,
        saveRequestId: workSaveRequestId.current || (workSaveRequestId.current = crypto.randomUUID()),
        draft: draftFromWorkspaceForm(workspaceForm),
        workCountry,
      });
      if (!saved.ok) {
        const error = saved.error || "השמירה נכשלה";
        setWorkSaveError(error);
        setMessage(error);
        setMessageError(true);
        return;
      }
      setMessage("התנועות נשמרו בהצלחה");
      setMessageError(false);
      setWorkSaveOk("התנועות נשמרו בהצלחה");
      setWorkSaveError("");
      setWorkConfirm(false);
      workSaveRequestId.current = "";
      setWorkspaceBaseline(`${workspaceFormKey(workspaceForm)}|${workspaceFormKey(previousWorkspaceForm)}`);
      setReloadToken((n) => n + 1);
      const pair = await loadCashWorkspacePairAction(row.week, workCountry);
      if (pair.ok) setWorkPair(pair.data.weeks);
    } catch (error) {
      const message = error instanceof Error ? error.message : "השמירה נכשלה";
      setWorkSaveError(message);
      setMessage(message);
      setMessageError(true);
    } finally {
      saveGate.current = false;
      setWorkSaving(false);
    }
  }

  async function cancelWork() {
    if (!workWeek || workSaving || saving || saveGate.current) return;
    const row = workPair.find((item) => item.week === workWeek) ?? range?.weeks.find((item) => item.week === workWeek);
    if (!row) {
      setWorkSaveError("לא ניתן לטעון את נתוני השבוע. רעננו את המסך ונסו שוב.");
      return;
    }
    if (!workCountry) {
      setWorkSaveError("יש לבחור מדינה תקינה לפני פעולה פיננסית");
      setMessage("יש לבחור מדינה תקינה לפני פעולה פיננסית");
      setMessageError(true);
      return;
    }
    if (!workCancel) {
      setWorkCancel(true);
      setWorkSaveError("");
      return;
    }
    saveGate.current = true;
    setWorkSaving(true);
    try {
      const saved = await cancelCashWorkspaceAction({ week: row.week, expectedRevision: row.revision, workCountry });
      if (!saved.ok) {
        const error = cashflowWorkSaveUserError(saved.error || "הביטול נכשל", "הביטול נכשל. הנתונים נשארו בטופס ואפשר לנסות שוב.");
        setWorkSaveError(error);
        setMessage(error);
        setMessageError(true);
        return;
      }
      setWorkPs(EMPTY_FORM);
      setWorkIl(EMPTY_FORM);
      setWorkBaseline(formKey(EMPTY_FORM, EMPTY_FORM));
      setWorkspaceForm(EMPTY_WORKSPACE_FORM);
      setPreviousWorkspaceForm(EMPTY_WORKSPACE_FORM);
      setWorkspaceBaseline(`${workspaceFormKey(EMPTY_WORKSPACE_FORM)}|${workspaceFormKey(EMPTY_WORKSPACE_FORM)}`);
      setWorkCancel(false);
      setMessage("פעולות השבוע בוטלו");
      setMessageError(false);
      setWorkSaveOk("פעולות השבוע בוטלו");
      setWorkSaveError("");
      setReloadToken((n) => n + 1);
    } catch (error) {
      const message = cashflowWorkSaveUserError(error, "הביטול נכשל. הנתונים נשארו בטופס ואפשר לנסות שוב.");
      setWorkSaveError(message);
      setMessage(message);
      setMessageError(true);
    } finally {
      saveGate.current = false;
      setWorkSaving(false);
    }
  }

  useEffect(() => {
    if (!workWeek && !pickOpen && !fxBuy) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (fxBuy) {
        setFxBuy(null);
        return;
      }
      if (workWeek) closeWork();
      else setPickOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [workWeek, pickOpen, fxBuy, workPs, workIl, workSaving, saving]);

  function openMovement(side: Side, field: string, target = data) {
    if (!target) return;
    const weeks = [target.week];
    const activity = target.activity;
    let request: DrillActionRequest | null = null;
    if (field === "cashUsd") request = { kind: "cashOut", weeks, track: "PS", currency: "USD", expected: activity.psUsdOut };
    if (field === "cashIls") request = { kind: "cashOut", weeks, track: "PS", currency: "ILS", expected: activity.psIlsOut };
    if (field === "fx") {
      request = {
        kind: "fx",
        weeks,
        track: side,
        expected: side === "PS" ? target.fxPurchasedUsd.PS : target.fxPurchasedUsd.IL,
      };
    }
    if (field === "commission") {
      request = {
        kind: "commission",
        weeks,
        track: side,
        currency: side === "PS" ? "USD" : "ILS",
        expected: side === "PS" ? activity.psCommissionUsd : activity.ilCommissionIls,
      };
    }
    if (field === "turkey") {
      request = {
        kind: "turkey",
        weeks,
        track: side,
        currency: "USD",
        expected: activity.turkeyOutUsd[side],
      };
    }
    if (field === "bank") request = { kind: "bank", weeks, track: "PS", currency: "ILS", expected: activity.bankIls };
    if (field === "ilIlsBook" || field === "ilUsdBook") {
      openIlHistory(field === "ilUsdBook" ? "USD" : "ILS", target.week);
      return;
    }
    if (field === "ilIlsBank") {
      openIlHistory("ILS", target.week, "העברות בנקאיות");
      return;
    }
    if (field === "ilIlsCredit") {
      openIlHistory("ILS", target.week, "אשראי");
      return;
    }
    if (field === "ilIlsChecks") {
      openIlHistory("ILS", target.week, "צ'קים");
      return;
    }
    if (field === "ilIlsPs") {
      openIlHistory("ILS", target.week, "העברות מ-PS");
      return;
    }
    if (field === "transfer" && side === "IL") {
      openIlHistory("USD", target.week, "העברות בנקאיות");
      return;
    }
    if (field === "psUsdBook" || field === "psIlsBook") {
      const bookId = field === "psUsdBook" ? "PS_USD" : "PS_ILS";
      request = { kind: "book", weeks, bookId, opening: target.books[bookId].opening, expected: target.books[bookId].closing };
    }
    const bridge = ilBookBridges(target.books, activity, target.fxCashUsd.IL, target.ilTurkeyCashUsd);
    const parts: Record<string, { part: "ilsIn" | "ilsFx" | "ilsOut" | "usdBuy" | "usdIn" | "usdTurkey" | "usdOut"; amount: number; currency: "USD" | "ILS" }> = {
      ilsIn: { part: "ilsIn", amount: bridge.ils.incoming, currency: "ILS" },
      ilsFx: { part: "ilsFx", amount: bridge.ils.fx, currency: "ILS" },
      ilsOut: { part: "ilsOut", amount: bridge.ils.otherOut, currency: "ILS" },
      usdBuy: { part: "usdBuy", amount: bridge.usd.fx, currency: "USD" },
      usdIn: { part: "usdIn", amount: bridge.usd.incoming, currency: "USD" },
      usdTurkey: { part: "usdTurkey", amount: bridge.usd.turkey, currency: "USD" },
      usdOut: { part: "usdOut", amount: bridge.usd.otherOut, currency: "USD" },
    };
    const selected = parts[field];
    if (selected) {
      request = {
        kind: "ilPart",
        weeks,
        part: selected.part,
        currency: selected.currency,
        ...(selected.currency === "ILS" ? { expectedIls: selected.amount } : { expected: selected.amount }),
      };
    }
    if (request) setDrillStack([{ mode: "detail", ...request }]);
  }

  function changeTo(code: string) {
    const from = parseAhWeekNumber(fromWeek);
    const to = parseAhWeekNumber(code);
    if (from == null || to == null) return;
    setToWeek(code);
    if (to < from) setFromWeek(code);
  }

  async function saveSide(side: Side, target = data, form = side === "PS" ? workPs : workIl): Promise<boolean> {
    if (!target) return false;
    if (saveGate.current) return false;
    const saveCountry = fxBuy?.country ?? workCountry;
    if (!saveCountry) {
      setMessage("יש לבחור מדינה תקינה לפני פעולה פיננסית");
      setMessageError(true);
      return false;
    }
    if (fxBuy && workCountry && fxBuy.country !== workCountry) {
      setMessage("המדינה הפעילה השתנתה. סגרו את החלון ופתחו אותו מחדש.");
      setMessageError(true);
      return false;
    }
    saveGate.current = true;
    try {
    const writes: Array<(revision: string) => Promise<{ ok: boolean; error?: string; revision?: string; snapshot?: SimpleCashFlowSnapshot }>> = [];
    let revision = target.revision;
    let snapshot: SimpleCashFlowSnapshot | undefined;
    const fxIls = positive(form.fxIls);
    const enteredRate = parseWorkRate(form.fxRate);
    const fxUsd = fxIls != null && enteredRate > 0 ? usdFromIls(fxIls, enteredRate) : side === "IL" ? positive(form.fxUsd) : null;
    const fxRate = enteredRate > 0 ? enteredRate : side === "IL" && fxUsd != null && fxIls != null ? ilFxRate(fxUsd, fxIls) : null;
    const fxStarted = form.fxIls.trim() !== "" || form.fxRate.trim() !== "" || (side === "IL" && form.fxUsd.trim() !== "");
    if (fxStarted && (fxIls == null || fxUsd == null || fxRate == null)) {
      setMessage("רכישת מט\"ח דורשת סכום שקלים ושער רכישה גדולים מאפס");
      setMessageError(true);
      return false;
    }
    if (fxIls != null && fxUsd != null && fxRate != null) {
      if (!caps.canManageFlow) {
        setMessage("אין הרשאה לשמור רכישת מט\"ח");
        setMessageError(true);
        return false;
      }
      writes.push((expectedRevision) =>
        saveSimpleFxAction({
          week: target.week,
          track: side,
          ilsAmount: fxIls,
          rate: fxRate,
          purchasedUsd: fxUsd,
          expectedRevision,
          workCountry: saveCountry,
        }),
      );
    }
    if (side === "PS") {
      const cashUsd = positive(form.cashOutUsd);
      const cashIls = positive(form.cashOutIls);
      if ((form.cashOutUsd.trim() && cashUsd == null) || (form.cashOutIls.trim() && cashIls == null)) {
        setMessage("סכום שיצא מהקופה צריך להיות גדול מאפס");
        setMessageError(true);
        return false;
      }
      if ((cashUsd != null || cashIls != null) && !caps.canExpenseCreate) {
        setMessage("אין הרשאה לשמור יציאה מקופה");
        setMessageError(true);
        return false;
      }
      if (cashUsd != null && !movementWithinBalance(target.books.PS_USD.closing, cashUsd)) {
        setMessage("הסכום גדול מיתרת הדולר בקופת PS");
        setMessageError(true);
        return false;
      }
      if (cashIls != null && !movementWithinBalance(target.books.PS_ILS.closing, cashIls)) {
        setMessage("הסכום גדול מיתרת השקל בקופת PS");
        setMessageError(true);
        return false;
      }
      if (cashUsd != null) writes.push((expectedRevision) => saveExpense(target, "USD", cashUsd, "CASH", "SCF|PS_CASH_OUT", expectedRevision, saveCountry));
      if (cashIls != null) writes.push((expectedRevision) => saveExpense(target, "ILS", cashIls, "CASH", "SCF|PS_CASH_OUT", expectedRevision, saveCountry));
    }
    const commission = positive(form.commissionUsd);
    if (form.commissionUsd.trim() && commission == null) {
      setMessage("סכום העמלה צריך להיות גדול מאפס");
      setMessageError(true);
      return false;
    }
    if (commission != null) {
      if (!caps.canExpenseCreate) {
        setMessage("אין הרשאה לשמור עמלה");
        setMessageError(true);
        return false;
      }
      writes.push((expectedRevision) =>
        saveExpense(
          target,
          "USD",
          commission,
          side === "PS" ? "CASH" : "BANK_TRANSFER",
          "SCF|COMMISSION",
          expectedRevision,
          saveCountry,
        ),
      );
    }

    const bank = side === "PS" ? positive(form.transferIls) : null;
    if (side === "PS" && form.transferIls.trim() && bank == null) {
      setMessage("סכום ההעברה לבנק צריך להיות גדול מאפס");
      setMessageError(true);
      return false;
    }
    if (bank != null) {
      if (!caps.canExpenseCreate) {
        setMessage("אין הרשאה לשמור העברה לבנק");
        setMessageError(true);
        return false;
      }
      if (!movementWithinBalance(target.books.PS_ILS.closing, bank)) {
        setMessage("ההעברה לבנק גדולה מיתרת השקל בקופת PS");
        setMessageError(true);
        return false;
      }
      writes.push((expectedRevision) => saveExpense(target, "ILS", bank, "CASH", "SCF|TRANSFER|PS_TO_IL|ILS", expectedRevision, saveCountry));
    }
    if (side === "PS") {
      const usdOut = (positive(form.cashOutUsd) ?? 0) + (positive(form.commissionUsd) ?? 0);
      const ilsOut = (positive(form.cashOutIls) ?? 0) + (bank ?? 0);
      if (usdOut > 0 && !movementWithinBalance(target.books.PS_USD.closing, usdOut)) {
        setMessage("היציאות בדולר גדולות מיתרת קופת PS");
        setMessageError(true);
        return false;
      }
      if (ilsOut > 0 && !movementWithinBalance(target.books.PS_ILS.closing, ilsOut)) {
        setMessage("היציאות בשקלים גדולות מיתרת קופת PS");
        setMessageError(true);
        return false;
      }
    }
    if (writes.length === 0) {
      setMessage("אין תנועה לשמירה");
      setMessageError(true);
      return false;
    }

    setSaving(side);
    setMessage("");
    const results: { ok: boolean; error?: string }[] = [];
    try {
    for (const write of writes) {
      const result = await write(revision);
      results.push(result);
      if (!result.ok) break;
      if (result.revision) revision = result.revision;
      if (result.snapshot) snapshot = result.snapshot;
    }
    } catch (error) {
      setSaving(null);
      setMessage(error instanceof Error ? error.message : "השמירה נכשלה");
      setMessageError(true);
      return false;
    }
    setSaving(null);
    const failed = results.find((result) => !result.ok);
    const writesOk = results.length === writes.length && results.every((result) => result.ok);
    if (writesOk) {
      setReloadToken((n) => n + 1);
    }
    if (!writesOk) {
      setMessage(failed?.error || "השמירה נכשלה");
      setMessageError(true);
      if (results.some((result) => result.ok)) setReloadToken((n) => n + 1);
      return false;
    }
    setMessage("התנועות נשמרו");
    setMessageError(false);
    if (snapshot) {
      setRange((current) =>
        current
          ? {
              ...current,
              weeks: current.weeks.map((week) => (week.week === snapshot!.week ? snapshot! : week)),
            }
          : current,
      );
    }
    setReloadToken((n) => n + 1);
    return true;
    } finally {
      saveGate.current = false;
      setSaving(null);
    }
  }

  async function download(kind: "excel" | "pdf") {
    const res = await fetch("/api/cash-flow/simple-export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ from: fromWeek, to: toWeek, kind, workCountry }),
    });
    if (!res.ok) {
      setMessage("הייצוא נכשל");
      setMessageError(true);
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `cash-flow-${fromWeek}-${toWeek}.${kind === "excel" ? "xlsx" : "pdf"}`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const closingWeek = range?.summary.closingWeek ?? toWeek;
  const closingRow = range?.weeks.find((row) => row.week === closingWeek) ?? data;
  const activityWeeks = singleWeek && data ? [data.week] : (range?.weeks.map((row) => row.week) ?? []);
  const ready = !loading && range != null;
  const ordersAmount = singleWeek ? (data?.ordersUsd ?? 0) : (range?.summary.ordersUsd ?? 0);
  const receivedUsdAmount = singleWeek ? (data?.receipts.receivedUsd ?? 0) : (range?.summary.receivedUsd ?? 0);
  const receivedIlsAmount = singleWeek ? (data?.receipts.receivedCashIls ?? 0) : (range?.summary.receivedCashIls ?? 0);
  const bankUsdAmount = singleWeek ? (data?.receipts.transfer.usd ?? 0) : (range?.summary.transferUsd ?? 0);
  const creditPair = singleWeek && data ? data.receipts.credit : { ils: range?.summary.creditIls ?? 0, usd: range?.summary.creditUsd ?? 0 };
  const transferPair = singleWeek && data ? data.receipts.transfer : { ils: range?.summary.transferIls ?? 0, usd: range?.summary.transferUsd ?? 0 };
  const checksPair = singleWeek && data ? data.receipts.checks : { ils: range?.summary.checksIls ?? 0, usd: range?.summary.checksUsd ?? 0 };
  const bankIlsAmount = ilBankIlsReceipts({ credit: creditPair, transfer: transferPair, checks: checksPair });
  const turkeyOutUsd = singleWeek && data ? data.activity.turkeyOutUsd : (range?.summary.turkeyOutUsd ?? { PS: 0, IL: 0 });
  const turkeyTransfers = turkeySettlement(ordersAmount, turkeyOutUsd.PS, turkeyOutUsd.IL);
  function openHistory(source: TurkeyHistorySourceFilter, scopedToRange: boolean) {
    setHistorySource(source);
    setHistoryFromWeek(scopedToRange ? fromWeek : "");
    setHistoryToWeek(scopedToRange ? toWeek : "");
    setHistoryOpen(true);
  }
  function openIlHistory(currency: IlCashCurrency, toWeekCode: string, source = "") {
    setIlHistoryCurrency(currency);
    setIlHistoryToWeek(toWeekCode);
    setIlHistorySource(source);
    setIlHistoryOpen(true);
  }
  const showMoney = (amount: number, currency: "USD" | "ILS") => (ready ? money(amount, currency) : "לא זמין");
  const showBook = (amount: number | undefined, currency: "USD" | "ILS") =>
    ready && amount != null ? money(amount, currency) : "לא זמין";
  const bookWeeks = closingRow ? [closingRow.week] : [];

  return (
    <div className="scf" dir="rtl" aria-label="בקרת תזרים">
      <header className="scf-top">
        <h1 className="scf-title">בקרת תזרים</h1>
        <div className="scf-nav">
          <select aria-label="שנה" value={selectedYear ?? ""} disabled={!singleWeek} onChange={(e) => changeYear(e.target.value)}>
            {years.map((year) => (
              <option key={year} value={year}>
                {year}
              </option>
            ))}
          </select>
          <label>
            משבוע
            <select aria-label="משבוע" value={fromWeek} onChange={(e) => changeFrom(e.target.value)}>
              {weekChoices.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </label>
          <label>
            עד שבוע
            <select aria-label="עד שבוע" value={toWeek} onChange={(e) => changeTo(e.target.value)}>
              {weekChoices.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </label>
          {singleWeek ? (
            <>
              <button type="button" className="scf-btn" onClick={() => moveWeek(-1)} aria-label="שבוע קודם">
                ‹
              </button>
              <button type="button" className="scf-btn" onClick={() => moveWeek(1)} aria-label="שבוע הבא">
                ›
              </button>
            </>
          ) : null}
        </div>
        <div className="scf-actions">
          <button type="button" className="scf-btn scf-btn--work" onClick={openWorkFromBar}>
            מסך עבודה
          </button>
          <button type="button" className="scf-btn" onClick={() => openHistory("ALL", false)}>
            היסטוריית העברות לטורקיה
          </button>
          <button type="button" className="scf-btn" disabled={!caps.canExport} onClick={() => download("excel")}>
            Excel
          </button>
          <button type="button" className="scf-btn" disabled={!caps.canExport} onClick={() => download("pdf")}>
            PDF
          </button>
          <button type="button" className="scf-btn" onClick={() => setReloadToken((n) => n + 1)}>
            רענון
          </button>
        </div>
      </header>

      {message ? (
        <p className={messageError ? "scf-msg scf-msg--error" : "scf-msg"} role="status">
          {message}
        </p>
      ) : null}

      <section className="scf-summary" aria-label="כרטיסיות סיכום">
        <div className="scf-summary__group">
          <h2>נתוני תקבולים</h2>
          <div className="scf-summary__row scf-summary__row--receipts" aria-label="תקבולים אוטומטיים">
            <KpiCard tone="orders" title="סה״כ הזמנות" value={showMoney(ordersAmount, "USD")} onOpen={() => activityWeeks.length && setDrillStack([{ mode: "detail", kind: "orders", weeks: activityWeeks, expected: ordersAmount }])} />
            <KpiCard tone="usd" title="התקבל בדולר" value={showMoney(receivedUsdAmount, "USD")} onOpen={() => activityWeeks.length && setDrillStack([{ mode: "detail", kind: "receivedUsd", weeks: activityWeeks, expected: receivedUsdAmount }])} />
            <KpiCard tone="ils" title="התקבל בשקל" value={showMoney(receivedIlsAmount, "ILS")} onOpen={() => activityWeeks.length && setDrillStack([{ mode: "detail", kind: "receivedIls", weeks: activityWeeks, expectedIls: receivedIlsAmount }])} />
            <KpiCard tone="bank" title="התקבל בבנק בשקלים" value={showMoney(bankIlsAmount, "ILS")} onOpen={() => activityWeeks.length && setDrillStack([{ mode: "detail", kind: "ilBankIls", weeks: activityWeeks, currency: "ILS", expectedIls: bankIlsAmount }])} />
            <KpiCard tone="bank" title="התקבל בבנק בדולרים" value={showMoney(bankUsdAmount, "USD")} onOpen={() => activityWeeks.length && setDrillStack([{ mode: "detail", kind: "transfer", weeks: activityWeeks, currency: "USD", expected: bankUsdAmount }])} />
          </div>
        </div>
        <div className="scf-summary__group">
          <h2>יתרות קופה ובנק</h2>
          <div className="scf-summary__row scf-summary__row--books" aria-label="קופות ויתרות">
            <KpiCard tone={bookKpiTone(closingRow?.books.PS_USD.closing, "ps", ready)} title="קופת PS בדולר" value={showBook(closingRow?.books.PS_USD.closing, "USD")} onOpen={() => closingRow && setDrillStack([{ mode: "detail", kind: "book", weeks: bookWeeks, bookId: "PS_USD", opening: closingRow.books.PS_USD.opening, expected: closingRow.books.PS_USD.closing }])} />
            <KpiCard tone={bookKpiTone(closingRow?.books.PS_ILS.closing, "ps", ready)} title="קופת PS בשקל" value={showBook(closingRow?.books.PS_ILS.closing, "ILS")} onOpen={() => closingRow && setDrillStack([{ mode: "detail", kind: "book", weeks: bookWeeks, bookId: "PS_ILS", opening: closingRow.books.PS_ILS.opening, expected: closingRow.books.PS_ILS.closing }])} />
            <KpiCard tone={bookKpiTone(closingRow?.books.IL_USD.closing, "il", ready)} title="יתרת דולר זמינה" history value={showBook(closingRow?.books.IL_USD.closing, "USD")} onOpen={() => closingRow && openIlHistory("USD", closingRow.week)} />
            <KpiCard tone={bookKpiTone(closingRow?.books.IL_ILS.closing, "bank", ready)} title="יתרת שקל זמינה" history value={showBook(closingRow?.books.IL_ILS.closing, "ILS")} onOpen={() => closingRow && openIlHistory("ILS", closingRow.week)} />
            <KpiCard tone={bookKpiTone(closingRow?.books.IL_CASH_ILS.closing, "il", ready)} title="קופת IL בשקל" value={showBook(closingRow?.books.IL_CASH_ILS.closing, "ILS")} onOpen={() => closingRow && setDrillStack([{ mode: "detail", kind: "book", weeks: bookWeeks, bookId: "IL_CASH_ILS", opening: closingRow.books.IL_CASH_ILS.opening, expected: closingRow.books.IL_CASH_ILS.closing }])} />
            <KpiCard tone={bookKpiTone(closingRow?.books.IL_CASH_USD.closing, "il", ready)} title="קופת IL בדולר" value={showBook(closingRow?.books.IL_CASH_USD.closing, "USD")} onOpen={() => closingRow && setDrillStack([{ mode: "detail", kind: "book", weeks: bookWeeks, bookId: "IL_CASH_USD", opening: closingRow.books.IL_CASH_USD.opening, expected: closingRow.books.IL_CASH_USD.closing }])} />
          </div>
        </div>
        <div className="scf-summary__group">
          <h2>העברות לטורקיה</h2>
          <div className="scf-summary__row scf-summary__row--turkey" aria-label="העברות לטורקיה">
            <KpiCard tone="ps" title="העברות לטורקיה מ-PS" value={showMoney(turkeyTransfers.psUsd, "USD")} onOpen={() => openHistory("PS", true)} />
            <KpiCard tone="il" title="העברות לטורקיה מ-IL" value={showMoney(turkeyTransfers.ilUsd, "USD")} onOpen={() => openHistory("IL", true)} />
            <KpiCard tone="bank" title="סה״כ העברות לטורקיה" value={showMoney(turkeyTransfers.transfersUsd, "USD")} onOpen={() => openHistory("ALL", true)} />
            <KpiCard
              tone={
                !ready || !closingRow
                  ? "bank"
                  : balanceToneFromTurkeyDue(closingRow.turkeySettlement.balanceUsd) === "credit"
                    ? "credit"
                    : balanceToneFromTurkeyDue(closingRow.turkeySettlement.balanceUsd) === "balanced"
                      ? "turkey-balanced"
                      : "turkey"
              }
              title="יתרה להעברה לטורקיה"
              value={!ready || !closingRow ? "לא זמין" : turkeyCardText(closingRow.turkeySettlement)}
              onOpen={() =>
                closingRow &&
                setDrillStack([{ mode: "detail", kind: "turkeySettlement", weeks: bookWeeks, expected: closingRow.turkeySettlement.balanceUsd }])
              }
            />
          </div>
        </div>
      </section>
      {closingRow && closingRow.turkeyUnsourced > 0 ? (
        <p className="scf-note">יש העברה לטורקיה בלי מקור PS או IL. היא לא שויכה ליתרה.</p>
      ) : null}
      {loading ? <p className="scf-note">טוען את השבוע…</p> : null}
      <section className="scf-legacy">
        <div className="scf-view-panel">
          {range && !loading ? (
            <CashflowClassicTable
              weeks={range.weeks}
              scrollRef={(node) => {
                tableScrollRef.current = node;
              }}
              onDrill={(week, key) => {
                if (key === "week") openWork(week);
                else openClassic(week, key);
              }}
              onEdit={(week, _side, key) => openClassic(week, key)}
              onFx={(week, side) => {
                if (!workCountry) {
                  setMessage("יש לבחור מדינה תקינה לפני פעולה פיננסית");
                  setMessageError(true);
                  return;
                }
                fxCountryRef.current = workCountry;
                setFxBuy({ week, side, country: workCountry });
                setFxIls("");
                setMessage("");
              }}
            />
          ) : null}
          {!range || loading ? <p className="scf-note">טוען את הטבלה…</p> : null}
        </div>
      </section>
      {drillStack.length > 0 && range ? (
        <CashflowDrillModal
          stack={drillStack}
          snapshots={range.weeks}
          caps={caps}
          workCountry={workCountry}
          onClose={() => setDrillStack([])}
          onBack={() => setDrillStack((current) => current.slice(0, -1))}
          onOpen={openDrill}
          onEdit={(week) => {
            setDrillStack([]);
            openWork(week);
          }}
          onOpenOrder={(orderId) => openWindow({ type: "orderCapture", props: { mode: "edit", orderId } })}
          onOpenPayment={(paymentId) => openWindow({ type: "paymentsUpdated", props: { paymentId } })}
        />
      ) : null}
      <TurkeyTransferHistoryModal
        key={`${historyOpen ? "open" : "closed"}-${historySource}-${historyFromWeek}-${historyToWeek}`}
        open={historyOpen}
        workCountry={workCountry}
        reloadToken={reloadToken}
        canExport={caps.canExport}
        initialSource={historySource}
        initialFromWeek={historyFromWeek}
        initialToWeek={historyToWeek}
        onClose={() => setHistoryOpen(false)}
      />
      <IlCashHistoryModal
        key={`${ilHistoryOpen ? "open" : "closed"}-${ilHistoryCurrency}-${ilHistoryToWeek}-${ilHistorySource}`}
        open={ilHistoryOpen}
        currency={ilHistoryCurrency}
        workCountry={workCountry}
        reloadToken={reloadToken}
        canExport={caps.canExport}
        initialToWeek={ilHistoryToWeek}
        initialSource={ilHistorySource}
        onClose={() => setIlHistoryOpen(false)}
      />
      {fxBuy && (range || workPair.length) ? (
        <FxPurchaseDialog
          row={workPair.find((item) => item.week === fxBuy.week) ?? range?.weeks.find((item) => item.week === fxBuy.week) ?? null}
          side={fxBuy.side}
          country={fxBuy.country}
          ils={fxIls}
          rate={fxRate}
          date={fxDate}
          setIls={setFxIls}
          setRate={setFxRate}
          setDate={setFxDate}
          availableFxUsd={fxAvailableUsd(workPair.find((item) => item.week === fxBuy.week) ?? range?.weeks.find((item) => item.week === fxBuy.week) ?? null, fxBuy.side)}
          saving={saving != null || workSaving}
          error={messageError ? message : ""}
          onClose={() => setFxBuy(null)}
          onSave={() => {
            const row = workPair.find((item) => item.week === fxBuy.week) ?? range?.weeks.find((item) => item.week === fxBuy.week);
            if (!row) return;
            const side = fxBuy.side;
            const quote =
              side === "PS"
                ? psFxPurchaseQuote({
                    availableIls: row.books.PS_ILS.closing,
                    availableUsd: row.books.PS_USD.closing,
                    ilsAmount: positive(fxIls) ?? 0,
                    rate: parseWorkRate(fxRate),
                  })
                : null;
            void saveSide(side, row, {
              ...EMPTY_FORM,
              fxIls,
              fxRate,
            }).then((ok) => {
              if (!ok) return;
              if (side === "PS" && quote && workWeek === row.week) {
                const nextBank = proposedPsBankTransferIls(row.work.ps.transferIls, quote.ilsAfter);
                setWorkPs((current) => ({ ...current, transferIls: amountText(nextBank) }));
              }
              setFxBuy(null);
              setFxIls("");
              setFxRate("");
              if (workWeek && workCountry) {
                void loadCashWorkspacePairAction(workWeek, workCountry).then((pair) => {
                  if (pair.ok) setWorkPair(pair.data.weeks);
                });
              }
            });
          }}
        />
      ) : null}
      {pickOpen ? (
        <div className="scf-dialog" role="dialog" aria-label="בחירת שבוע למסך עבודה" onKeyDown={(event) => event.key === "Escape" && setPickOpen(false)}>
          <form
            className="scf-fx"
            onSubmit={(event) => {
              event.preventDefault();
              openWork(pickedWeek);
            }}
          >
            <h2>מסך עבודה</h2>
            <p>השבוע הפעיל אינו בטווח שנבחר. בחרו שבוע מתוך הטווח.</p>
            <label>
              שבוע
              <select value={pickedWeek} onChange={(event) => setPickedWeek(event.target.value)}>
                {(range?.weeks ?? []).map((row) => (
                  <option key={row.week} value={row.week}>
                    {row.week}
                  </option>
                ))}
              </select>
            </label>
            <div className="scf-fx__actions">
              <button type="submit" className="scf-btn scf-btn--save">
                פתיחה
              </button>
              <button type="button" className="scf-btn" onClick={() => setPickOpen(false)}>
                סגור
              </button>
            </div>
          </form>
        </div>
      ) : null}
      {workWeek && (workPair.find((item) => item.week === workWeek) || range?.weeks.find((item) => item.week === workWeek)) ? (
        <CashflowWorkspaceDialog
          current={(workPair.find((item) => item.week === workWeek) ?? range?.weeks.find((item) => item.week === workWeek))!}
          previous={workPair.find((item) => item.week !== workWeek) ?? null}
          form={workspaceForm}
          previousForm={previousWorkspaceForm}
          saving={saving != null || workSaving}
          saveError={workSaveError}
          saveOk={workSaveOk}
          confirm={workConfirm}
          cancelConfirm={workCancel}
          onChange={setWorkspaceForm}
          onPreviousChange={setPreviousWorkspaceForm}
          onClose={closeWork}
          onSave={() => void saveWork()}
          onCancel={() => void cancelWork()}
          onFx={(week, side) => {
            if (!workCountry) {
              setMessage("יש לבחור מדינה תקינה לפני פעולה פיננסית");
              setMessageError(true);
              return;
            }
            fxCountryRef.current = workCountry;
            setFxBuy({ week, side, country: workCountry });
            setFxIls("");
            setFxRate("");
            setFxDate(new Date().toISOString().slice(0, 10));
            setMessage("");
          }}
        />
      ) : null}
    </div>
  );
}

function FxPurchaseDialog({
  row,
  side,
  country,
  ils,
  rate,
  date,
  setIls,
  setRate,
  setDate,
  availableFxUsd,
  saving,
  error,
  onClose,
  onSave,
}: {
  row: SimpleCashFlowSnapshot | null;
  side: Side;
  country: WorkCountryCode;
  ils: string;
  rate: string;
  date: string;
  setIls: (value: string) => void;
  setRate: (value: string) => void;
  setDate: (value: string) => void;
  availableFxUsd: number;
  saving: boolean;
  error: string;
  onClose: () => void;
  onSave: () => void;
}) {
  if (!row) return null;
  const availableIls = side === "IL" ? row.books.IL_ILS.closing : row.books.PS_ILS.closing;
  const availableUsd = side === "IL" ? row.books.IL_USD.closing : row.books.PS_USD.closing;
  const psQuote =
    side === "PS"
      ? psFxPurchaseQuote({
          availableIls,
          availableUsd,
          ilsAmount: positive(ils) ?? 0,
          rate: parseWorkRate(rate),
        })
      : null;
  const ilQuote =
    side === "IL"
      ? psFxPurchaseQuote({
          availableIls,
          availableUsd,
          ilsAmount: positive(ils) ?? 0,
          rate: parseWorkRate(rate),
        })
      : null;
  const ilsAfter = psQuote?.ilsAfter ?? ilQuote?.ilsAfter ?? availableIls;
  const purchasedUsd = psQuote?.purchasedUsd ?? ilQuote?.purchasedUsd ?? 0;
  const nextAvailableFxUsd = roundMoney(availableFxUsd + purchasedUsd);
  return (
    <div
      className="scf-dialog scf-dialog--front"
      role="dialog"
      aria-label={`רכישת מט״ח ${side} ${row.week}`}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <form
        className="scf-fx"
        onSubmit={(event) => {
          event.preventDefault();
          if (!saving) onSave();
        }}
      >
        <h2>רכישת מט״ח {side}</h2>
        <p>מדינה: {workEnvironmentLabelHe(country)}</p>
        <label>
          סכום שקלים לרכישה
          <input autoFocus inputMode="decimal" value={ils} onChange={(event) => setIls(event.target.value)} disabled={saving} />
        </label>
        <label>
          שער דולר לרכישה
          <input inputMode="decimal" value={rate} onChange={(event) => setRate(event.target.value)} disabled={saving} />
        </label>
        <p>דולר שנרכש: {purchasedUsd > 0 ? money(purchasedUsd, "USD") : "—"}</p>
        <label>
          תאריך
          <input type="date" value={date} onChange={(event) => setDate(event.target.value)} disabled={saving} />
        </label>
        {ilsAfter < 0 ? <p className="scf-fx__note">הרכישה תגדיל את יתרת החובה בקופה</p> : null}
        {error ? <p className="is-debt">{error}</p> : null}
        <div className="scf-fx__actions">
          <button type="submit" className="scf-btn scf-btn--save" disabled={saving}>
            שמור
          </button>
          <button type="button" className="scf-btn" onClick={onClose} disabled={saving}>
            ביטול
          </button>
        </div>
      </form>
    </div>
  );
}

function WorkDialog({
  week,
  row,
  ps,
  il,
  setPs,
  setIl,
  psTurkeyEdited,
  ilTurkeyEdited,
  psFxEdited,
  ilFxEdited,
  setPsTurkeyEdited,
  setIlTurkeyEdited,
  setPsFxEdited,
  setIlFxEdited,
  turkeySyncHold,
  saving,
  confirm,
  cancelConfirm,
  saveError,
  saveOk,
  onClose,
  onSave,
  onCancel,
  onOpen,
  onFx,
  ilFxPreview,
  psFxPreview,
}: {
  week: string;
  row: SimpleCashFlowSnapshot | null;
  ps: FormState;
  il: FormState;
  setPs: (next: FormState) => void;
  setIl: (next: FormState) => void;
  psTurkeyEdited: boolean;
  ilTurkeyEdited: boolean;
  psFxEdited: boolean;
  ilFxEdited: boolean;
  setPsTurkeyEdited: (next: boolean) => void;
  setIlTurkeyEdited: (next: boolean) => void;
  setPsFxEdited: (next: boolean) => void;
  setIlFxEdited: (next: boolean) => void;
  turkeySyncHold: boolean;
  saving: boolean;
  confirm: boolean;
  cancelConfirm: boolean;
  saveError: string;
  saveOk: string;
  onClose: () => void;
  onSave: () => void;
  onCancel: () => void;
  onOpen: (side: Side, field: string) => void;
  onFx: (side: Side) => void;
  ilFxPreview?: { ils: number; usd: number } | null;
  psFxPreview?: { ils: number; usd: number } | null;
}) {
  const rangeLabel = weekRangeLabel(week);
  const sameWeek = row?.week === week;
  const available = row ? availableBeforeWork(row.books, row.work) : null;
  const ilDraft = {
    ...draftFromForm(il, "IL"),
    fxTrackedUsd: row?.work.il.fxTrackedUsd,
    assignedTrackedFxUsd: row?.work.il.assignedTrackedFxUsd,
    fxSavedToCashUsd: row?.work.il.fxSavedToCashUsd,
  };
  const psDraft = draftFromForm(ps, "PS");
  const previewIl =
    ilFxPreview && (ilFxPreview.ils > 0 || ilFxPreview.usd > 0)
      ? {
          ...ilDraft,
          fxIls: roundMoney(ilDraft.fxIls + ilFxPreview.ils),
          fxUsd: roundMoney(ilDraft.fxUsd + ilFxPreview.usd),
        }
      : ilDraft;
  const previewPs =
    psFxPreview && (psFxPreview.ils > 0 || psFxPreview.usd > 0)
      ? {
          ...psDraft,
          fxIls: roundMoney(psDraft.fxIls + psFxPreview.ils),
          fxUsd: roundMoney(psDraft.fxUsd + psFxPreview.usd),
        }
      : psDraft;
  const psAssigned = {
    assignedFxUsd: row?.work.ps.assignedFxUsd ?? 0,
    assignedCommissionUsd: row?.work.ps.assignedCommissionUsd ?? 0,
    commissionInTurkey: row?.work.ps.commissionInTurkey ?? false,
  };
  const ilAssigned = {
    assignedFxUsd: row?.work.il.assignedFxUsd ?? 0,
    assignedCommissionUsd: row?.work.il.assignedCommissionUsd ?? 0,
    commissionInTurkey: row?.work.il.commissionInTurkey ?? false,
  };
  const psPendingFx = row ? pendingFxUsd({ ...previewPs, assignedFxUsd: psAssigned.assignedFxUsd }, "PS") : 0;
  const psAutoTurkey = row
    ? suggestedTurkeyUsd(
        {
          ...previewPs,
          turkeyUsdManual: false,
          fxTransferUsdManual: psFxEdited,
          ...psAssigned,
        },
        "PS",
      )
    : 0;
  useEffect(() => {
    if (!row || turkeySyncHold) return;
    const nextPsFx = psFxEdited ? ps.fxTransferUsd : amountText(psPendingFx);
    const nextPsTurkey = psTurkeyEdited ? ps.turkeyUsd : amountText(psAutoTurkey);
    if (ps.fxTransferUsd !== nextPsFx || ps.turkeyUsd !== nextPsTurkey) {
      setPs({ ...ps, fxTransferUsd: nextPsFx, turkeyUsd: nextPsTurkey });
    }
    const nextIlTurkey = amountText(parseWorkAmount(il.fromUsd));
    if (il.turkeyUsd !== nextIlTurkey) {
      setIl({ ...il, turkeyUsd: nextIlTurkey });
    }
  }, [
    row,
    turkeySyncHold,
    psTurkeyEdited,
    psFxEdited,
    psAutoTurkey,
    psPendingFx,
    ps,
    il,
    setPs,
    setIl,
  ]);
  const plan =
    available &&
    planWorkScreen({
      psAvailable: available.ps,
      ilAvailable: available.il,
      ps: {
        ...previewPs,
        fxTransferUsdManual: psFxEdited || previewPs.fxTransferUsdManual,
        ...psAssigned,
      },
      il: {
        ...previewIl,
        fxTransferUsdManual: ilFxEdited || previewIl.fxTransferUsdManual,
        ...ilAssigned,
      },
    });
  const psToIlRemainder = row ? roundMoney(Math.max(0, row.activity.bankIls - row.work.ps.transferIls)) : 0;
  const ilBreakdown = row
    ? ilIlsBankBreakdown(row.receipts, roundMoney(parseWorkAmount(ps.transferIls) + psToIlRemainder))
    : null;
  const turkeyRemaining = row?.turkeySettlement ?? null;
  const turkeyRemainingTone = turkeyRemaining ? balanceToneFromTurkeyDue(turkeyRemaining.balanceUsd) : "balanced";
  return (
    <div
      className="scf-dialog"
      role="dialog"
      aria-label={`מסך עבודה ${week}`}
      data-work-week={week}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
    >
      <div className="scf-work">
        <header className="scf-work__head">
          <h2>מסך עבודה — {week}</h2>
          <span>{sameWeek && rangeLabel ? rangeLabel : "השבוע אינו בטווח שנבחר"}</span>
          <button type="button" className="scf-btn" onClick={onClose} disabled={saving}>
            סגירה
          </button>
        </header>
        {sameWeek && row && available && plan ? (
          <>
            <div className="scf-work__body">
            <div className="scf-work__sides">
              <WorkSide
                title="PS"
                tone="ps"
                balances={[
                  ["psUsdBook", "יתרת דולר זמינה", money(plan.ps.usdAfter, "USD"), plan.ps.usdAfter, plan.ps.usdAfter !== row.books.PS_USD.closing],
                  ["psIlsBook", "יתרת שקל זמינה", money(plan.ps.ilsAfter, "ILS"), plan.ps.ilsAfter, plan.ps.ilsAfter !== row.books.PS_ILS.closing],
                ]}
                onBalance={(field) => onOpen("PS", field)}
              >
                <CalcRow label="התקבל PS בדולר" value={money(row.receipts.receivedUsd, "USD")} />
                <CalcRow label="התקבל PS בשקל" value={money(row.receipts.receivedCashIls, "ILS")} />
                {row.books.PS_USD.opening !== 0 ? <CalcRow label="יתרת פתיחה בדולר" value={money(row.books.PS_USD.opening, "USD")} debt={row.books.PS_USD.opening < 0} /> : null}
                {row.books.PS_ILS.opening !== 0 ? <CalcRow label="יתרת פתיחה בשקל" value={money(row.books.PS_ILS.opening, "ILS")} debt={row.books.PS_ILS.opening < 0} /> : null}
                <Field label="דולר שיצא מקופת PS" value={ps.fromUsd} disabled={saving} onChange={(v) => setPs({ ...ps, fromUsd: v })} onOpen={() => onOpen("PS", "cashUsd")} />
                <button type="button" className="scf-btn scf-fx-btn" disabled={saving} onClick={() => onFx("PS")}>
                  רכישת מט״ח PS
                </button>
                <CalcRow label="רכישות מט״ח זמינות בדולר" value={money(psPendingFx, "USD")} />
                <Field
                  label="כמה להעביר מרכישת מט״ח?"
                  value={ps.fxTransferUsd}
                  disabled={saving}
                  onChange={(v) => {
                    setPsFxEdited(true);
                    setPs({ ...ps, fxTransferUsd: v });
                  }}
                />
                <Field label="עמלה PS בדולר" value={ps.commissionUsd} disabled={saving} onChange={(v) => setPs({ ...ps, commissionUsd: v })} onOpen={() => onOpen("PS", "commission")} />
                {row.work.ps.assignedCommissionUsd > 0 ? (
                  <CalcRow label="עמלה שכבר נוכתה מהעברות קודמות" value={money(row.work.ps.assignedCommissionUsd, "USD")} />
                ) : null}
                <CalcRow
                  label="עמלה לניכוי מההעברה הנוכחית"
                  value={money(pendingCommissionUsd({ ...previewPs, ...psAssigned }, "PS"), "USD")}
                />
                <Field label="העברה לבנק בשקלים" value={ps.transferIls} disabled={saving} onChange={(v) => setPs({ ...ps, transferIls: v })} onOpen={() => onOpen("PS", "bank")} />
                <Field
                  label="סה״כ העברה לטורקיה בדולר"
                  value={ps.turkeyUsd}
                  disabled={saving}
                  onChange={(v) => {
                    setPsTurkeyEdited(true);
                    const aligned = alignTurkeySources(
                      parseWorkAmount(v),
                      selectedFxUsd({ ...previewPs, ...psAssigned, fxTransferUsd: parseWorkAmount(ps.fxTransferUsd), fxTransferUsdManual: true }, "PS"),
                      psPendingFx,
                      pendingCommissionUsd({ ...previewPs, ...psAssigned }, "PS"),
                      psAssigned.commissionInTurkey,
                    );
                    setPs({
                      ...ps,
                      turkeyUsd: v,
                      fromUsd: amountText(aligned.fromUsd),
                      fxTransferUsd: amountText(aligned.fxTransferUsd),
                    });
                    if (aligned.fxTransferUsd !== parseWorkAmount(ps.fxTransferUsd)) setPsFxEdited(true);
                  }}
                  onOpen={() => onOpen("PS", "turkey")}
                />
              </WorkSide>
              <WorkSide
                title="IL"
                tone="il"
                balances={[
                  ["ilUsdBook", "יתרת דולר זמינה", money(plan.il.usdAfter, "USD"), plan.il.usdAfter, plan.il.usdAfter !== row.books.IL_USD.closing],
                  ["ilIlsBook", "יתרת שקל זמינה", money(plan.il.ilsAfter, "ILS"), plan.il.ilsAfter, plan.il.ilsAfter !== row.books.IL_ILS.closing],
                ]}
                onBalance={(field) => onOpen("IL", field)}
              >
                <CalcRow label="העברות בנקאיות בדולר" value={money(row.receipts.transfer.usd, "USD")} onOpen={() => onOpen("IL", "transfer")} />
                {ilBreakdown ? (
                  <>
                    <CalcRow label="העברות בנקאיות בשקל" value={money(ilBreakdown.bankIls, "ILS")} onOpen={() => onOpen("IL", "ilIlsBank")} />
                    <CalcRow label="אשראי בשקל" value={money(ilBreakdown.creditIls, "ILS")} onOpen={() => onOpen("IL", "ilIlsCredit")} />
                    <CalcRow label="צ'קים בשקל" value={money(ilBreakdown.checksIls, "ILS")} onOpen={() => onOpen("IL", "ilIlsChecks")} />
                  </>
                ) : null}
                {row.activity.psToIlUsd !== 0 ? <CalcRow label="דולרים שהועברו מ-PS ל-IL" value={money(row.activity.psToIlUsd, "USD")} /> : null}
                {row.books.IL_USD.opening !== 0 ? <CalcRow label="יתרת פתיחה בדולר" value={money(row.books.IL_USD.opening, "USD")} debt={row.books.IL_USD.opening < 0} /> : null}
                {row.books.IL_ILS.opening !== 0 ? <CalcRow label="יתרת פתיחה בשקל" value={money(row.books.IL_ILS.opening, "ILS")} debt={row.books.IL_ILS.opening < 0} /> : null}
                <button type="button" className="scf-btn scf-fx-btn" disabled={saving} onClick={() => onFx("IL")}>
                  רכישת מט״ח IL
                </button>
                <Field
                  label="עמלת בנק IL בשקלים (₪)"
                  value={il.commissionIls}
                  disabled={saving}
                  onChange={(v) => setIl({ ...il, commissionIls: v, commissionDirection: "OUT" })}
                  onOpen={() => onOpen("IL", "commission")}
                />
                <Field
                  label="דולר שיצא מקופת IL"
                  value={il.fromUsd}
                  disabled={saving}
                  onChange={(v) => setIl({ ...il, fromUsd: v, turkeyUsd: v })}
                  onOpen={() => onOpen("IL", "turkey")}
                />
                <CalcRow label="העברה לטורקיה IL בדולר" value={money(parseWorkAmount(il.fromUsd), "USD")} onOpen={() => onOpen("IL", "turkey")} />
              </WorkSide>
            </div>
            <div className="scf-work__turkey">
              <CalcRow label="סה״כ הזמנות" value={money(turkeyRemaining?.ordersUsd ?? row.ordersUsd, "USD")} />
              <CalcRow label="העברות שמורות לטורקיה PS" value={money(row.work.ps.savedTurkeyUsd, "USD")} />
              <CalcRow label="העברות שמורות לטורקיה IL" value={money(row.work.il.savedTurkeyUsd, "USD")} />
              <CalcRow
                label="סה״כ הועבר לטורקיה עד כה"
                value={money(roundMoney(row.work.ps.savedTurkeyUsd + row.work.il.savedTurkeyUsd), "USD")}
              />
              <CalcRow label="העברה נוכחית לטורקיה PS" value={money(plan.turkeyPs, "USD")} />
              <CalcRow label="העברה נוכחית לטורקיה IL" value={money(plan.turkeyIl, "USD")} />
              <CalcRow label="סה״כ העברה נוכחית לטורקיה" value={money(plan.turkeyTotal, "USD")} />
              {turkeyRemaining ? (
                <CalcRow
                  label={`יתרה לטורקיה · ${turkeyRemainingStatus(turkeyRemaining)}`}
                  value={turkeyRemainingAmount(turkeyRemaining)}
                  tone={turkeyRemainingTone}
                />
              ) : null}
            </div>
            {confirm ? (
              <div className="scf-work__confirm" role="status">
                <strong>אישור לפני שמירה</strong>
                <ConfirmPreviewTable
                  rows={[
                    { label: "קופת PS בדולר", before: money(available.ps.usd, "USD"), movement: money(roundMoney(plan.ps.usdAfter - available.ps.usd), "USD"), after: money(plan.ps.usdAfter, "USD"), debt: plan.ps.usdAfter < 0 },
                    { label: "קופת PS בשקל", before: money(available.ps.ils, "ILS"), movement: money(roundMoney(plan.ps.ilsAfter - available.ps.ils), "ILS"), after: money(plan.ps.ilsAfter, "ILS"), debt: plan.ps.ilsAfter < 0 },
                    { label: "קופת IL בדולר", before: money(available.il.usd, "USD"), movement: money(roundMoney(plan.il.usdAfter - available.il.usd), "USD"), after: money(plan.il.usdAfter, "USD"), debt: plan.il.usdAfter < 0 },
                    { label: "קופת IL בשקל", before: money(available.il.ils, "ILS"), movement: money(roundMoney(plan.il.ilsAfter - available.il.ils), "ILS"), after: money(plan.il.ilsAfter, "ILS"), debt: plan.il.ilsAfter < 0 },
                    { label: "העברה לטורקיה PS", before: money(row.work.ps.savedTurkeyUsd, "USD"), movement: money(plan.turkeyPs, "USD"), after: money(roundMoney(row.work.ps.savedTurkeyUsd + plan.turkeyPs), "USD") },
                    { label: "העברה לטורקיה IL", before: money(row.work.il.savedTurkeyUsd, "USD"), movement: money(plan.turkeyIl, "USD"), after: money(roundMoney(row.work.il.savedTurkeyUsd + plan.turkeyIl), "USD") },
                    { label: "עמלת PS בדולר", before: money(row.work.ps.commissionUsd, "USD"), movement: money(pendingCommissionUsd({ ...previewPs, ...psAssigned }, "PS"), "USD"), after: money(plan.ps.commissionUsd, "USD") },
                    { label: "עמלת בנק IL בשקלים", before: money(row.work.il.commissionIls, "ILS"), movement: money(roundMoney(plan.il.commissionIls - row.work.il.commissionIls), "ILS"), after: money(plan.il.commissionIls, "ILS") },
                    { label: "העברה לבנק", before: money(row.work.ps.transferIls, "ILS"), movement: money(roundMoney(parseWorkAmount(ps.transferIls) - row.work.ps.transferIls), "ILS"), after: money(parseWorkAmount(ps.transferIls), "ILS") },
                  ]}
                />
              </div>
            ) : null}
            {cancelConfirm ? (
              <div className="scf-work__confirm" role="status">
                <strong>ביטול פעולות השבוע</strong>
                <p>הביטול יחזיר את יתרות PS ו-IL ואת ההעברות לטורקיה של מסך העבודה.</p>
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
                {hasSavedWork(row.work) ? (
                  <button type="button" className="scf-btn" disabled={saving} onClick={onCancel}>
                    {cancelConfirm ? "אשר ביטול" : "ביטול פעולות"}
                  </button>
                ) : (
                  <button type="button" className="scf-btn" disabled={saving} onClick={onCancel}>
                    ביטול פעולות
                  </button>
                )}
                <button type="button" className="scf-btn" onClick={onClose} disabled={saving}>
                  סגור
                </button>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}

function WorkSide({
  title,
  tone,
  purchased,
  balances,
  onBalance,
  children,
}: {
  title: string;
  tone: "ps" | "il";
  purchased?: string;
  balances: Array<[string, string, string, number, boolean?]>;
  onBalance: (field: string) => void;
  children: ReactNode;
}) {
  return (
    <article className={`scf-card scf-card--${tone}${tone === "ps" ? " scf-card--ps-compact" : ""}`}>
      <h2>{title}</h2>
      <div className="scf-work__balances">
        {balances.map(([field, label, value, amount, expected]) => (
          <button key={field} type="button" className={expected ? "is-expected" : undefined} onClick={() => onBalance(field)}>
            <span>
              {label}
              {expected ? " · צפוי לפני שמירה" : ""}
              {field.startsWith("il") ? <i className="scf-history-icon" aria-hidden="true"> היסטוריה</i> : null}
            </span>
            <strong className={balanceClass(amount)}>{value}</strong>
          </button>
        ))}
      </div>
      <div className="scf-work__fields">{children}</div>
      {purchased ? <CalcRow label="דולר שנרכש השבוע" value={purchased} /> : null}
    </article>
  );
}

function CalcRow({
  label,
  value,
  debt,
  tone,
  onOpen,
}: {
  label: string;
  value: string;
  debt?: boolean;
  tone?: "debt" | "credit" | "balanced";
  onOpen?: () => void;
}) {
  return (
    <div className="scf-field scf-field--calc">
      {onOpen ? (
        <button type="button" className="scf-hit scf-hit--label" onClick={onOpen}>
          {label}
        </button>
      ) : (
        <span>{label}</span>
      )}
      <strong className={tone ? `is-${tone}` : debt ? "is-debt" : ""}>{value}</strong>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  onOpen,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onOpen?: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="scf-field">
      {onOpen ? (
        <button type="button" className="scf-hit scf-hit--label" onClick={onOpen}>
          {label}
        </button>
      ) : (
        <label>{label}</label>
      )}
      <input inputMode="decimal" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function KpiCard({
  tone,
  title,
  value,
  history,
  onOpen,
}: {
  tone: "orders" | "usd" | "ils" | "bank" | "ps" | "il" | "turkey" | "credit" | "turkey-balanced" | "debt";
  title: string;
  value: string;
  history?: boolean;
  onOpen: () => void;
}) {
  return (
    <article className={`scf-kpi scf-kpi--${tone}`}>
      <button type="button" className="scf-hit" onClick={onOpen}>
        <span>
          {title}
          {history ? <i className="scf-history-icon" aria-hidden="true"> היסטוריה</i> : null}
        </span>
        <strong>{value}</strong>
      </button>
    </article>
  );
}

function balanceClass(amount: number): string {
  if (amount < -0.005) return "is-debt";
  if (amount > 0.005) return "is-credit";
  return "is-balanced";
}

function saveExpense(
  data: SimpleCashFlowSnapshot,
  currency: "USD" | "ILS",
  amount: number,
  paymentMethod: "CASH" | "BANK_TRANSFER",
  notes: string,
  expectedRevision: string,
  workCountry: string,
) {
  return saveSimpleCashMovementAction({
    week: data.week,
    expectedRevision,
    amount,
    currency,
    paymentMethod,
    notes,
    dateYmd: data.weekStartYmd,
    workCountry,
  });
}

function weekOptions(selected: string): string[] {
  const selectedN = parseAhWeekNumber(selected) ?? 1;
  const activeN = parseAhWeekNumber(ACTIVE_WORK_WEEK_CODE) ?? 1;
  const last = Math.max(selectedN, activeN) + 8;
  const codes: string[] = [];
  for (let n = 1; n <= last; n += 1) codes.push(toAhWeekCode(n));
  return codes;
}

function positive(raw: string): number | null {
  const n = Number(raw.replace(",", ".").trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  return n;
}

function bookKpiTone(
  amount: number | undefined,
  fallback: "ps" | "il" | "bank",
  ready: boolean,
): "ps" | "il" | "bank" | "debt" | "turkey-balanced" {
  if (!ready || amount == null) return fallback;
  if (amount < -0.005) return "debt";
  if (Math.abs(amount) <= 0.005) return "turkey-balanced";
  return fallback;
}

function turkeyCardText(settlement: TurkeySettlement): string {
  const tone = turkeySettlementTone(settlement.balanceUsd);
  if (tone === "credit") return `יתרת זכות לטורקיה — ${money(-settlement.balanceUsd, "USD")}`;
  if (tone === "done") return `ההעברות הושלמו — ${money(0, "USD")}`;
  return `נותר להעביר לטורקיה — ${money(settlement.balanceUsd, "USD")}`;
}

function ConfirmPreviewTable({
  rows,
}: {
  rows: Array<{ label: string; before: string; movement: string; after: string; debt?: boolean }>;
}) {
  return (
    <table className="scf-work__confirm-table">
      <thead>
        <tr>
          <th>פריט</th>
          <th>יתרה לפני</th>
          <th>סכום התנועה</th>
          <th>יתרה צפויה אחרי</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.label}>
            <th scope="row">{row.label}</th>
            <td>{row.before}</td>
            <td>{row.movement}</td>
            <td className={row.debt ? "is-debt" : undefined}>{row.after}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function turkeyRemainingStatus(settlement: TurkeySettlement): string {
  const tone = turkeySettlementTone(settlement.balanceUsd);
  if (tone === "credit") return "יתרת זכות";
  if (tone === "done") return "הושלם";
  return "נותר להעביר";
}

function turkeyRemainingAmount(settlement: TurkeySettlement): string {
  const tone = turkeySettlementTone(settlement.balanceUsd);
  if (tone === "credit") return money(-settlement.balanceUsd, "USD");
  if (tone === "done") return money(0, "USD");
  return money(settlement.balanceUsd, "USD");
}

function money(n: number, currency: "USD" | "ILS"): string {
  const formatted = new Intl.NumberFormat("he-IL", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
  return currency === "USD" ? `$${formatted}` : `₪${formatted}`;
}

function formDirty(form: FormState): boolean {
  return Object.values(form).some((value) => value.trim() !== "");
}

function proposePsBankTransfer(form: FormState, row: SimpleCashFlowSnapshot): FormState {
  if (parseWorkAmount(form.transferIls) > 0) return form;
  if (!(row.work.ps.fxIls > 0) || !(row.books.PS_ILS.closing > 0.005)) return form;
  return { ...form, transferIls: amountText(row.books.PS_ILS.closing) };
}

function fxAvailableUsd(row: SimpleCashFlowSnapshot | null, side: Side): number {
  if (!row) return 0;
  return side === "PS" ? row.work.ps.pendingTurkeyUsd : row.work.il.pendingTurkeyUsd;
}

function applySavedFxFields(form: FormState, saved: FormState): FormState {
  if (form.fxUsd === saved.fxUsd && form.fxIls === saved.fxIls && form.fxRate === saved.fxRate) return form;
  return { ...form, fxUsd: saved.fxUsd, fxIls: saved.fxIls, fxRate: saved.fxRate, fxTransferUsd: saved.fxTransferUsd };
}

function applySavedFxToBaseline(baseline: string, savedPs: FormState, savedIl: FormState): string {
  if (!baseline) return baseline;
  try {
    const parsed = JSON.parse(baseline) as { ps: FormState; il: FormState };
    const nextPs = applySavedFxFields(parsed.ps, savedPs);
    const nextIl = applySavedFxFields(parsed.il, savedIl);
    if (nextPs === parsed.ps && nextIl === parsed.il) return baseline;
    return JSON.stringify({ ps: nextPs, il: nextIl });
  } catch {
    return baseline;
  }
}

function formFromDraft(draft: WorkSideDraft, side: Side): FormState {
  return {
    fromUsd: amountText(draft.fromUsd),
    fxUsd: amountText(draft.fxUsd),
    fxIls: amountText(draft.fxIls),
    fxRate: draft.fxRate > 0 ? String(draft.fxRate) : "",
    commissionUsd: amountText(draft.commissionUsd),
    commissionIls: amountText(draft.commissionIls),
    commissionDirection: draft.commissionDirection === "IN" ? "IN" : "OUT",
    turkeyUsd:
      side === "IL"
        ? amountText(draft.fromUsd)
        : amountText(suggestedTurkeyUsd({ ...draft, fromUsd: 0, turkeyUsdManual: false }, side)),
    fxTransferUsd: amountText(pendingFxUsd(draft, side)),
    fxToCashUsd: "",
    transferUsd: amountText(draft.transferUsd),
    transferIls: amountText(draft.transferIls),
    cashOutUsd: amountText(draft.cashOutUsd),
    cashOutIls: amountText(draft.cashOutIls),
  };
}

function draftFromForm(form: FormState, side: Side = "IL"): WorkSideDraft {
  const fxIls = parseWorkAmount(form.fxIls);
  const enteredUsd = parseWorkAmount(form.fxUsd);
  const enteredRate = parseWorkRate(form.fxRate);
  const fxUsd =
    enteredUsd > 0
      ? enteredUsd
      : purchasedUsdFromIls(fxIls, enteredRate);
  return {
    fromUsd: parseWorkAmount(form.fromUsd),
    fxUsd,
    fxIls,
    fxRate: enteredRate > 0 ? enteredRate : fxUsd > 0 && fxIls > 0 ? purchaseRateFromAmounts(fxUsd, fxIls) : enteredRate,
    commissionUsd: side === "IL" ? 0 : parseWorkAmount(form.commissionUsd),
    commissionIls: parseWorkAmount(form.commissionIls),
    commissionDirection: form.commissionDirection === "IN" ? "IN" : "OUT",
    turkeyUsd: side === "IL" ? parseWorkAmount(form.fromUsd) : parseWorkAmount(form.turkeyUsd),
    turkeyUsdManual: side !== "IL",
    fxTransferUsd: parseWorkAmount(form.fxTransferUsd),
    fxTransferUsdManual: true,
    fxToCashUsd: parseWorkAmount(form.fxToCashUsd),
    transferUsd: parseWorkAmount(form.transferUsd),
    transferIls: parseWorkAmount(form.transferIls),
    cashOutUsd: parseWorkAmount(form.cashOutUsd),
    cashOutIls: parseWorkAmount(form.cashOutIls),
    commissionInTurkey: false,
    assignedFxUsd: 0,
    assignedCommissionUsd: 0,
  };
}

function formKey(ps: FormState, il: FormState): string {
  return JSON.stringify({ ps, il });
}

function weekRangeLabel(code: string): string {
  const range = getAhWeekRange(code);
  if (!range) return "";
  return `${range.from} – ${range.to}`;
}

function weekYear(code: string): number | null {
  const range = getAhWeekRange(code);
  if (!range) return null;
  return Number(range.from.slice(0, 4));
}

function yearOptions(selected: string): number[] {
  const max = Math.max(parseAhWeekNumber(selected) ?? 1, parseAhWeekNumber(ACTIVE_WORK_WEEK_CODE) ?? 1) + 8;
  const years = new Set<number>();
  for (let n = 1; n <= max; n += 1) {
    const year = weekYear(toAhWeekCode(n));
    if (year) years.add(year);
  }
  return [...years];
}

function classicDrill(row: SimpleCashFlowSnapshot, key: string): DrillStackItem | null {
  const weeks = [row.week];
  if (key === "week" || key === "date") return { mode: "week", week: row.week };
  if (key === "orders") return { mode: "detail", kind: "orders", weeks, expected: row.ordersUsd };
  if (key === "usd") return { mode: "detail", kind: "receivedUsd", weeks, expected: row.receipts.receivedUsd };
  if (key === "ils") return { mode: "detail", kind: "receivedIls", weeks, expectedIls: row.receipts.receivedCashIls };
  if (key === "trUsd") return { mode: "detail", kind: "transfer", weeks, currency: "USD", expected: row.receipts.transfer.usd };
  if (key === "trIls") return { mode: "detail", kind: "transfer", weeks, currency: "ILS", expectedIls: row.receipts.transfer.ils };
  if (key === "crIls") return { mode: "detail", kind: "credit", weeks, currency: "ILS", expectedIls: row.receipts.credit.ils };
  if (key === "ckIls") return { mode: "detail", kind: "checks", weeks, currency: "ILS", expectedIls: row.receipts.checks.ils };
  if (key === "psUsd") return { mode: "detail", kind: "cashOut", weeks, track: "PS", currency: "USD", expected: row.activity.psUsdOut };
  if (key === "psIls") return { mode: "detail", kind: "cashOut", weeks, track: "PS", currency: "ILS", expected: row.activity.psIlsOut };
  if (key === "psFxIls" || key === "psFxUsd" || key === "psRate") {
    return { mode: "detail", kind: "fx", weeks, track: "PS", expected: row.fxPurchasedUsd.PS };
  }
  if (key === "psComUsd") return { mode: "detail", kind: "commission", weeks, track: "PS", currency: "USD", expected: row.activity.psCommissionUsd };
  if (key === "psComIls") return { mode: "detail", kind: "commission", weeks, track: "PS", currency: "ILS", expected: row.activity.psCommissionIls };
  if (key === "psTr") return { mode: "detail", kind: "turkey", weeks, track: "PS", currency: "USD", expected: row.activity.turkeyOutUsd.PS };
  if (key === "psMoveUsd") return { mode: "detail", kind: "psUsdTransfer", weeks, expected: psUsdTransferUsd(row.activity) };
  if (key === "psBank") return { mode: "detail", kind: "bank", weeks, track: "PS", currency: "ILS", expected: row.activity.bankIls };
  if (key === "ilFxIls" || key === "ilFxUsd" || key === "ilRate") {
    return { mode: "detail", kind: "fx", weeks, track: "IL", expected: row.fxPurchasedUsd.IL };
  }
  if (key === "ilComUsd") return { mode: "detail", kind: "commission", weeks, track: "IL", currency: "USD", expected: row.activity.ilCommissionUsd };
  if (key === "ilComIls") return { mode: "detail", kind: "commission", weeks, track: "IL", currency: "ILS", expected: row.activity.ilCommissionIls };
  if (key === "ilTrUsd") return { mode: "detail", kind: "turkey", weeks, track: "IL", currency: "USD", expected: row.activity.turkeyOutUsd.IL };
  if (key === "ilTrIls") return { mode: "detail", kind: "turkey", weeks, track: "IL", currency: "ILS", expected: row.activity.turkeyOutIls.IL };
  if (key === "bPsUsd") return { mode: "detail", kind: "book", weeks, bookId: "PS_USD", opening: row.books.PS_USD.opening, expected: row.books.PS_USD.closing };
  if (key === "bPsIls") return { mode: "detail", kind: "book", weeks, bookId: "PS_ILS", opening: row.books.PS_ILS.opening, expected: row.books.PS_ILS.closing };
  if (key === "bIlCashUsd") return { mode: "detail", kind: "book", weeks, bookId: "IL_CASH_USD", opening: row.books.IL_CASH_USD.opening, expected: row.books.IL_CASH_USD.closing };
  if (key === "bIlCashIls") return { mode: "detail", kind: "book", weeks, bookId: "IL_CASH_ILS", opening: row.books.IL_CASH_ILS.opening, expected: row.books.IL_CASH_ILS.closing };
  if (key === "bIlUsd") return { mode: "detail", kind: "book", weeks, bookId: "IL_USD", opening: row.books.IL_USD.opening, expected: row.books.IL_USD.closing };
  if (key === "bIlIls") return { mode: "detail", kind: "book", weeks, bookId: "IL_ILS", opening: row.books.IL_ILS.opening, expected: row.books.IL_ILS.closing };
  if (key === "turkeyDue") {
    return { mode: "detail", kind: "turkeySettlement", weeks, expected: row.turkeySettlement.balanceUsd };
  }
  return null;
}

export default CashflowControlScreen;
