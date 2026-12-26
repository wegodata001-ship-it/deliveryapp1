# SLOW QUERIES REPORT

Date: 26 December 2026.

`EXPLAIN ANALYZE` was run on the local realistic database `wego_intake`, Turkey scope, 804 Turkey orders and 300 Turkey customers. It was not run against production. Production query time and query count were not instrumented in the HTTP benches.

## Local plans

| Query | Plan | Execution |
| --- | --- | ---: |
| Latest 50 Turkey orders | Index scan backward on `Order_countryCode_sourceCountry_orderDate_deletedAt_custome_idx`, then incremental sort | 0.383 ms |
| Turkey order count | Sequential scan of 804 matching rows, 240 removed | 0.340 ms |
| Turkey status KPI group | Sequential scan and hash aggregate | 0.365 ms |
| Lean Turkey order rows used by the list summary | Sequential scan, 804 rows | 0.277 ms |
| Turkey customers page | Index scan on `Customer_displayName_idx` | 0.106 ms |

Planning time for the latest-50 query was 1.508 ms. Shared buffers were already warm.

No new index was added. At this volume the sequential scans are sub-millisecond. An index would not remove the production pooler round trip.

## Production slowness

Warm `SELECT 1` samples were 401, 408, 401, 425, 403, 432, and 408 ms after a first sample of 1,017 ms. A page that waits for queries one after another therefore spends about 400 ms per wave.

The changes that remove waves:

- Orders list, KPI, count, page rows, edit requests, payment sums, collectible remaining, and commission fees run in parallel groups.
- Collectible remaining loads balances, credits, orders, and payment sums together.
- Order creator options use one user query.
- Shipment control loads records, aliases, batches, zones, couriers, batch expenses, expense labels, and users together.
- Alias lookup is filtered by `countryCode` and cached per country for 30 seconds.
- Reports dashboard, FX differences, and the first locations page use a 45-second in-process cache keyed by country, user, role, and permission keys.
- Profit and loss loads status labels, orders, expenses, and known week-flow rows together.
- Prisma connection limit default is 10.

## Remaining slow paths

| Path | Measured | Cause |
| --- | --- | --- |
| Orders list cold | 5,204 ms | First request still pays pooler warmup and the financial remaining read. Warm P95 is 37 ms |
| Shipment control warm P95 | 1,128 ms | P50 is 464 ms. One warm sample crossed 1 second |
| Clear demo data warm P95 | 1,244 ms | Parallel counts across many tables still take about two remote round trips |
| Reports cold | 1,276 ms | Dashboard cache is empty on the first request. Warm P95 is 24 ms |
| Edit requests cold | 9,115 ms | First combined request list. Warm P95 is 428 ms |
| FX differences cold | 10,501 ms | One cold sample. Warm P95 is 533 ms after the report cache fills |
