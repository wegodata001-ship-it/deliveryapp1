# Customer balance filter by order status

Date: 29 December 2026.

## Business rule

Customer debt includes remaining balances of executed orders only.

| Order state | Customer debt | Payment intake |
| --- | --- | --- |
| New / open (`OPEN`) | Excluded | Still collectible |
| Cancelled | Excluded | Not collectible |
| Completed / operationally completed | Remaining after payments | Collectible if remaining |
| Partial payment on a completed order | Remaining only | Remaining only |
| Fully paid completed order | `$0.00` | `$0.00` |
| Customer credit | Shown separately by the existing exclusive-books SSOT | Unchanged |

When a payment is allocated to an open order, the existing save path still moves that order to `COMPLETED`. After that, remaining debt is order total minus allocated payment. Payment intake collectible amount is SSOT debt plus remaining of orders that are not yet in customer debt, so an open-only customer can still pay without the receipt being forced to credit.

## BEFORE

The shared calculator counted every non-cancelled order:

- Open unpaid `$1,000.00` → customer debt `$1,000.00`
- Cancelled unpaid `$800.00` → excluded already
- Completed unpaid `$500.00` → `$500.00`
- Combined fixture (open 1000 + cancelled 400 + completed 700 + partial remaining 350 + paid 0) → `$2,050.00`

Live database BEFORE totals were not measured. The Supabase pooler `aws-0-eu-west-1.pooler.supabase.com:6543` did not accept connections.

## AFTER

Same fixture, shared SSOT:

- Open unpaid `$1,000.00` → customer debt `$0.00`, intake collectible `$1,000.00`
- Cancelled unpaid `$800.00` → `$0.00`
- Completed unpaid `$500.00` → `$500.00`
- Partial completed `$500.00` paid `$200.00` → `$300.00`
- Fully paid completed → `$0.00`
- Combined fixture → customer debt `$1,050.00`, intake collectible `$2,050.00`
- Credit `$120.00` with no executed debt → net `+$120.00`

Balances summaries and the table both read `getCustomerAccountBalancesMany`. Ledger header uses the same SSOT. PDF/Excel remaining uses `accounts.openDebtUsd`. Week and country scopes are unchanged: current debt versus a week/date cutoff remain separate.

## Unchanged

- No orders deleted
- Historical payments, commissions, and dollar rates unchanged
- Order intake code unchanged
- `projectCustomerNetBalanceUsd` formula unchanged
- Country isolation unchanged
