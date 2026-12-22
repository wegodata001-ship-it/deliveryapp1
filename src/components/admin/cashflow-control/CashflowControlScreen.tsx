"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { CashFlowCapabilities } from "@/app/admin/cash-flow/types";
import type { DrillActionRequest } from "@/app/admin/cash-flow/simple-cash-flow-drill-action";
import { useAdminWindows } from "@/components/admin/AdminWindowProvider";
import { CashflowDrillModal, type DrillStackItem } from "@/components/admin/cashflow-control/CashflowDrillModal";
import {
  loadSimpleCashFlowRangeAction,
  saveSimpleCashMovementAction,
  saveSimpleFxAction,
  saveSimpleTurkeyAction,
  type SimpleCashFlowRange,
  type SimpleCashFlowSnapshot,
} from "@/app/admin/cash-flow/simple-cash-flow-action";
import { ilBookBridges, ilFxRate, methodTotals, movementWithinBalance, psUsdTransferUsd, turkeySettlementTone, usdFromIls, type TurkeySettlement } from "@/lib/flow-control/simple-cash-flow";
import { balanceToneFromTurkeyDue } from "@/lib/balance-color";
import { fxDifferenceTone } from "@/lib/payment-fx-difference";
import { CashflowClassicTable } from "@/components/admin/cashflow-control/CashflowClassicTable";
import { ACTIVE_WORK_WEEK_CODE } from "@/lib/active-work-week";
import { getAhWeekRange } from "@/lib/weeks/ah-week";
import { parseAhWeekNumber, shiftAhWeekNumber, toAhWeekCode } from "@/lib/weeks/ah-week-nav";
import "./simple-cash-flow.css";

type Side = "PS" | "IL";

type FormState = {
  cashOutUsd: string;
  cashOutIls: string;
  fxUsd: string;
  fxIls: string;
  fxRate: string;
  commissionAmount: string;
  turkeyUsd: string;
  bankIls: string;
};

const EMPTY_FORM: FormState = {
  cashOutUsd: "",
  cashOutIls: "",
  fxUsd: "",
  fxIls: "",
  fxRate: "",
  commissionAmount: "",
  turkeyUsd: "",
  bankIls: "",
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
  const [view, setView] = useState<"old" | "new">("old");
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
  const [pickOpen, setPickOpen] = useState(false);
  const [pickedWeek, setPickedWeek] = useState(initialWeek);
  const [fxBuy, setFxBuy] = useState<{ week: string; side: Side } | null>(null);
  const [fxUsd, setFxUsd] = useState("");
  const [fxIls, setFxIls] = useState("");
  const [fxRate, setFxRate] = useState("");
  const saveGate = useRef(false);
  const [drillStack, setDrillStack] = useState<DrillStackItem[]>([]);
  const { openWindow } = useAdminWindows();

  const years = useMemo(() => yearOptions(toWeek), [toWeek]);
  const selectedYear = weekYear(toWeek);
  const weekChoices = useMemo(() => weekOptions(toWeek), [toWeek]);
  const singleWeek = fromWeek === toWeek;
  const data = range?.weeks.find((row) => row.week === toWeek) ?? range?.weeks.at(-1) ?? null;

  useEffect(() => {
    const saved = window.localStorage.getItem("scf-cashflow-view");
    if (saved === "old" || saved === "new") setView(saved);
  }, []);

  useEffect(() => {
    if (loading || view !== "old") return;
    const node = tableScrollRef.current;
    if (node) node.scrollLeft = placeRef.current.left;
  }, [loading, view, range]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    loadSimpleCashFlowRangeAction(fromWeek, toWeek)
      .then((res) => {
        if (cancelled) return;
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
  }, [fromWeek, toWeek, reloadToken]);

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
    setWorkWeek(week);
    setWorkPs(EMPTY_FORM);
    setWorkIl(EMPTY_FORM);
    setMessage("");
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
    if ((formDirty(workPs) || formDirty(workIl)) && !window.confirm("יש שינויים שלא נשמרו. לסגור בלי שמירה?")) return;
    setWorkWeek(null);
    setWorkPs(EMPTY_FORM);
    setWorkIl(EMPTY_FORM);
    restorePlace();
  }

  async function saveWork() {
    if (!workWeek || workSaving || saving || saveGate.current) return;
    const row = range?.weeks.find((item) => item.week === workWeek);
    if (!row) return;
    const psForm = workPs;
    const ilForm = workIl;
    const psDirty = formDirty(psForm);
    const ilDirty = formDirty(ilForm);
    if (!psDirty && !ilDirty) {
      setMessage("אין תנועה לשמירה");
      setMessageError(true);
      return;
    }
    setWorkSaving(true);
    try {
      let latest = row;
      if (psDirty) {
        const ok = await saveSide("PS", latest, psForm);
        if (!ok) return;
        if (ilDirty) {
          const fresh = await loadSimpleCashFlowRangeAction(row.week, row.week);
          const next = fresh.ok ? fresh.data.weeks.find((item) => item.week === row.week) : null;
          if (!next) {
            setMessage("השמירה ב־PS הצליחה. לא ניתן לטעון את השבוע לשמירת IL");
            setMessageError(true);
            return;
          }
          latest = next;
        }
      }
      if (ilDirty) await saveSide("IL", latest, ilForm);
    } finally {
      setWorkSaving(false);
    }
  }

  function chooseView(next: "old" | "new") {
    rememberPlace();
    setView(next);
    window.localStorage.setItem("scf-cashflow-view", next);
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
    if (field === "ilIlsBook" || field === "ilUsdBook" || field === "psUsdBook" || field === "psIlsBook") {
      const bookId = field === "ilIlsBook" ? "IL_ILS" : field === "ilUsdBook" ? "IL_USD" : field === "psUsdBook" ? "PS_USD" : "PS_ILS";
      request = { kind: "book", weeks, bookId, opening: target.books[bookId].opening, expected: target.books[bookId].closing };
    }
    const bridge = ilBookBridges(target.books, activity, target.fxPurchasedUsd.IL);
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
    saveGate.current = true;
    try {
    const writes: Array<(revision: string) => Promise<{ ok: boolean; error?: string; revision?: string }>> = [];
    let revision = target.revision;
    const fxIls = positive(form.fxIls);
    const fxRate = positive(form.fxRate);
    const fxUsd = positive(form.fxUsd);
    if (side === "IL") {
      if ((form.fxUsd.trim() || form.fxIls.trim()) && (fxUsd == null || fxIls == null || ilFxRate(fxUsd ?? 0, fxIls ?? 0) == null)) {
        setMessage("רכישת מט\"ח IL דורשת סכום דולר וסכום שקלים גדולים מאפס");
        setMessageError(true);
        return false;
      }
    } else if ((form.fxIls.trim() || form.fxRate.trim()) && (fxIls == null || fxRate == null)) {
      setMessage("רכישת מט\"ח דורשת סכום שקלים ושער גדולים מאפס");
      setMessageError(true);
      return false;
    }
    if (fxIls != null && ((side === "IL" && fxUsd != null) || (side === "PS" && fxRate != null))) {
      if (!caps.canManageFlow) {
        setMessage("אין הרשאה לשמור רכישת מט\"ח");
        setMessageError(true);
        return false;
      }
      const available = side === "IL" ? target.books.IL_ILS.closing : target.books.PS_ILS.closing;
      if (!movementWithinBalance(available, fxIls)) {
        setMessage("רכישת המט\"ח גדולה מיתרת השקלים של אותו ספר");
        setMessageError(true);
        return false;
      }
      const purchasedUsd = side === "IL" ? fxUsd ?? undefined : undefined;
      const rate = side === "IL" ? ilFxRate(purchasedUsd ?? 0, fxIls) : fxRate;
      if (rate == null) {
        setMessage("לא ניתן לחשב שער");
        setMessageError(true);
        return false;
      }
      writes.push((expectedRevision) =>
        saveSimpleFxAction({
          week: target.week,
          track: side,
          ilsAmount: fxIls,
          rate,
          purchasedUsd,
          expectedRevision,
        }),
      );
    }
    const turkey = positive(form.turkeyUsd);
    if (form.turkeyUsd.trim() && turkey == null) {
      setMessage("סכום ההעברה לטורקיה צריך להיות גדול מאפס");
      setMessageError(true);
      return false;
    }
    if (turkey != null) {
      if (!caps.canManageFlow) {
        setMessage("אין הרשאה לשמור העברה לטורקיה");
        setMessageError(true);
        return false;
      }
      const usdBook = side === "IL" ? target.books.IL_USD.closing : target.books.PS_USD.closing;
      if (!movementWithinBalance(usdBook, turkey)) {
        setMessage("ההעברה לטורקיה גדולה מיתרת הדולר של אותו ספר");
        setMessageError(true);
        return false;
      }
      writes.push((expectedRevision) =>
        saveSimpleTurkeyAction({
          week: target.week,
          source: side,
          amount: turkey,
          transferDate: target.weekStartYmd,
          expectedRevision,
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
      if (cashUsd != null) writes.push((expectedRevision) => saveExpense(target, "USD", cashUsd, "CASH", "SCF|PS_CASH_OUT", expectedRevision));
      if (cashIls != null) writes.push((expectedRevision) => saveExpense(target, "ILS", cashIls, "CASH", "SCF|PS_CASH_OUT", expectedRevision));
    }
    const commission = positive(form.commissionAmount);
    if (form.commissionAmount.trim() && commission == null) {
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
      const commissionBook = side === "PS" ? target.books.PS_USD.closing : target.books.IL_ILS.closing;
      if (!movementWithinBalance(commissionBook, commission)) {
        setMessage("העמלה גדולה מיתרת הקופה");
        setMessageError(true);
        return false;
      }
      writes.push((expectedRevision) =>
        saveExpense(
          target,
          side === "PS" ? "USD" : "ILS",
          commission,
          side === "PS" ? "CASH" : "BANK_TRANSFER",
          "SCF|COMMISSION",
          expectedRevision,
        ),
      );
    }

    const bank = side === "PS" ? positive(form.bankIls) : null;
    if (side === "PS" && form.bankIls.trim() && bank == null) {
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
      writes.push((expectedRevision) => saveExpense(target, "ILS", bank, "CASH", "SCF|TRANSFER|PS_TO_IL|ILS", expectedRevision));
    }
    if (side === "PS") {
      const usdOut = (positive(form.cashOutUsd) ?? 0) + (positive(form.commissionAmount) ?? 0) + (turkey ?? 0);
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
    for (const write of writes) {
      const result = await write(revision);
      results.push(result);
      if (!result.ok) break;
      if (result.revision) revision = result.revision;
    }
    setSaving(null);
    const failed = results.find((result) => !result.ok);
    const writesOk = results.length === writes.length && results.every((result) => result.ok);
    if (writesOk) {
      if (workWeek === target.week) {
        if (side === "PS") setWorkPs(EMPTY_FORM);
        else setWorkIl(EMPTY_FORM);
      }
    }
    if (!writesOk) {
      setMessage(failed?.error || "השמירה נכשלה");
      setMessageError(true);
      if (results.some((result) => result.ok)) setReloadToken((n) => n + 1);
      return false;
    }
    setMessage("התנועות נשמרו");
    setMessageError(false);
    setReloadToken((n) => n + 1);
    return true;
    } finally {
      saveGate.current = false;
    }
  }

  async function download(kind: "excel" | "pdf") {
    const res = await fetch("/api/cash-flow/simple-export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ from: fromWeek, to: toWeek, kind }),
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
  const bankIlsAmount = singleWeek ? (data?.receipts.transfer.ils ?? 0) : (range?.summary.transferIls ?? 0);
  const bankUsdAmount = singleWeek ? (data?.receipts.transfer.usd ?? 0) : (range?.summary.transferUsd ?? 0);
  const fxDifferenceAmount = singleWeek ? (data?.fxDifferenceIls ?? 0) : (range?.summary.fxDifferenceIls ?? 0);
  const fxDifferenceCardTone =
    !ready ? "bank" : fxDifferenceTone(fxDifferenceAmount) === "credit" ? "credit" : fxDifferenceTone(fxDifferenceAmount) === "debt" ? "turkey" : "turkey-balanced";
  const creditPair = singleWeek && data ? data.receipts.credit : { ils: range?.summary.creditIls ?? 0, usd: range?.summary.creditUsd ?? 0 };
  const transferPair = singleWeek && data ? data.receipts.transfer : { ils: range?.summary.transferIls ?? 0, usd: range?.summary.transferUsd ?? 0 };
  const checksPair = singleWeek && data ? data.receipts.checks : { ils: range?.summary.checksIls ?? 0, usd: range?.summary.checksUsd ?? 0 };
  const methodSum = methodTotals({ credit: creditPair, transfer: transferPair, checks: checksPair });
  const psTransferUsd = psUsdTransferUsd(
    singleWeek && data
      ? data.activity
      : { psToIlUsd: range?.summary.psToIlUsd ?? 0, turkeyOutUsd: range?.summary.turkeyOutUsd ?? { PS: 0, IL: 0 } },
  );
  const showMoney = (amount: number, currency: "USD" | "ILS") => (ready ? money(amount, currency) : "לא זמין");
  const showPair = (pair: { ils: number; usd: number }) => (ready ? `${money(pair.ils, "ILS")} · ${money(pair.usd, "USD")}` : "לא זמין");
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
        <div className="scf-summary__row" aria-label="תקבולים אוטומטיים">
          <KpiCard tone="orders" title="סה״כ הזמנות" value={showMoney(ordersAmount, "USD")} onOpen={() => activityWeeks.length && setDrillStack([{ mode: "detail", kind: "orders", weeks: activityWeeks, expected: ordersAmount }])} />
          <KpiCard tone="usd" title="התקבל בדולר" value={showMoney(receivedUsdAmount, "USD")} onOpen={() => activityWeeks.length && setDrillStack([{ mode: "detail", kind: "receivedUsd", weeks: activityWeeks, expected: receivedUsdAmount }])} />
          <KpiCard tone="ils" title="התקבל בשקל" value={showMoney(receivedIlsAmount, "ILS")} onOpen={() => activityWeeks.length && setDrillStack([{ mode: "detail", kind: "receivedIls", weeks: activityWeeks, expectedIls: receivedIlsAmount }])} />
          <KpiCard tone="bank" title="התקבל בבנק בשקלים" value={showMoney(bankIlsAmount, "ILS")} onOpen={() => activityWeeks.length && setDrillStack([{ mode: "detail", kind: "transfer", weeks: activityWeeks, currency: "ILS", expectedIls: bankIlsAmount }])} />
          <KpiCard tone="bank" title="התקבל בבנק בדולרים" value={showMoney(bankUsdAmount, "USD")} onOpen={() => activityWeeks.length && setDrillStack([{ mode: "detail", kind: "transfer", weeks: activityWeeks, currency: "USD", expected: bankUsdAmount }])} />
          <KpiCard
            tone={fxDifferenceCardTone}
            title="הפרשי שער מט״ח"
            value={showMoney(fxDifferenceAmount, "ILS")}
            onOpen={() => activityWeeks.length && setDrillStack([{ mode: "detail", kind: "fxDifference", weeks: activityWeeks, expectedIls: fxDifferenceAmount }])}
          />
        </div>
        <div className="scf-summary__row" aria-label="קופות ויתרות">
          <KpiCard tone="ps" title="קופת PS דולר מצטבר" value={showBook(closingRow?.books.PS_USD.closing, "USD")} onOpen={() => closingRow && setDrillStack([{ mode: "detail", kind: "book", weeks: bookWeeks, bookId: "PS_USD", opening: closingRow.books.PS_USD.opening, expected: closingRow.books.PS_USD.closing }])} />
          <KpiCard tone="ps" title="קופת PS שקל" value={showBook(closingRow?.books.PS_ILS.closing, "ILS")} onOpen={() => closingRow && setDrillStack([{ mode: "detail", kind: "book", weeks: bookWeeks, bookId: "PS_ILS", opening: closingRow.books.PS_ILS.opening, expected: closingRow.books.PS_ILS.closing }])} />
          <KpiCard tone="il" title="קופת IL דולר" value={showBook(closingRow?.books.IL_USD.closing, "USD")} onOpen={() => closingRow && setDrillStack([{ mode: "detail", kind: "book", weeks: bookWeeks, bookId: "IL_USD", opening: closingRow.books.IL_USD.opening, expected: closingRow.books.IL_USD.closing }])} />
          <KpiCard tone="bank" title="יתרה בבנק" value={showBook(closingRow?.books.IL_ILS.closing, "ILS")} onOpen={() => closingRow && setDrillStack([{ mode: "detail", kind: "book", weeks: bookWeeks, bookId: "IL_ILS", opening: closingRow.books.IL_ILS.opening, expected: closingRow.books.IL_ILS.closing }])} />
          <KpiCard
            tone={
              !ready || !closingRow
                ? "turkey"
                : balanceToneFromTurkeyDue(closingRow.turkeySettlement.balanceUsd) === "credit"
                  ? "credit"
                  : balanceToneFromTurkeyDue(closingRow.turkeySettlement.balanceUsd) === "balanced"
                    ? "turkey-balanced"
                    : "turkey"
            }
            title="יתרה לטורקיה"
            value={!ready || !closingRow ? "לא זמין" : turkeyCardText(closingRow.turkeySettlement)}
            onOpen={() =>
              closingRow &&
              setDrillStack([{ mode: "detail", kind: "turkeySettlement", weeks: bookWeeks, expected: closingRow.turkeySettlement.balanceUsd }])
            }
          />
        </div>
      </section>
      <section className="scf-methods" aria-label="אשראי העברה וצ'קים">
        <h2>אשראי / העברה / צ׳קים</h2>
        <div className="scf-methods__grid">
          <button type="button" className="scf-method scf-method--credit" onClick={() => activityWeeks.length && setDrillStack([{ mode: "detail", kind: "credit", weeks: activityWeeks, expected: creditPair.usd, expectedIls: creditPair.ils }])}>
            <span>אשראי</span>
            <strong>{showPair(creditPair)}</strong>
          </button>
          <button type="button" className="scf-method scf-method--transfer" onClick={() => activityWeeks.length && setDrillStack([{ mode: "detail", kind: "transfer", weeks: activityWeeks, expected: transferPair.usd, expectedIls: transferPair.ils }])}>
            <span>העברה בנקאית</span>
            <strong>{showPair(transferPair)}</strong>
          </button>
          <button type="button" className="scf-method scf-method--checks" onClick={() => activityWeeks.length && setDrillStack([{ mode: "detail", kind: "checks", weeks: activityWeeks, expected: checksPair.usd, expectedIls: checksPair.ils }])}>
            <span>צ׳קים</span>
            <strong>{showPair(checksPair)}</strong>
          </button>
          <button type="button" className="scf-method scf-method--psmove" onClick={() => activityWeeks.length && setDrillStack([{ mode: "detail", kind: "psUsdTransfer", weeks: activityWeeks, expected: psTransferUsd }])}>
            <span>העברות דולר מ־PS</span>
            <strong>{showMoney(psTransferUsd, "USD")}</strong>
          </button>
        </div>
        <p className="scf-methods__sum">
          <button type="button" onClick={() => activityWeeks.length && setDrillStack([{ mode: "detail", kind: "methods", weeks: activityWeeks, currency: "ILS", expectedIls: methodSum.ils }])}>
            סה״כ בשקלים {showMoney(methodSum.ils, "ILS")}
          </button>
          <button type="button" onClick={() => activityWeeks.length && setDrillStack([{ mode: "detail", kind: "methods", weeks: activityWeeks, currency: "USD", expected: methodSum.usd }])}>
            סה״כ בדולרים {showMoney(methodSum.usd, "USD")}
          </button>
        </p>
      </section>
      {closingRow && closingRow.turkeyUnsourced > 0 ? (
        <p className="scf-note">יש העברה לטורקיה בלי מקור PS או IL. היא לא שויכה ליתרה.</p>
      ) : null}
      {loading ? <p className="scf-note">טוען את השבוע…</p> : null}
      <section className="scf-legacy">
        <div className="scf-viewbar" role="tablist" aria-label="בחירת תצוגה">
          <button type="button" role="tab" aria-selected={view === "old"} className={view === "old" ? "scf-viewbar__btn is-on" : "scf-viewbar__btn"} onClick={() => chooseView("old")}>
            ‹ תצוגה ישנה
          </button>
          <button type="button" role="tab" aria-selected={view === "new"} className={view === "new" ? "scf-viewbar__btn is-on" : "scf-viewbar__btn"} onClick={() => chooseView("new")}>
            תצוגה חדשה ›
          </button>
        </div>
        <div className="scf-view-panel" key={view}>
          {range && !loading && view === "old" ? (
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
                setFxBuy({ week, side });
                setFxUsd("");
                setFxIls("");
                setFxRate("");
                setMessage("");
              }}
            />
          ) : null}
          {range && !loading && view === "new" ? (
            <ModernWeeks weeks={range.weeks} onOpenWeek={openWork} onAmount={openClassic} />
          ) : null}
          {!range || loading ? <p className="scf-note">טוען את הטבלה…</p> : null}
        </div>
      </section>
      {drillStack.length > 0 && range ? (
        <CashflowDrillModal
          stack={drillStack}
          snapshots={range.weeks}
          caps={caps}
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
      {fxBuy && range ? (
        <FxPurchaseDialog
          row={range.weeks.find((item) => item.week === fxBuy.week) ?? null}
          side={fxBuy.side}
          usd={fxUsd}
          ils={fxIls}
          rate={fxRate}
          setUsd={setFxUsd}
          setIls={setFxIls}
          setRate={setFxRate}
          saving={saving != null || workSaving}
          onClose={() => setFxBuy(null)}
          onSave={() => {
            const row = range.weeks.find((item) => item.week === fxBuy.week);
            if (!row) return;
            void saveSide(fxBuy.side, row, { ...EMPTY_FORM, fxUsd, fxIls, fxRate }).then((ok) => {
              if (ok) setFxBuy(null);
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
      {workWeek && range ? (
        <WorkDialog
          week={workWeek}
          row={range.weeks.find((item) => item.week === workWeek) ?? null}
          ps={workPs}
          il={workIl}
          setPs={setWorkPs}
          setIl={setWorkIl}
          saving={saving != null || workSaving}
          onClose={closeWork}
          onSave={() => void saveWork()}
          onOpen={(side, field) => {
            const row = range.weeks.find((item) => item.week === workWeek);
            if (row) openMovement(side, field, row);
          }}
          onFx={(side) => {
            setFxBuy({ week: workWeek, side });
            setFxUsd("");
            setFxIls("");
            setFxRate("");
          }}
        />
      ) : null}
    </div>
  );
}

function FxPurchaseDialog({
  row,
  side,
  usd,
  ils,
  rate,
  setUsd,
  setIls,
  setRate,
  saving,
  onClose,
  onSave,
}: {
  row: SimpleCashFlowSnapshot | null;
  side: Side;
  usd: string;
  ils: string;
  rate: string;
  setUsd: (value: string) => void;
  setIls: (value: string) => void;
  setRate: (value: string) => void;
  saving: boolean;
  onClose: () => void;
  onSave: () => void;
}) {
  if (!row) return null;
  const available = side === "IL" ? row.books.IL_ILS.closing : row.books.PS_ILS.closing;
  const bought = side === "IL" ? row.activity.fxIl : row.activity.fxPs;
  const computedUsd = usdFromIls(positive(ils) ?? NaN, positive(rate) ?? NaN);
  const computedRate = ilFxRate(positive(usd) ?? NaN, positive(ils) ?? NaN);
  const hasHistory = bought.ils > 0 || bought.usd > 0;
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
        <p>שבוע {row.week}</p>
        <p>יתרת שקלים זמינה: {money(available, "ILS")}</p>
        {side === "IL" ? (
          <>
            <label>
              מט״ח לרכישה ($)
              <input autoFocus inputMode="decimal" value={usd} onChange={(event) => setUsd(event.target.value)} disabled={saving} />
            </label>
            <label>
              סכום בשקלים (₪)
              <input inputMode="decimal" value={ils} onChange={(event) => setIls(event.target.value)} disabled={saving} />
            </label>
            <label>
              שער דולר מחושב
              <input readOnly tabIndex={-1} value={computedRate == null ? "" : computedRate.toFixed(4)} />
            </label>
          </>
        ) : (
          <>
            <label>
              סכום שקלים לרכישה
              <input autoFocus inputMode="decimal" value={ils} onChange={(event) => setIls(event.target.value)} disabled={saving} />
            </label>
            <label>
              שער המרה
              <input inputMode="decimal" value={rate} onChange={(event) => setRate(event.target.value)} disabled={saving} />
            </label>
            <p>דולרים מחושבים: {computedUsd == null ? "—" : money(computedUsd, "USD")}</p>
          </>
        )}
        <p className="scf-fx__history">
          {hasHistory
            ? `רכישות שמורות השבוע: ${money(bought.ils, "ILS")} · ${money(bought.usd, "USD")}${side === "IL" && bought.rate != null ? ` · שער ${bought.rate.toFixed(4)}` : ""}`
            : "אין רכישה שמורה בשבוע זה."}
        </p>
        <div className="scf-fx__actions">
          <button type="submit" className="scf-btn scf-btn--save" disabled={saving}>
            שמור
          </button>
          <button type="button" className="scf-btn" onClick={onClose} disabled={saving}>
            סגור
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
  saving,
  onClose,
  onSave,
  onOpen,
  onFx,
}: {
  week: string;
  row: SimpleCashFlowSnapshot | null;
  ps: FormState;
  il: FormState;
  setPs: (next: FormState) => void;
  setIl: (next: FormState) => void;
  saving: boolean;
  onClose: () => void;
  onSave: () => void;
  onOpen: (side: Side, field: string) => void;
  onFx: (side: Side) => void;
}) {
  const rangeLabel = weekRangeLabel(week);
  const sameWeek = row?.week === week;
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
        {sameWeek && row ? (
          <>
            <div className="scf-work__sides">
              <WorkSide
                title="PS"
                tone="ps"
                disabled={saving}
                onFx={() => onFx("PS")}
                balances={[
                  ["psUsdBook", "יתרת PS בדולר", money(row.books.PS_USD.closing, "USD")],
                  ["psIlsBook", "יתרת PS בשקל", money(row.books.PS_ILS.closing, "ILS")],
                ]}
                onBalance={(field) => onOpen("PS", field)}
              >
                <Field label="דולר שיצא מקופת PS" value={ps.cashOutUsd} disabled={saving} onChange={(v) => setPs({ ...ps, cashOutUsd: v })} onOpen={() => onOpen("PS", "cashUsd")} />
                <Field label="שקל שיצא מקופת PS" value={ps.cashOutIls} disabled={saving} onChange={(v) => setPs({ ...ps, cashOutIls: v })} onOpen={() => onOpen("PS", "cashIls")} />
                <Field label="עמלה PS בדולר" value={ps.commissionAmount} disabled={saving} onChange={(v) => setPs({ ...ps, commissionAmount: v })} onOpen={() => onOpen("PS", "commission")} />
                <Field label="העברה לטורקיה בדולר" value={ps.turkeyUsd} disabled={saving} onChange={(v) => setPs({ ...ps, turkeyUsd: v })} onOpen={() => onOpen("PS", "turkey")} />
                <Field label="העברה לבנק בשקלים" value={ps.bankIls} disabled={saving} onChange={(v) => setPs({ ...ps, bankIls: v })} onOpen={() => onOpen("PS", "bank")} />
              </WorkSide>
              <WorkSide
                title="IL"
                tone="il"
                disabled={saving}
                onFx={() => onFx("IL")}
                balances={[
                  ["ilUsdBook", "יתרת IL בדולר", money(row.books.IL_USD.closing, "USD")],
                  ["ilIlsBook", "יתרת IL בשקל", money(row.books.IL_ILS.closing, "ILS")],
                ]}
                onBalance={(field) => onOpen("IL", field)}
              >
                <Field label="סכום עמלה IL בשקלים" value={il.commissionAmount} disabled={saving} onChange={(v) => setIl({ ...il, commissionAmount: v })} onOpen={() => onOpen("IL", "commission")} />
                <Field label="העברה לטורקיה בדולר" value={il.turkeyUsd} disabled={saving} onChange={(v) => setIl({ ...il, turkeyUsd: v })} onOpen={() => onOpen("IL", "turkey")} />
              </WorkSide>
            </div>
            <div className="scf-work__bar">
              <button type="button" className="scf-btn scf-btn--save" disabled={saving} onClick={onSave}>
                שמור שינויים
              </button>
              <button type="button" className="scf-btn" onClick={onClose} disabled={saving}>
                סגור
              </button>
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
  disabled,
  onFx,
  balances,
  onBalance,
  children,
}: {
  title: string;
  tone: "ps" | "il";
  disabled: boolean;
  onFx: () => void;
  balances: Array<[string, string, string]>;
  onBalance: (field: string) => void;
  children: ReactNode;
}) {
  return (
    <article className={`scf-card scf-card--${tone}`}>
      <h2>{title}</h2>
      <div className="scf-work__fields">{children}</div>
      <button type="button" className="scf-btn scf-fx-btn" disabled={disabled} onClick={onFx}>
        רכישת מט״ח {title}
      </button>
      <div className="scf-work__balances">
        {balances.map(([field, label, value]) => (
          <button key={field} type="button" onClick={() => onBalance(field)}>
            <span>{label}</span>
            <strong>{value}</strong>
          </button>
        ))}
      </div>
    </article>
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
  onOpen,
}: {
  tone: "orders" | "usd" | "ils" | "bank" | "ps" | "il" | "turkey" | "credit" | "turkey-balanced";
  title: string;
  value: string;
  onOpen: () => void;
}) {
  return (
    <article className={`scf-kpi scf-kpi--${tone}`}>
      <button type="button" className="scf-hit" onClick={onOpen}>
        <span>{title}</span>
        <strong>{value}</strong>
      </button>
    </article>
  );
}

function saveExpense(
  data: SimpleCashFlowSnapshot,
  currency: "USD" | "ILS",
  amount: number,
  paymentMethod: "CASH" | "BANK_TRANSFER",
  notes: string,
  expectedRevision: string,
) {
  return saveSimpleCashMovementAction({
    week: data.week,
    expectedRevision,
    amount,
    currency,
    paymentMethod,
    notes,
    dateYmd: data.weekStartYmd,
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

function turkeyCardText(settlement: TurkeySettlement): string {
  const tone = turkeySettlementTone(settlement.balanceUsd);
  if (tone === "credit") return `יתרת זכות לטורקיה — ${money(-settlement.balanceUsd, "USD")}`;
  if (tone === "done") return `ההעברות הושלמו — ${money(0, "USD")}`;
  return `נותר להעביר לטורקיה — ${money(settlement.balanceUsd, "USD")}`;
}

function turkeyChipText(settlement: TurkeySettlement): string {
  const tone = turkeySettlementTone(settlement.balanceUsd);
  if (tone === "credit") return `זכות ${money(-settlement.balanceUsd, "USD")}`;
  if (tone === "done") return "טורקיה $0.00";
  return `טורקיה ${money(settlement.balanceUsd, "USD")}`;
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

function ModernWeeks({
  weeks,
  onOpenWeek,
  onAmount,
}: {
  weeks: SimpleCashFlowSnapshot[];
  onOpenWeek: (week: string) => void;
  onAmount: (week: string, key: string) => void;
}) {
  const ordered = [...weeks].sort((a, b) => (parseAhWeekNumber(a.week) ?? 0) - (parseAhWeekNumber(b.week) ?? 0));
  return (
    <div className="scf-modern">
      {ordered.map((row) => {
        const day = row.weekStartYmd.slice(8, 10);
        const month = row.weekStartYmd.slice(5, 7);
        return (
          <article key={row.week} className="scf-modern__row">
            <button type="button" className="scf-week-link scf-cell-btn" onClick={() => onOpenWeek(row.week)}>
              {row.week}
            </button>
            <span>{day}/{month}</span>
            <button type="button" className="scf-chip scf-chip--auto" onClick={() => onAmount(row.week, "orders")}>הזמנות {money(row.ordersUsd, "USD")}</button>
            <button type="button" className="scf-chip scf-chip--auto" onClick={() => onAmount(row.week, "usd")}>התקבל {money(row.receipts.receivedUsd, "USD")}</button>
            <button type="button" className="scf-chip scf-chip--auto" onClick={() => onAmount(row.week, "ils")}>שקל {money(row.receipts.receivedCashIls, "ILS")}</button>
            <button type="button" className={`scf-chip scf-chip--${fxDifferenceTone(row.fxDifferenceIls) === "credit" ? "credit" : fxDifferenceTone(row.fxDifferenceIls) === "debt" ? "debt" : "bal"}`} onClick={() => onAmount(row.week, "fxDiff")}>הפרשי שער {money(row.fxDifferenceIls, "ILS")}</button>
            <button type="button" className="scf-chip scf-chip--move" onClick={() => onAmount(row.week, "psMoveUsd")}>העברות PS {money(psUsdTransferUsd(row.activity), "USD")}</button>
            <button type="button" className="scf-chip scf-chip--ps" onClick={() => onAmount(row.week, "bPsUsd")}>PS {money(row.books.PS_USD.closing, "USD")}</button>
            <button type="button" className="scf-chip scf-chip--ps" onClick={() => onAmount(row.week, "bPsIls")}>PS {money(row.books.PS_ILS.closing, "ILS")}</button>
            <button type="button" className="scf-chip scf-chip--il" onClick={() => onAmount(row.week, "bIlUsd")}>IL {money(row.books.IL_USD.closing, "USD")}</button>
            <button type="button" className="scf-chip scf-chip--bal" onClick={() => onAmount(row.week, "bIlIls")}>בנק {money(row.books.IL_ILS.closing, "ILS")}</button>
            <button type="button" className={`scf-chip scf-chip--${balanceToneFromTurkeyDue(row.turkeySettlement.balanceUsd)}`} onClick={() => onAmount(row.week, "turkeyDue")}>
              {turkeyChipText(row.turkeySettlement)}
            </button>
          </article>
        );
      })}
    </div>
  );
}

function classicDrill(row: SimpleCashFlowSnapshot, key: string): DrillStackItem | null {
  const weeks = [row.week];
  if (key === "week" || key === "date") return { mode: "week", week: row.week };
  if (key === "orders") return { mode: "detail", kind: "orders", weeks, expected: row.ordersUsd };
  if (key === "usd") return { mode: "detail", kind: "receivedUsd", weeks, expected: row.receipts.receivedUsd };
  if (key === "ils") return { mode: "detail", kind: "receivedIls", weeks, expectedIls: row.receipts.receivedCashIls };
  if (key === "fxDiff") return { mode: "detail", kind: "fxDifference", weeks, expectedIls: row.fxDifferenceIls };
  if (key === "trUsd") return { mode: "detail", kind: "transfer", weeks, currency: "USD", expected: row.receipts.transfer.usd };
  if (key === "trIls") return { mode: "detail", kind: "transfer", weeks, currency: "ILS", expectedIls: row.receipts.transfer.ils };
  if (key === "crUsd") return { mode: "detail", kind: "credit", weeks, currency: "USD", expected: row.receipts.credit.usd };
  if (key === "crIls") return { mode: "detail", kind: "credit", weeks, currency: "ILS", expectedIls: row.receipts.credit.ils };
  if (key === "ckUsd") return { mode: "detail", kind: "checks", weeks, currency: "USD", expected: row.receipts.checks.usd };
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
  if (key === "bIlUsd") return { mode: "detail", kind: "book", weeks, bookId: "IL_USD", opening: row.books.IL_USD.opening, expected: row.books.IL_USD.closing };
  if (key === "bIlIls") return { mode: "detail", kind: "book", weeks, bookId: "IL_ILS", opening: row.books.IL_ILS.opening, expected: row.books.IL_ILS.closing };
  if (key === "turkeyDue") {
    return { mode: "detail", kind: "turkeySettlement", weeks, expected: row.turkeySettlement.balanceUsd };
  }
  return null;
}

export default CashflowControlScreen;
