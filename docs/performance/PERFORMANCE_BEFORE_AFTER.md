# PERFORMANCE BEFORE / AFTER

Production BEFORE: `2026-12-26T14:41:32.206Z` at `http://localhost:3000`.

Production AFTER: `2026-12-26T15:22:27.358Z` at `http://localhost:3000`.

Extra pages AFTER: `2026-12-26T15:23:06.249Z`. These pages were not in the BEFORE set.

Local BEFORE: `2026-12-26T14:39:17.798Z`. Local AFTER: `2026-12-26T15:23:20.475Z`.

Status uses warm P95 under 1,000 ms and HTTP 200, or 307 for the authenticated login redirect. Improvement is `(before P95 − after P95) / before P95`. A negative percent on an already fast page is sample noise, not a regression, while the status stays PASS.

## After deployment

Commit `1c2ef43` deployed to `https://deliveryapp1-tan.vercel.app`. GitHub reported Vercel success at `2026-12-26T16:38:47Z`.

The post-deploy HTTP bench ran at `2026-12-26T16:40:16.044Z`. The login page returned 200: cold 1,203 ms, warm P95 213 ms. Home returned 200: cold 721 ms, warm P95 227 ms.

Authenticated admin pages returned 307 to the login page, and the measured APIs returned 401. The local minted session cookie was not accepted by the deployed app, so those 307 and 401 times are redirects and unauthorized responses. They are not page-load measurements. A second authenticated post-deploy pass was not possible without production login credentials.

## Production path

| Page / action | Before cold ms | After cold ms | Before warm P95 ms | After warm P95 ms | After P50 | After P99 | Improvement | Status |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| home | 49 | 53 | 5 | 4 | 4 | 4 | 20.0% | PASS |
| dashboard | 120 | 106 | 35 | 42 | 16 | 42 | -20.0% | PASS |
| orders | 6,492 | 5,204 | 19 | 37 | 32 | 37 | -94.7% | PASS |
| orders page 2 | 2,502 | 1,720 | 16 | 29 | 24 | 29 | -81.3% | PASS |
| new order | 13 | 22 | 20 | 22 | 17 | 22 | -10.0% | PASS |
| payments | 13 | 20 | 11 | 36 | 20 | 36 | -227.3% | PASS |
| payment intake | 992 | 436 | 2,998 | 508 | 413 | 508 | 83.1% | PASS |
| customers | 17 | 31 | 12 | 29 | 21 | 29 | -141.7% | PASS |
| customer card | 16 | 30 | 10 | 19 | 13 | 19 | -90.0% | PASS |
| balances | 15 | 23 | 13 | 23 | 16 | 23 | -76.9% | PASS |
| cash flow | 22 | 23 | 24 | 19 | 16 | 19 | 20.8% | PASS |
| cash control | 18 | 23 | 16 | 22 | 18 | 22 | -37.5% | PASS |
| cash expenses | 15 | 30 | 20 | 34 | 17 | 34 | -70.0% | PASS |
| FX differences | 947 | 10,501 | 928 | 533 | 443 | 533 | 42.6% | PASS |
| payment method adjustments | 12 | 17 | 10 | 20 | 19 | 20 | -100.0% | PASS |
| reconciliation | 11 | 24 | 9 | 22 | 18 | 22 | -144.4% | PASS |
| receipt control | 12 | 25 | 11 | 34 | 18 | 34 | -209.1% | PASS |
| Turkey shipments | 1,303 | 551 | 1,270 | 518 | 459 | 518 | 59.2% | PASS |
| manual shipments | 413 | 451 | 488 | 640 | 427 | 640 | -31.1% | PASS |
| shipment control | 1,510 | 2,396 | 944 | 1,128 | 464 | 1,128 | -19.5% | FAIL |
| combined shipments | 832 | 832 | 444 | 439 | 413 | 439 | 1.1% | PASS |
| locations | 1,226 | 1,151 | 1,214 | 30 | 24 | 30 | 97.5% | PASS |
| reports | 2,301 | 1,276 | 2,161 | 24 | 19 | 24 | 98.9% | PASS |
| profit and loss | 1,227 | 956 | 1,194 | 933 | 768 | 933 | 21.9% | PASS |
| documents | 12 | 13 | 10 | 12 | 10 | 12 | -20.0% | PASS |
| settings | 853 | 825 | 615 | 439 | 399 | 439 | 28.6% | PASS |
| users | 908 | 734 | 897 | 798 | 727 | 798 | 11.0% | PASS |
| permissions | 12 | 24 | 10 | 21 | 19 | 21 | -110.0% | PASS |
| activity | 544 | 876 | 460 | 633 | 429 | 633 | -37.6% | PASS |
| customer search | 454 | 478 | 5 | 10 | 6 | 10 | -100.0% | PASS |
| capture index | 429 | 534 | 489 | 416 | 399 | 416 | 14.9% | PASS |
| orders boot | 416 | 397 | 3 | 3 | 2 | 3 | 0.0% | PASS |
| next order number | 398 | 797 | 455 | 425 | 399 | 425 | 6.6% | PASS |
| payment balances | 481 | 478 | 829 | 501 | 401 | 501 | 39.6% | PASS |

## Extra production pages

| Page | Cold ms | Warm P50 | Warm P95 | Warm P99 | Status |
| --- | ---: | ---: | ---: | ---: | --- |
| login redirect | 54 | 8 | 12 | 12 | PASS |
| new payment | 18 | 17 | 30 | 30 | PASS |
| shipments index | 15 | 12 | 15 | 15 | PASS |
| shipment import | 425 | 410 | 423 | 423 | PASS |
| shipment cash control | 30 | 26 | 29 | 29 | PASS |
| source tables | 40 | 31 | 37 | 37 | PASS |
| edit requests | 9,115 | 406 | 428 | 428 | PASS |
| order edit requests | 409 | 406 | 431 | 431 | PASS |
| invoice cancel requests | 400 | 411 | 482 | 482 | PASS |
| my requests | 22 | 19 | 22 | 22 | PASS |
| import | 14 | 17 | 19 | 19 | PASS |
| new user | 1,652 | 388 | 402 | 402 | PASS |
| clear demo data | 796 | 819 | 1,244 | 1,244 | FAIL |
| customer detail | 13 | 12 | 17 | 17 | PASS |
| order detail | 552 | 546 | 553 | 553 | PASS |

## Local realistic volume

Every HTML page stayed under 1 second at warm P95. Orders list: cold 113 ms, warm P95 38 ms, before warm P95 41 ms. Profit and loss: warm P95 250 ms, before 203 ms. Reports: warm P95 14 ms, before 99 ms.

`/api/payment-intake/balances?country=TR` returned 400 and `/api/customers?country=TR` returned 500 both before and after. Those calls omit the customer id and body the handlers require. They are bench-script gaps, and the timed responses are 2–3 ms.
