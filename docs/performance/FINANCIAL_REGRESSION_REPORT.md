# FINANCIAL REGRESSION REPORT

Date: 26 December 2026.

## Automated result

`npm run qa:country`: 12 tests, 0 failures. This also runs as `prebuild`.

`npm run qa:all`: 539 tests, 81 suites, 0 failures. The suite covers orders, payments, debt, credit, commissions, VAT, method matching, dollar-rate matching, FX differences, FX purchases, cash control, cash flow, and country separation.

`npx tsc --noEmit` still reports only the pre-existing QA fixture type errors. No new source error was introduced.

`npm run build` completed after the country isolation prebuild.

End-to-end Playwright was not run. The admin username and password variables are not present.

## Live books, Turkey

Checked after the final local production-path measurement with `GET /api/payment-intake/balances` for customer `100`, country `TR`.

| Item | Value |
| --- | --- |
| Customer | `100` |
| Net balance | `-$1,212.00` |
| Financial status | `DEBT` |
| Commission balance | `$27.00` |
| Credit | `$0.00` |
| Orders before commission | `$2,700.00` |
| Orders including commission | `$2,727.00` |
| Payments | `$1,515.00` |
| Withdrawals | `$0.00` |

The orders list in the browser showed 2 orders, total `$2,727.00`, remaining `$1,212.00`, and dollar rate `3.6000`. Order `TR-154-0006` opened as customer מוחמד, status open, amount `$1,200.00`, commission `$12.00`, total `$1,212.00`.

The reports customer list showed only מוחמד `(100)` for the Turkey filter. Shipment control loaded Turkey zones. No rows were deleted or moved between countries.

## What stayed unchanged

- Net balance still comes from `projectCustomerNetBalanceUsd`.
- Collectible remaining still uses `calculateCustomerBalances`, customer credit, and FIFO remaining.
- Payment allocations, commissions, FX calculations, PS and IL drawers, and movement history were not rewritten.
- Country caches include the country code and the caller's permissions.
- Alias matching now reads aliases for the requested country only.

## Not proven here

The automated tests use fixtures. The live production book is one Turkey customer. The local 1,044-order database has no payments, so it does not prove live payment allocation. A production data reset was not run.

The live balance check above was taken against the local production-path server after the final build. The deployed site rejected the same minted session with 401, so the live balance was not re-read from Vercel in this pass.
