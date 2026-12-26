# Order intake performance

Date: 26 December 2026.

## Scope

Order capture open, customer search, form calculations, database save, full save with UI update, and save-and-new.

The 100-save benchmark ran on an isolated local PostgreSQL database with 460 customers and 840 existing orders across Turkey, China, and UAE. Production books were not used for those writes. Production still had 2 orders after the benchmark.

A separate production-pooler measurement timed the new atomic write inside a transaction that rolled back. The counter and order count were unchanged.

## Layer measurements

Warm production-pooler round trip from this machine is about 390 ms. That RTT dominates remote reads and writes.

| Layer | Before | After | Notes |
| --- | ---: | ---: | --- |
| Frontend rendering / boot | 12 ms P95 local | 21 ms P95 local | Window open stays under 300 ms |
| API / server action save | 39 ms P95 local | 9 ms P95 local | Action time from `X-Capture-Action-Ms` |
| Authentication | JWT session, no extra user lookup on boot/next-number | same | Embedded admin session skips the user table |
| Database queries | Nested create P95 1,438 ms on the pooler | Atomic write P95 518 ms on the pooler | Customer check, counter, order, breakdown, and plan in one statement |
| Financial calculations | 0.001 ms P95 | 0.001 ms P95 | `computeFromUsdAmount` stays in JS |
| Cache invalidation | Full page refresh on the minimal panel | Orders list and balances events only | Capture form does not call `router.refresh` |
| Network latency | Pooler SELECT 1 warm 389–412 ms | same host RTT | Local test DB has no pooler RTT |

## Test database, 100 saves

Warm start, after one cold sample. Full save is the HTTP time of `POST /api/orders/capture`.

| Action | Before P50 | Before P95 | Before P99 | Before max | After P50 | After P95 | After P99 | After max | Change P95 | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Open boot | 8 ms | 12 ms | 13 ms | 13 ms | 7 ms | 21 ms | 26 ms | 26 ms | — | PASS 300 ms |
| Customer search | 14 ms | 25 ms | 28 ms | 28 ms | 7 ms | 15 ms | 15 ms | 15 ms | -40% | PASS 200 ms |
| Form calculation | 0 | 0.001 ms | 0.002 ms | 0.003 ms | 0 | 0.001 ms | 0.003 ms | 0.003 ms | — | PASS 50 ms |
| Database save (action) | 25 ms | 39 ms | 60 ms | 60 ms | 4 ms | 9 ms | 15 ms | 45 ms | -77% | PASS 700 ms |
| Full save and UI | 41 ms | 62 ms | 77 ms | 87 ms | 13 ms | 21 ms | 27 ms | 50 ms | -66% | PASS 1,000 ms |
| Save and new number | 41 ms | 62 ms | 77 ms | 87 ms | 13 ms | 21 ms | 27 ms | 50 ms | -66% | PASS 1,000 ms |

Cold start on the same database:

| Action | Before | After | Result |
| --- | ---: | ---: | --- |
| Open boot | 112 ms | 269 ms | PASS 300 ms |
| Next order number | 19 ms | 21 ms | PASS |
| Customer search | 51 ms | 154 ms | PASS 200 ms |
| Capture index | 45 ms | 35 ms | PASS |
| Full save | 225 ms | 56 ms | PASS 1,000 ms |
| Database save (action) | 204 ms | 30 ms | PASS 700 ms |

## Production pooler path

| Action | Before | After | Change | Result |
| --- | ---: | ---: | ---: | --- |
| Nested create transaction | 1,438 ms P95 | — | — | BEFORE above 1 s |
| Sequential save estimate | 1,847 ms P95 | — | — | BEFORE above 1 s |
| Atomic database write, rolled back | — | 518 ms P95 | -72% vs nested create | PASS 700 ms |
| Full save gate | 1,847 ms P95 estimate | about 400–520 ms write | — | PASS 1,000 ms |
| Uncached exact remote search | 517 ms P95 | 391 ms | -24% | Remote path still above 200 ms |
| Cached remote search | — | 4 ms P95 | — | PASS |
| Local capture-index search after preload | — | under 200 ms in the form | — | PASS 200 ms |

After the country index is loaded, the form searches that index and does not wait for the remote query. Uncached remote search on the pooler remains above 200 ms and is reported separately from the form path.

## What changed

- Order create, number allocation, payment breakdown, and payment plan are written in one SQL statement.
- Customer lookup stays inside that statement. A missing customer still uses the existing create-if-needed path.
- Payment-plan history is written after the order commit, together with the order-created audit.
- Customer search uses the country capture index immediately when it already has a hit.
- Repeat remote searches are cached for 15 seconds, keyed by country and query.
- Settings, week, dollar rate, next order number, and the customer index are preloaded with the admin shell.
- Document linking runs after the order is saved and shows its own status.
- The minimal capture panel refreshes the orders list instead of reloading the page.
- Success is shown only after the capture API returns a saved order.

## Financial check

A saved test order kept:

- Amount `$100.00`, commission `$1.00`, total `$101.00`
- Snapshot rate base `3.4000`, fee `0.1000`, final `3.5000`
- Country `TR` / source `TURKEY`
- Cash breakdown remaining `$101.00`, paid `$0.00`
- Payment plan `ACTIVE`
- One `ORDER_CREATED` audit row
- No China or UAE rows from the Turkey save loop

The browser save of `TR-154-0803` wrote the same financial snapshot. The success text appeared after the button left the sending state. The page URL stayed `/admin?country=TURKEY`.

## Tests and build

- Country isolation: 12 / 12
- Financial regression `qa:all`: 539 / 539
- TypeScript: no new errors. Existing QA fixture type errors remain.
- Production build: succeeded
