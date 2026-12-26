# Order intake performance

Date: 26 December 2026.

## Scope

Order capture open, customer search, form calculations, database save, and the full save-and-UI path.

The 100-save benchmark ran on an isolated local PostgreSQL database with 460 customers and 840 existing orders across Turkey, China, and UAE. Production books were not used for those writes. Production still had 2 orders after the benchmark.

A separate production-pooler measurement timed the new atomic write inside a transaction that rolled back. The counter and order count were unchanged.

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

## Test database, 100 saves

Warm start, after one cold sample.

| Action | Before P95 | After P95 | Change | Result |
| --- | ---: | ---: | ---: | --- |
| Open boot | 12 ms | 21 ms | — | PASS 300 ms |
| Customer search | 25 ms | 15 ms | -40% | PASS 200 ms |
| Form calculation | 0.001 ms | 0.001 ms | — | PASS 50 ms |
| Database save (action) | 39 ms | 9 ms | -77% | PASS 700 ms |
| Full save and UI | 62 ms | 21 ms | -66% | PASS 1,000 ms |
| Save and new number | included in full save | 21 ms | — | PASS 1,000 ms |

Cold start on the same database:

| Action | Before | After |
| --- | ---: | ---: |
| Full save | 225 ms | 56 ms |
| Customer search | 51 ms | 154 ms |
| Next order number | 19 ms | 21 ms |

Percentiles for the 100 after-saves: P50 13 ms, P95 21 ms, P99 27 ms, max 50 ms.

## Production pooler path

Measured from this machine to the production pooler. This is the slower path because each database round trip is about 390 ms.

| Layer | Before | After | Result |
| --- | ---: | ---: | --- |
| Customer lookup | 469 ms P95 | inside the atomic write | — |
| Number allocation | 403 ms P95 | inside the atomic write | — |
| Nested create transaction | 1,438 ms P95 | 518 ms P95, rolled back | PASS 700 ms |
| Sequential save estimate | 1,847 ms P95 | about 400–520 ms | PASS 1,000 ms |
| Uncached exact customer search | 517 ms P95 | 391 ms | remote path still above 200 ms |
| Cached customer search | — | 4 ms P95 | PASS |
| Capture index | 510 ms P95 | 391 ms | preload, then local search |

After the country index is loaded, the form searches that index and does not wait for the remote query. The typed code `TR0001` resolved to the Turkey customer in the open window.

## Financial check

A saved test order kept:

- Amount `$100.00`, commission `$1.00`, total `$101.00`
- Snapshot rate base `3.4000`, fee `0.1000`, final `3.5000`
- Country `TR` / source `TURKEY`
- Cash breakdown remaining `$101.00`, paid `$0.00`
- Payment plan `ACTIVE`
- One `ORDER_CREATED` audit row
- No China or UAE rows from the Turkey save loop

The browser save showed the success text only after the button left the sending state.

## Tests and build

- Country isolation: 12 / 12
- Financial regression `qa:all`: 539 / 539
- TypeScript: no new errors. Existing QA fixture type errors remain.
- Production build: succeeded
