# FINANCIAL REGRESSION REPORT

Date: 26 December 2026.

## Automated result

`npm run qa:all`: 539 tests, 81 suites, 0 failures. The suite covers orders, payments, debt, credit, commissions, VAT, method matching, dollar-rate matching, FX differences, FX purchases, negative balances, Turkey transfers, cash control, cash flow, IL/PS balances, and country separation.

The same suite was run again after the payment-intake load change. Result: 539 / 539.

## Live books, Turkey

Customer `100`, name מוחמד, country `TR`.

| Item | Value |
| --- | --- |
| Order | `TR-154-0005`, amount `$1,500.00`, commission `$15.00`, total `$1,515.00` |
| Payment | `TR-P-000001`, `$679.09` / ₪2,100, mixed |
| Open debt | `$835.91` |
| Credit | `$0.00` |
| Net balance | `-$835.91` |
| Commission balance | `$15.00` |

Payment intake, the orders list, and the balances API all returned this net balance after the optimization. China and UAE have 0 customers, 0 orders, and 0 payments.

## Cash-flow week AH-154, Turkey

The screen loaded:

- Orders `$1,515.00`
- Bank ILS receipts ₪2,100.00
- Bank USD receipts `$100.00`
- PS dollar box `$46.66`
- PS shekel box ₪-2,106.00
- Turkey transfers `$202.00`
- Remaining to transfer `$1,313.00`

These figures were not rewritten by the performance changes. The negative PS shekel box is existing cash-flow state.

## Formula protection

`projectCustomerNetBalanceUsd` remains the net-balance source. The payment-intake response now derives the internal signed balance from the same account totals: payments + withdrawals − orders. It no longer runs a second identical query. The displayed value stayed `-$835.91`.

## Not proven on a large book

The automated tests use fixtures. The live database has one open Turkey book. A large synthetic production load was not created.
