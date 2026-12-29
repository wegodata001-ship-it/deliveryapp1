# Payment intake performance

Date: 29 December 2026.

Branch: `feature/payment-intake-perf`.

Measurements used the isolated local database `wego_intake` on `127.0.0.1:55440` and Next.js on port 3001. Production books were not written.

## What changed

- Customer selection loads one verified snapshot: customer, orders, payments, open debt, credit, commissions, and planned methods.
- Independent snapshot queries run in parallel. Duplicate in-flight snapshot requests share one promise.
- Draft amount, currency, method, VAT, notes, add/remove payment, calculation details, and card open/close stay local. Preview uses `projectCustomerNetBalanceUsd` and `buildPaymentPreview`.
- Payment line cards, KPI cards, and the orders table are memoized. The orders table virtualizes after 80 rows.
- Method adjustment and debt breakdown reuse the loaded snapshot. Save still revalidates on the server.
- The screen shows one active payment code. Stale customer, week, country, and payment responses are aborted.
- Save runs in one transaction, batch-updates changed method balances, and returns JSON from `/api/payment-intake/save` so the page does not fully refresh.
- Save and new clears the form after the server acknowledges the save.

Financial formulas, permissions, and country isolation were not changed.

## Two payment codes

The sidebar showed the active capture code. The navigator search field kept the previous code while a new preview was pending, and a late preview response could overwrite a newer country or customer. Preview requests are now generation-guarded, and the search field follows the single displayed code.

## Local calculation BEFORE / AFTER

Warm samples: 50. Times are milliseconds.

| Action | Before P50 | Before P95 | Before P99 | After P50 | After P95 | After P99 | Limit | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Amount / totals, 1 line | 0.002 | 0.007 | 0.010 | 0.002 | 0.008 | 0.018 | 100 | PASS |
| Amount / totals, 5 lines | 0.005 | 0.012 | 0.018 | 0.007 | 0.015 | 0.038 | 100 | PASS |
| Amount / totals, 20 lines | 0.019 | 0.029 | 0.044 | 0.012 | 0.036 | 0.304 | 100 | PASS |
| FIFO match, 10,000 orders | — | — | — | — | 2.287 | — | 100 | PASS |
| Method adjust, 10,000 orders | — | — | — | — | 4.604 | — | 100 | PASS |
| Financial preview | 0.012 | 0.032 | 0.042 | 0.008 | 0.027 | 0.032 | 100 | PASS |
| Net balance SSOT | 0.000 | 0.003 | 0.011 | 0.000 | 0.001 | 0.004 | 100 | PASS |
| Real 10,000-order method plan | — | — | — | — | 16.141 | — | 100 | PASS |
| Real 10,000-order method bootstrap | — | — | — | — | 2.765 | — | 100 | PASS |

Browser local actions stayed under 100 ms: add payment 0.6 ms, amount 0–42.5 ms, currency 0.2 ms, method 0 ms, notes 37.6 ms, calculation details 0 ms.

## Customer snapshot load

In-process warm P95, milliseconds.

| Customer | Before P50 | Before P95 | Before P99 | After P50 | After P95 | After P99 | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| LPERF10 | 9.02 | 15.59 | 15.59 | 10.93 | 34.26 | 34.26 | PASS |
| LPERF100 | — | 13.00 | — | 5.40 | 7.71 | 7.71 | PASS |
| LPERF1000 | — | 50.86 | — | 15.35 | 16.15 | 16.15 | PASS |
| LPERF10000 | 1205.31 | 1338.81 | 1338.81 | 110.93 | 120.99 | 120.99 | PASS |

HTTP snapshot after the change, warm samples:

| Customer | Cold | Warm P50 | Warm P95 | Warm P99 | Limit | Result |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| LPERF10 | 100.07 | 109.64 | 489.61 | 489.61 | 1000 | PASS |
| LPERF100 | 118.25 | 127.58 | 354.69 | 354.69 | 1000 | PASS |
| LPERF1000 | 1446.91 | 205.80 | 816.90 | 816.90 | 1000 | PASS |
| LPERF10000, 20 warm samples | 1094.06 | 374.84 | 741.53 | 846.43 | 1000 | PASS |

The 10,000-order HTTP P95 is under 1 s. Cold start for that customer was 1.09 s and is reported separately from warm P95.

## Reconciliation windows

| Action | Before 10,000-order P95 | After | Result |
| --- | ---: | ---: | --- |
| Method-adjust snapshot reload | 1768.24 | local bootstrap from loaded orders, P95 2.765 | PASS |
| Debt breakdown | 658.15 | seed orders from the loaded snapshot, in-process P95 623.68 | uses loaded data |
| Rate reconciliation, local | 0.346 | 0.380 | PASS |

Opening a reconciliation window no longer reloads the full customer workspace. Save still revalidates on the server.

## Save

HTTP save after the change. Times are milliseconds.

| Scenario | Cold | Warm P50 | Warm P95 | Warm P99 | Limit | Result |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| 1 line, 100 orders | 1465.08 | 160.23 | 181.07 | 181.07 | 1000 | PASS |
| 5 lines, 1,000 orders | 221.94 | 221.32 | 834.32 | 834.32 | 1000 | PASS |
| 20 lines, 1,000 orders | 266.42 | 241.31 | 424.00 | 424.00 | 1000 | PASS |
| Multiple methods, 1,000 orders | 448.22 | 296.01 | 355.43 | 355.43 | 1000 | PASS |
| Multiple currencies, 1,000 orders | 250.78 | 237.36 | 704.28 | 704.28 | 1000 | PASS |
| 10,000-order history | 725.72 | 615.01 | 677.21 | 677.21 | 1000 | PASS |

Before the save-path change, a 1,000-order save was about 2.8 s P95 and a 10,000-order save hit the 5 s transaction timeout. After batch persist, one coordinated order load, and JSON save without a page refresh, every measured save P95 is under 1 s.

UI save on LPERF100: one code `TR-P-000147` before save, `TR-P-000148` after save-and-new, customer kept, debt moved from `-$855.00` to `-$845.00`, no full page refresh.

LPERF10000 integrity after repeated $10 saves: 38 payments, 38 codes, amount sum $380, breakdown paid $380, remaining $99,620, 38 completed orders.

## Database review

Isolated PostgreSQL on port 55440.

- 10,000-order query `EXPLAIN` about 7.1 ms using `Order_customerId_idx`.
- Breakdown join about 5.3 ms.
- Save no longer updates `OrderPaymentBreakdown` one row at a time. Changed rows are updated in batches of 250.
- Collectible remaining loads orders with one country-scoped SQL query.
- Save loads customer orders, breakdowns, debt, and remaining once, then matches locally.
- Transaction timeout for save is 15 s. Measured 10,000-order saves finished under 1 s.
- Prisma pool defaults remain `connection_limit=10`, `pool_timeout=15`, `connect_timeout=15`.

## Tests

- `npm run qa:all`: 582 passed, 0 failed.
- `npm run qa:country`: 12 passed.
- `npx tsc --noEmit`: only the pre-existing QA fixture type errors.
- Production build: passed.
