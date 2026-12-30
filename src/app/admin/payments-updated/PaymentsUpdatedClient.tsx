"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import type { SerializedFinancial } from "@/lib/financial-settings.shared";
import { PaymentModalUpdated } from "@/components/admin/PaymentModalUpdated";

type Props = {
  financial: SerializedFinancial | null;
  viewerIsAdmin?: boolean;
};

export function PaymentsUpdatedClient({ financial, viewerIsAdmin = false }: Props) {
  const router = useRouter();
  const [toast, setToast] = useState<string | null>(null);
  const onToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3800);
  }, []);
  const onClose = useCallback(() => {
    router.push("/admin");
  }, [router]);

  return (
    <div className="adm-page" dir="rtl">
      <div className="adm-page-head">
        <h1 className="adm-page-title">קליטת תשלום מעודכן</h1>
      </div>
      <PaymentModalUpdated
        financial={financial}
        onToast={onToast}
        viewerIsAdmin={viewerIsAdmin}
        onClose={onClose}
      />
      {toast ? (
        <div className="adm-toast" role="status" aria-live="polite">
          {toast}
        </div>
      ) : null}
    </div>
  );
}
