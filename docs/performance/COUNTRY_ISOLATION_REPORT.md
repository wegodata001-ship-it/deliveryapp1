# COUNTRY ISOLATION REPORT

Date: 26 December 2026.

`npm run qa:country`: 12 / 12 passed. The same 12 tests passed again as `prebuild` before `next build`.

| Test | Result |
| --- | --- |
| Turkey order filter excludes China and UAE | PASS |
| China payment filter excludes Turkey | PASS |
| One customer keeps three independent books | PASS |
| Cross-country allocation is blocked | PASS |
| Debt reset in one country leaves the others | PASS |
| FX purchase and transfer stay in one drawer | PASS |
| Payment edit and delete stay in their country | PASS |
| Cache keys and stale responses stay on the active country | PASS |
| Exports name the active country | PASS |
| Missing country stops the financial action | PASS |
| Unscoped historical rows stay unchanged | PASS |
| Net balance uses the shared formula in every country | PASS |

## Live counts

| Country | Customers | Orders | Payments | Cash-week rows |
| --- | ---: | ---: | ---: | ---: |
| TR | 1 | 1 | 1 | 2 (`AH-154`, `AH-155`) |
| CN | 0 | 0 | 0 | 1 (`AH-154`) |
| AE | 0 | 0 | 0 | 1 (`AH-154`) |

China and UAE cash-week rows are empty week shells, not customer books. Browser loads of China and UAE cash-flow HTML returned 200 in 19 ms. Turkey payment intake and the Turkey orders list stayed on `TURKEY`.

Cache keys used by the new orders-list and collectible caches include the country scope. A payment save clears those caches for the active process.
