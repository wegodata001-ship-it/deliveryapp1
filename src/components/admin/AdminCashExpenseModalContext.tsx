"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { CashExpenseQuickEntryModal } from "@/components/admin/CashExpenseQuickEntryModal";
import type { AdminToastFn } from "@/components/admin/AdminNavShell";

type AdminCashExpenseModalContextValue = {
  openCashExpenseModal: () => void;
  closeCashExpenseModal: () => void;
  isCashExpenseModalOpen: boolean;
};

const AdminCashExpenseModalContext = createContext<AdminCashExpenseModalContextValue | null>(null);

export function AdminCashExpenseModalProvider({
  children,
  canCreateCashExpense,
  onToast,
}: {
  children: ReactNode;
  canCreateCashExpense: boolean;
  onToast: AdminToastFn;
}) {
  const [open, setOpen] = useState(false);

  const openCashExpenseModal = useCallback(() => {
    if (!canCreateCashExpense) return;
    setOpen(true);
  }, [canCreateCashExpense]);

  const closeCashExpenseModal = useCallback(() => {
    setOpen(false);
  }, []);

  const value = useMemo(
    () => ({
      openCashExpenseModal,
      closeCashExpenseModal,
      isCashExpenseModalOpen: open,
    }),
    [openCashExpenseModal, closeCashExpenseModal, open],
  );

  return (
    <AdminCashExpenseModalContext.Provider value={value}>
      {children}
      <CashExpenseQuickEntryModal
        open={open}
        onClose={closeCashExpenseModal}
        onSaved={() => onToast("ההוצאה נשמרה בהצלחה", { variant: "success" })}
      />
    </AdminCashExpenseModalContext.Provider>
  );
}

export function useAdminCashExpenseModal(): AdminCashExpenseModalContextValue {
  const v = useContext(AdminCashExpenseModalContext);
  if (!v) {
    return {
      openCashExpenseModal: () => {},
      closeCashExpenseModal: () => {},
      isCashExpenseModalOpen: false,
    };
  }
  return v;
}
