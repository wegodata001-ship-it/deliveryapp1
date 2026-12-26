# PERFORMANCE AUDIT

Date: 26 December 2026.

This audit covers the admin routes that exist in the Next.js app. Times are HTTP response times from this machine to a local production server. They are not invented LCP, query-count, or post-deploy numbers.

## Conditions

| Item | Value |
| --- | --- |
| Production path | `http://localhost:3000`, production database `qileqmeisvibtkvpigct` through the Supabase EU West pooler |
| Production book | 1 Turkey customer (`100`), 2 Turkey orders, live net `-$1,212.00` |
| Local volume | `http://localhost:3001`, PostgreSQL 17 at `127.0.0.1:55432/wego_intake`: 460 customers, 1,044 orders, 0 payments |
| Warm pooler RTT | 401–432 ms after a first sample of 1,017 ms (`tmp/measure-db-rtt.mjs`) |
| Method | 1 cold request, then 6 warm requests on production and 8 warm requests locally. `P95` with n=6 is the slowest warm sample |
| Auth | Minted admin session cookie. Tokens are not recorded |
| Target | Warm P95 under 1,000 ms for a normal page or action |
| LCP | Not captured. `PerformanceObserver` returned null |
| Query count | Not captured on the HTTP benches |
| PDF / Excel | Not timed separately. Export buttons stay off the page-load path |
| E2E | Not run. `E2E_ADMIN_USERNAME` and `E2E_ADMIN_PASSWORD` are absent, and `.env.local` does not exist |
| Mobile / desktop | Orders list was opened in the browser and showed 2 orders, total `$2,727.00`, remaining `$1,212.00`, dollar `3.6000`. A separate mobile LCP pass was not captured in this final measurement |

## What the scan found

The local realistic database is already under 1 second for every HTML page. The production path is slow when a page waits for several sequential pooler round trips of about 400 ms. Orders-list SQL on the local volume is sub-millisecond and already indexed. No new index was added.

Orders list loads one page of 50 rows, filters on the server, and calculates collectible remaining through the existing financial source of truth. Detail queries for a single order now run together with the order read.

Caches for the reports dashboard, FX difference report, and the first locations page are keyed by country, user, role, and permissions, and they are cleared when the related financial or location data changes. Alias matching now loads only the active country's aliases.

## Production warm P95 misses

| Page | Warm P50 ms | Warm P95 ms | Cold ms | Why | Required fix |
| --- | ---: | ---: | ---: | --- | --- |
| Shipment control | 464 | 1,128 | 2,396 | Most warm samples sit on one remote round trip. One of six samples reached 1,128 ms, and with n=6 that sample is P95 | Cache the country-scoped control payload with the same invalidation used for locations, or keep the parallel query and accept pooler jitter |
| Clear demo data | 819 | 1,244 | 796 | The page counts many tables in one parallel batch. The batch still costs about two remote round trips | Cache the count plan, or load it only when the operator opens the clear action |

## Production cold misses

These are first requests after process start. Warm P95 for the same pages is under 1 second except shipment control above.

| Page | Cold ms | Warm P95 ms | Why |
| --- | ---: | ---: | --- |
| Orders list | 5,204 | 37 | First request pays connection warmup plus the financial remaining calculation |
| Orders page 2 | 1,720 | 29 | First page-2 request still misses the page cache filled by page 1 when the cache key differs |
| FX differences | 10,501 | 533 | One cold sample stalled on the pooler before the 45-second report cache filled |
| Reports | 1,276 | 24 | Cold request builds the dashboard; later requests hit the country and permission cache |
| Shipment locations | 1,151 | 30 | Cold request fills the first-page cache |
| Edit requests | 9,115 | 428 | Cold request loads both request lists before the warm path settles to one round trip |
| New user | 1,652 | 402 | Cold permission map load |

## Pages checked

Home, dashboard, orders list and page 2, new order, order detail, payments list, payment intake, new payment, customers, customer detail, customer card, balances, cash flow, cash control, cash expenses, FX differences, payment-method adjustments, reconciliation, receipt control, shipments list, Turkey shipments, manual entry, shipment control, combined shipments, locations, import, shipment cash control, reports, profit and loss, documents, settings, users, new user, permissions, activity, source tables, edit requests, order edit requests, invoice cancel requests, my requests, import, login, search, capture index, orders boot, next number, and payment balances.

There is no separate commissions route and no Turkey shipment batch on the live book, so a container detail page was not timed. Commissions stay inside the existing balance response: commission `$27.00`.

China and UAE routes use the same pages with a different country scope. They were not given a second full timing pass because the live book has no China or UAE customers.

## After deployment

Vercel finished deploying `1c2ef43` at `2026-12-26T16:38:47Z`. The public login page then returned 200. Authenticated remasurement of the deployed admin pages did not succeed: the local session cookie received 307 or 401. Those responses are recorded as an incomplete post-deploy measurement.
