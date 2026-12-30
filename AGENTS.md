# WEGO DELIVER

## COUNTRY ISOLATION — NON-NEGOTIABLE RULE

Every country is an independent business and financial environment.

All country-dependent financial operations must be explicitly scoped by country.

Cross-country payment allocations, balance calculations, commission offsets, cashflow movements and financial aggregation are strictly forbidden unless an explicitly authorized business operation defines otherwise.

Country isolation must be enforced at the backend, database query, service, calculation, cache and UI levels.

Any future change must preserve country isolation and pass the Country Isolation Regression Tests.

- Source of truth: `CountryScope` and `requireExplicitCountryScope` in `src/lib/country-data-scope.ts`.
- Work countries: `TR` Turkey, `CN` China, `AE` UAE. `CH` normalizes to `CN`.
- `DEFAULT_WORK_COUNTRY` may restore navigation only. Financial calculations, queries, saves, caches, and exports require an explicit country.
- The same customer has separate books in each country. Credit in one country does not close debt in another.
- Fixture regression: `npm run qa:country`. A failure blocks `next build` through `prebuild`.
- Do not rebuild the country mechanism, split the database, change Prisma for this rule, or auto-assign a country to historical rows.

## Customer net balance

The payment-intake card is **יתרת לקוח**. It shows the customer's real net balance after the draft payment, including debt and credit.

- Source of truth: `projectCustomerNetBalanceUsd` in `src/lib/customer-account-balances-shared.ts`.
- Display: `formatCustomerNetBalanceUsd`. Negative is debt, positive is credit, zero is balanced.
- Colors follow meaning: debt red, credit green, balanced blue.
- Do not display net customer balance with `Math.max(0, balance)`.
- Do not show collectible debt in place of net customer balance.
- Order-level remaining to pay stays a separate collectible amount and may stay non-negative.
- Prior credit is offset once through `normalizeExclusiveCustomerBooks`. Do not add a second local net calculation on the payment screen.
- Editing, saving, deleting, or refreshing a payment must not hide an existing credit balance.
- After a successful save, the form is the saved capture. Set the saved baseline to the saved total so the same amount is not applied again on top of refreshed books.

## Payment intake

- Overpayment is credit, never `$0.00` / מאוזן. Debt $1,700 paid $1,800 → `+$100.00`.
- Preview, saved books, ledger, and balances use `projectCustomerNetBalanceUsd`.
- Compare payment and debt in the same currency before conversion. ILS bank transfer uses VAT-inclusive ILS debt; other ILS methods use net ILS (`usd * rate`). Convert remainder with the existing intake FX rules.
- Auto-match includes cash, bank transfer, credit, checks, and other methods, including combinations. FIFO stays the allocation order.
- A valid overpayment is not blocked. Show the surplus, close the debt, and keep the remainder as customer credit unless the user chooses commission.
- A customer with no orders, all orders paid, or no open debt can still pay. Save the receipt for cash-flow and record customer credit. Do not create a fake order.
- Every captured method stays separate in intake totals, save, reload, ledger, and cash-flow control. Reloading a saved credit, check, or combined capture must restore that method, not cash.
- FIFO sibling rows share `paymentNumber`. Cash-flow and cash-control count the intake once from the primary `methodAllocations`. Do not add sibling `amountUsd` on top of that intake.
- Editing a saved payment replaces that same capture. Restore the debt and method remaining that capture already closed, then save again under the same `paymentCode` / `paymentNumber`.
- Cancelling a payment restores `OrderPaymentBreakdown` paid/remaining for that capture.
- Order method paid is the sum of that order's payment rows. Do not write the full intake `methodAllocations` onto the primary order.
- After save, the form is the saved capture. Set the saved baseline to the saved total so preview does not apply that amount again on refreshed books.
- Ledger running balance counts each capture once. A no-order receipt already includes the credit amount; do not add the matching `CUSTOMER_CREDIT` row again. Overpayment after order allocation still adds the separate credit surplus.
- Balances payment totals count a no-order STANDARD receipt once. Do not add the same amount again from available credit.

## Overpayment detection

- One SSOT: `computePaymentOverpayment(collectibleDebtUsd, currentNetPaymentUsd)`.
- Collectible debt includes OPEN remaining through `resolvePaymentPreviewCollectibleDebt`. SSOT debt 0 does not mean the intake debt is 0.
- Detection does not depend on payment method or original currency. ILS bank, credit, and check still compare in ILS, then convert the surplus with the existing intake FX rules.
- Three states: remaining debt, exact balanced payment, or overpayment. Do not show מאוזן while untreated surplus exists.
- Live header KPI and the bottom customer-balance card use the same projected `projectCustomerNetBalanceUsd`.
- Overpayment, planned-method deviation, and ILS rate mismatch stay independent. Show surplus and the ILS rate block together. USD-only payments are not blocked by a rate mismatch.
- Save, save-and-new, auto-match confirm, and close-with-payment open `זוהה תשלום יתר` until the user chooses credit or commission. Cancel writes nothing.
- Changing amount, method, currency, VAT, rate, week, customer, or selected orders requires a fresh surplus calculation and approval.
- Keeping surplus as credit records USD cash credit and keeps the original receipt method.
- Permanent regression: `src/lib/payment-overpayment-method-matrix.qa.test.ts`. A failure blocks the change.
