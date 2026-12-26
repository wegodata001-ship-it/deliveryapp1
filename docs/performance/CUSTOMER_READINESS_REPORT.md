# CUSTOMER READINESS REPORT

Date: 26 December 2026.

## Status

**NOT READY FOR CUSTOMER PRODUCTION**

Customer readiness score: **68 / 100**.

The application builds, the financial suite passes, and the two slow warm paths are faster. Production still contains a Turkey customer book, and the reset was stopped before deletion. GitHub was not updated, so Vercel still serves the previous deployment.

## What is ready

- Financial regression: 539 / 539.
- Country isolation: 12 / 12.
- Production build: Next.js 15.5.15 succeeded.
- Orders list warm load: 1,675 ms to 2 ms.
- Cash-flow overview warm load: 2,058 ms to 844 ms, 60 queries to 8.
- Customer search: about 420 ms.
- Payment intake for customer `100` shows `-$835.91`, credit `$0.00`, commission `$15.00`.
- Orders list shows remaining `$835.91`.
- Cash-flow week `AH-154` loads its cards and table.
- JSON backup of the current business rows exists.
- Users, permissions, financial settings, locations, and zones were left in place.

## What blocks a clean customer start

1. Production reset did not run. Turkey still has customer `100`, order `TR-154-0005`, payment `TR-P-000001`, cash-flow rows, and 23 Turkey transfers. China and UAE have week shells.
2. The customer name is a real personal name. Deletion needs an explicit approval after this report.
3. `pg_dump` is not available locally. Restore today is the JSON backup, not a binary database dump.
4. GitHub was not pushed, by instruction. The live Vercel site `https://deliveryapp1-tan.vercel.app` still shows the previous login page and does not include these performance changes.
5. Cold cash-flow overview is 6.8 s. Reports are about 2.0 s. Locations return 1.75 MB. Payment-intake order loading is 1.9 s. These miss the proposed targets.
6. `tsc --noEmit` still fails on pre-existing QA fixture types. The production build type check passed.

## Files changed for performance

- `src/lib/orders-list-data.ts`
- `src/lib/orders-list-collectible-remaining.ts`
- `src/lib/revalidate-after-payment-save.ts`
- `src/lib/flow-control/services/flow-weeks-overview-service.ts`
- `src/lib/payment-intake-load.ts`
- `src/lib/customer-open-debt.ts`
- `src/app/api/customers/search-fast/route.ts`
- `scripts/perf-audit.ts`
- `docs/perf-baseline.json`
- `docs/perf-after.json`

## Next approval

Reply with approval to reset project `qileqmeisvibtkvpigct` if customer `100` / מוחמד and the Turkey cash-flow history should be deleted. The reset will stay a separate manual action and will not run inside the build.
