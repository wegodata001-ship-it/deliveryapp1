# PERFORMANCE AUDIT

Measured on 26 December 2026 against the live production database `qileqmeisvibtkvpigct` (Supabase pooler, EU West). The live book is small: 1 Turkey customer, 1 order, 1 payment, plus cash-flow history. A large synthetic dataset was not loaded into production.

Baseline: `docs/perf-baseline.json` at 01:41 UTC. After: `docs/perf-after.json` at 01:56 UTC. Times are server-side warm medians unless noted. Browser times are medians of three authenticated requests to the local production server.

## Table 1 — Runtime

| Screen / action | Before ms | After ms | Improvement ms | Improvement % | P50 | P95 | Status |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Orders list, warm | 1,675 | 2 | 1,672 | 99.9% | 2 | 3 | PASS |
| Orders list, cold | 6,167 | 4,242 | 1,925 | 31.2% | 4,242 | — | FAIL vs 1s / 50% |
| Cash-flow overview, warm | 2,058 | 844 | 1,214 | 59.0% | 844 | 844 | PASS vs 2s and 50% |
| Cash-flow overview, cold | 7,591 | 6,785 | 806 | 10.6% | 6,785 | — | FAIL |
| Cash-flow single week, warm | 1,321 | 970 | 351 | 26.5% | 970 | 1,049 | PASS vs 2s |
| Customer search API | not measured | 417 | — | — | 417 | 419 | PASS vs 500ms |
| Customer list | not measured | 830 | — | — | 830 | 830 | PASS vs 1s |
| Balances calc (100) | not measured | 799 | — | — | 799 | 803 | PASS vs 1s |
| Cash control page | not measured | 840 | — | — | 840 | 994 | PASS vs 1s |
| Dashboard stats, warm | 409 | 429 | -20 | -5.0% | 429 | 443 | PASS |
| Turkey locations, warm | 920 | 903 | 17 | 1.9% | 903 | 1,107 | FAIL vs 500ms window |
| Home HTML, warm | — | 34 | — | — | 34 | 47 | PASS |
| Order intake HTML | — | 25 | — | — | 25 | 30 | PASS |
| Payment intake HTML | — | 797 | — | — | 797 | 798 | FAIL vs 500ms |
| Payment intake balances API | 1,171 | 794 | 377 | 32.2% | 794 | 817 | FAIL vs 500ms |
| Payment intake orders API | 2,173 | 1,860 | 313 | 14.4% | 1,860 | 1,946 | FAIL vs 500ms |
| Reports HTML | — | 2,026 | — | — | 2,026 | 2,158 | FAIL vs 1s |
| FX differences HTML | — | 1,295 | — | — | 1,295 | 1,295 | FAIL vs 1s |
| Turkey shipments HTML | — | 1,251 | — | — | 1,251 | 1,296 | FAIL vs 1s |
| Locations HTML | — | 1,226 | — | — | 1,226 | 1,233 | FAIL; payload 1.75 MB |
| Login HTML | — | 48 | — | — | 48 | 54 | PASS |
| China / UAE cash-flow HTML | — | 19 | — | — | 19 | 21 | PASS |

Baseline cash, customer, and balances rows were invalid because the first audit omitted the country. Those rows are reported only after the audit script passed `TR`.

## Table 2 — API

| Endpoint | Before | After | Queries | Response size | Error rate | Status |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Orders list service, warm | 1,675 ms / 24 queries | 2 ms / 0 queries | 0 | page HTML 104 KB | 0 | PASS |
| Cash-flow overview, warm | 2,058 ms / 60 queries | 844 ms / 8 queries | 8 | — | 0 | PASS |
| Cash-flow overview, cold | 7,591 ms / 320 queries | 6,785 ms / 263 queries | 263 | — | 0 | FAIL |
| Customer search `/api/customers/search-fast` | — | 417–434 ms / 4 queries | 4 | 237–247 B | 0 | PASS |
| Payment balances `/api/payment-intake/balances` | 1,171 ms | 794 ms | shared account query | 281 B | 0 | FAIL vs 500ms |
| Payment orders `/api/payment-intake/orders` | 2,173 ms | 1,860 ms | sequential remote round trips | 1.4 KB | 0 | FAIL vs 500ms |
| Reports dashboard service | failed outside request scope | failed outside request scope | — | HTML 88 KB / 2.0 s | audit error only | FAIL |
| Excel / PDF export GET probes | — | 3–4 ms | — | 0 | HTTP 405 | routes require POST |

## Table 3 — Database

`EXPLAIN ANALYZE` on the live database, 26 December 2026. Execution time is the planner time inside Postgres. End-to-end latency is dominated by the remote pooler round trip of about 400 ms.

| Query | Before | After | Rows scanned | Index | Improvement |
| --- | ---: | ---: | ---: | --- | --- |
| Customer search `TR` + `ats` | — | 0.141 ms | 1 filtered | sequential scan; table has 1 row | no new index |
| Orders list `TR` latest 50 | — | 0.066 ms | 1 | `Order_customerId_countryCode_sourceCountry_status_idx` | no new index |
| Payments list `TR` latest 50 | — | 0.050 ms | 1 | sequential scan; 1 row | no new index |
| Cash week flow `TR` | — | 0.081 ms | 2 | `CashWeekFlow_countryCode_weekCode_key` | no new index |

No index was added. The current tables are too small for a new index to change the plan, and the slow path is repeated remote queries, not a missing index.

## Table 4 — Tests

| Test | Module | Expected | Actual | Status |
| --- | --- | --- | --- | --- |
| `npm run qa:all` | Financial regression | all pass | 539 / 539 | PASS |
| `npm run qa:country` | Country isolation | 12 / 12 | 12 / 12 | PASS |
| Staging guard | Security | production ref refused | production ref refused | PASS |
| `next build` | Production build | success | success, Next.js 15.5.15 | PASS |
| `tsc --noEmit` | Type check | clean | pre-existing fixture type errors in QA files | FAIL, unrelated |
| Payment intake live balance | Financial SSOT | `-$835.91` | `-$835.91`, credit `$0.00`, commission `$15.00` | PASS |
| Orders list remaining | Financial SSOT | `$835.91` | `$835.91` | PASS |
| Cash-flow week AH-154 | Cash flow | loads without error | orders `$1,515`, Turkey transfer `$202`, remaining `$1,313` | PASS |

## Bottlenecks fixed

- Orders list no longer recomputes collectible balances and commission fees on a warm cache hit. Warm time fell from 1,675 ms to 2 ms. Payment save invalidates that cache.
- Cash-flow overview loads orders, payment sums, and collectible remaining once for the week range. Warm queries fell from 60 to 8. Warm time fell from 2,058 ms to 844 ms.
- Customer search no longer writes a console log on every request.
- Payment intake balances no longer runs the customer calculation twice and no longer waits for the snapshot write. The displayed balance stayed `-$835.91`. API time fell from 1,171 ms to 794 ms.
- Payment intake order loading fetches the customer, orders, withdrawals, and credit together. API time fell from 2,173 ms to 1,860 ms.
- Snapshot updates skip the write when `balanceUsd` is already equal.

## Bottlenecks that remain

- Cash-flow cold overview is 6.8 s because each week still loads its own remote bundle (263 queries). A further gain needs one batched read for the week range, with the same formulas.
- Payment intake orders still takes 1.9 s because the remaining queries are sequential against the remote pooler.
- Reports HTML is about 2.0 s. The service audit cannot call `cookies()` outside a request.
- Locations HTML returns 1.75 MB of settlement aliases.
- FX differences and Turkey shipments HTML are about 1.3 s.
- A large synthetic dataset was not created on production. Current numbers describe the live small book plus remote round-trip cost.
