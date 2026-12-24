# Country isolation

WEGO DELIVER treats Turkey (`TR`), China (`CN`), and the UAE (`AE`) as separate financial environments. Country selection is the active work environment, not a display filter applied after a global calculation.

## Source of truth

- Work-country codes and labels: `src/lib/work-country.ts`.
- Financial scope: `CountryScope` in `src/lib/country-data-scope.ts`.
- Fail-closed entry: `requireExplicitCountryScope`. A missing or invalid country throws `CountryScopeError`.
- Query filters: `orderWhereForCountryScope`, `paymentWhereForCountryScope`, `customerWhereForCountryScope`, `mergeOrderWhere`, `mergePaymentWhere`, `mergeCustomerWhere`, `cashWeekFlowWhere`, `cashDrawerCountWhere`, `cashExpenseWhereForCountryScope`.
- Record guards: `assertRecordCountryScope`, `assertSameCountryAllocation`, `assertWriteCountryScope`.
- Customer books: `sourceCountry` on `calculateCustomerBalances` and `currentCustomerFinancialScopeForWorkCountry`.
- UI country: `AdminGlobalContext` reads `?country=` and persists it. Financial screens pass that country into server actions.
- Cache: `countryCacheKey` and `isStaleCountryResponse`. Flow-week payment cache is `country:week`.

`resolveCountryScopeFromCode` and `DEFAULT_WORK_COUNTRY` remain for navigation defaults. They are not a financial fallback.

## What stays separate

Orders, payments, intake, customer debt, customer credit, commissions, payment allocations, debt reset, the customer ledger, work weeks, cash control, cash flow, expenses, FX purchases, fund transfers, IL and PS balances, exchange differences, shipments, reports, KPIs, and alerts.

A payment can be allocated only to an order with the same work country. The server rejects a cross-country allocation even if the request payload names another country.

## Unscoped historical rows

`classifyCountryAssignment` reports rows that have no country. It does not assign or repair them.

## Tests

`npm run qa:country` runs the fixture tests in `src/lib/country-isolation.qa.test.ts`. Those tests do not read or write production data. `prebuild` runs them before `next build`, so an isolation failure blocks deploy.
