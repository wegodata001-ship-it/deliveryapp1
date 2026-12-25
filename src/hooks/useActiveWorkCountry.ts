"use client";

import { useEffect, useRef, useState } from "react";
import { useAdminGlobal } from "@/components/admin/AdminGlobalContext";
import { COUNTRY_SCOPE_REQUIRED_ERROR } from "@/lib/country-data-scope";
import { normalizeWorkCountryCode, type WorkCountryCode } from "@/lib/work-country";

/** Active work country from the main-screen Country Context. Never defaults to TR. */
export function useActiveWorkCountry(): WorkCountryCode | null {
  const { globalCountry } = useAdminGlobal();
  return normalizeWorkCountryCode(globalCountry);
}

/**
 * Freeze the country that was active when a financial window opened.
 * A later country switch must not reassign the open action.
 */
export function useFrozenWorkCountry(open: boolean): {
  workCountry: WorkCountryCode | null;
  countryChanged: boolean;
  countryError: string | null;
} {
  const live = useActiveWorkCountry();
  const frozenRef = useRef<WorkCountryCode | null>(null);
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!open) {
      frozenRef.current = null;
      return;
    }
    if (frozenRef.current == null && live) {
      frozenRef.current = live;
      setTick((n) => n + 1);
    }
  }, [open, live]);

  const frozen = open ? (frozenRef.current ?? live) : live;
  const countryChanged = Boolean(open && frozen && live && frozen !== live);
  return {
    workCountry: frozen,
    countryChanged,
    countryError: !frozen
      ? COUNTRY_SCOPE_REQUIRED_ERROR
      : countryChanged
        ? "המדינה הפעילה השתנתה. סגרו את החלון ופתחו אותו מחדש."
        : null,
  };
}
