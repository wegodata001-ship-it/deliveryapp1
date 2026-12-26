# PERFORMANCE BEFORE / AFTER

Date: 26 December 2026. Database: production project `qileqmeisvibtkvpigct`.

## What changed

| Area | Change |
| --- | --- |
| Orders list | 120 s cache now also stores commission fees. Warm hits skip collectible recalculation. |
| Cache invalidation | Payment save clears the orders-list cache and the collectible cache. |
| Cash-flow overview | Orders, paid sums, and collectible remaining are loaded once for all requested weeks. |
| Customer search | Removed the per-request console log. |
| Payment balances | One account calculation. Snapshot write no longer blocks the response, and an unchanged snapshot is not rewritten. |
| Payment orders | Customer, orders, withdrawals, and credit load in one parallel step. |
| Audit script | Cash, customer, and balances benches pass country `TR`. |

## Warm median

| Operation | Before | After | Change |
| --- | ---: | ---: | --- |
| Orders list | 1,675 ms | 2 ms | -99.9% |
| Cash-flow overview | 2,058 ms | 844 ms | -59.0% |
| Cash-flow week | 1,321 ms | 970 ms | -26.5% |
| Turkey locations | 920 ms | 903 ms | -1.9% |
| Dashboard | 409 ms | 429 ms | +5.0% |
| Customer search | not valid | 417 ms | meets 500 ms |
| Balances | not valid | 799 ms | meets 1 s |
| Cash control | not valid | 840 ms | meets 1 s |

## Cold

| Operation | Before | After | Change |
| --- | ---: | ---: | --- |
| Orders list | 6,167 ms / 87 queries | 4,242 ms / 65 queries | -31% |
| Cash-flow overview | 7,591 ms / 320 queries | 6,785 ms / 263 queries | -11% |

The 50% target is met for the two operations that were slow on a warm cache: orders list and cash-flow overview. The cold cash-flow path does not meet 50%.

## Browser after rebuild

| Screen | Median | Payload | Target |
| --- | ---: | ---: | --- |
| Home | 34 ms | 98 KB | PASS |
| Order intake | 25 ms | 71 KB | PASS |
| Orders list | 32 ms warm, one cold sample 7,125 ms | 104 KB | warm PASS |
| Payment intake shell | 797 ms | 95 KB | FAIL 500 ms |
| Cash flow shell | 37 ms | 88 KB | shell PASS; week data loaded in the browser |
| Reports | 2,026 ms | 88 KB | FAIL |
| Locations | 1,226 ms | 1.75 MB | FAIL |

Live payment intake for customer `100` still shows debt `$835.91`, credit `$0.00`, and commission `$15.00` after the load change.
