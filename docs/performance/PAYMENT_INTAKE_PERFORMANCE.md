# Payment intake performance

Date: 29 December 2026.

Branch: `feature/payment-intake-perf`.

Live database measurements were blocked. TCP to `aws-0-eu-west-1.pooler.supabase.com` ports `6543` and `5432` timed out from this machine. DNS resolved. HTTPS to GitHub remained available. Customer load, save, reconciliation windows, and P50/P95/P99 against live books could not be timed.

Local Financial SSOT calculations were timed on this machine before and after the code change. Those functions were already under 100 ms.

## What changed

- Customer selection now loads one verified snapshot: customer, orders, payments, open debt, credit, commissions, and planned methods.
- Independent snapshot queries run in parallel on the server. The client no longer sends three intake requests for the same customer.
- Duplicate in-flight snapshot requests share one promise. A short client cache avoids repeating the same snapshot.
- Draft amount, currency, method, VAT, notes, add/remove payment, calculation details, and card open/close stay local. Preview uses `projectCustomerNetBalanceUsd` and `buildPaymentPreview`.
- Payment line cards and live KPI cards are memoized so a single field change does not rebuild every card.
- Stale customer, payment, and payment-code responses are aborted and ignored.
- The screen shows one active payment code. Search stays aligned with that code.
- Save still revalidates on the server inside the existing transaction. After save, the form updates locally and the customer snapshot refreshes in the background. Save and new clears the form after the server acknowledges the save.
- Method-adjustment bootstrap uses the same snapshot and does not reload balances a second time.
- Debt breakdown reuses a short cache when the same window is reopened.

Financial formulas, country isolation, and save-time server validation were not changed.

## Two payment codes

The sidebar showed the active capture code. The navigator search field kept the previous code while a new preview was pending, and a late preview response could overwrite a newer country or customer. Preview requests are now generation-guarded, and the search field follows the single displayed code.

## Local calculation BEFORE / AFTER

Warm samples: 50. Times are milliseconds.

| Action | Before P50 | Before P95 | Before P99 | After P50 | After P95 | After P99 | Limit | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Amount / totals, 1 line | 0.002 | 0.007 | 0.010 | 0.002 | 0.008 | 0.018 | 100 | PASS |
| Amount / totals, 5 lines | 0.005 | 0.012 | 0.018 | 0.007 | 0.015 | 0.038 | 100 | PASS |
| Amount / totals, 20 lines | 0.019 | 0.029 | 0.044 | 0.012 | 0.036 | 0.304 | 100 | PASS |
| FIFO match, 12 orders | 0.009 | 0.019 | 0.026 | 0.009 | 0.020 | 0.029 | 100 | PASS |
| FIFO match, 180 orders | 0.063 | 0.084 | 0.221 | 0.051 | 0.086 | 0.311 | 100 | PASS |
| Financial preview | 0.012 | 0.032 | 0.042 | 0.008 | 0.027 | 0.032 | 100 | PASS |
| Net balance SSOT | 0.000 | 0.003 | 0.011 | 0.000 | 0.001 | 0.004 | 100 | PASS |
| Rate reconciliation, 180 orders | 0.151 | 0.346 | 0.511 | 0.164 | 0.380 | 0.567 | 100 | PASS |

Cold start for the same local calculations stayed under 3 ms, except rate reconciliation at 2.3 ms.

## Live actions

| Action | Before | After | Acceptance | Result |
| --- | --- | --- | --- | --- |
| Add / remove payment | local, not timed in UI | local, memoized cards | 100 ms | UI timing blocked: database unreachable |
| Change amount, currency, method, VAT, notes | local SSOT | local SSOT | 100 ms | calculation PASS; UI timing blocked |
| Open calculation details / payment card | local | local | 100 ms | UI timing blocked |
| Customer snapshot load | 3 client requests | 1 snapshot request | P95 < 1 s | live P95 blocked |
| Save | atomic transaction | atomic transaction, background refresh | P95 < 1 s | live P95 blocked |
| Save and new | waited for full customer reload | clears form after server ack | P95 < 1 s | live P95 blocked |
| Rate / method reconciliation | local preview; method window reloaded workspace | local preview; method window uses snapshot | faster open | live timing blocked |

## Database review

Could not run `EXPLAIN`, lock, or pool measurements while the pooler timed out.

From code review:

- Intake orders load payments with `orderId IN (...)`, not one query per order.
- Snapshot runs customer, orders, payments, and balances together.
- Save remains inside `prisma.$transaction`.
- Preview payment code still scans recent country codes. That path was left unchanged because live numbering could not be verified.
- Prisma pool defaults remain `connection_limit=10`, `pool_timeout=15`, `connect_timeout=15`.

## Tests

- Payment, balance, rate-reconciliation, and country isolation fixture tests: 85 passed.
- `npm run qa:country`: 12 passed.
- `npm run qa:all`: 567 tests, 547 passed, 20 failed. Nineteen failures are live database timeouts. The remaining source assertion was restored and then passed.
- `npx tsc --noEmit`: only the pre-existing QA fixture type errors.
- `npm run build`: passed, including `/api/payment-intake/snapshot`.
- Production login page `https://deliveryapp1-tan.vercel.app/admin-login` returned the WEGO ERP login screen. This branch is not deployed.
