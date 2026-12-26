# PRODUCTION DATA RESET REPORT

Status: **STOPPED BEFORE DELETE**.

## Database identity

| Check | Result |
| --- | --- |
| `DATABASE_URL` project | `qileqmeisvibtkvpigct` |
| `DIRECT_URL` project | `qileqmeisvibtkvpigct` |
| Supabase URL project | `qileqmeisvibtkvpigct` |
| Host | `aws-0-eu-west-1.pooler.supabase.com` |
| Production ref in code | `qileqmeisvibtkvpigct` |
| Match | yes, this is the live production database |

## Records before any deletion

Counted at 26 December 2026, 01:49 UTC.

| Table | Rows |
| --- | ---: |
| Customer | 1 |
| Order | 1 |
| Payment | 1 |
| PaymentCheck | 1 |
| PaymentMethodAllocation | 4 |
| OrderPaymentBreakdown | 4 |
| PaymentPlan | 1 |
| CashExpense | 4 |
| CashWeekFlow | 4 |
| TurkeyTransferMovement | 23 |
| OrderWeekCounter | 1 |
| AuditLog | 40 |
| Shipments, containers, documents | 0 |

Preserved and not targeted: 5 users, 24 permissions, 18 permission links, 30 financial settings, 1 system settings row, 12 payment methods, 100 locations, 1,126 location aliases, 55 delivery zones.

## Why deletion did not run

The remaining Turkey customer is code `100`, display name מוחמד, created 25 December 2026. The order `TR-154-0005` and payment `TR-P-000001` were created 26 December 2026. Several Turkey-transfer notes say `QA rollback of work-screen save test`, so part of the book is test residue. The customer name is a real personal name, so the reset stopped here.

No production row was deleted in this phase.

## Backup

Full JSON backup of the remaining business rows:

`.tmp-business-reset-backup/pre-final-2026-12-26T01-50-49-981Z/full-business-backup.json`

That folder also has `counts-before.json`, `financial-snapshot.json`, and `README.txt`. `pg_dump` is not installed on this machine, so this is a JSON restore source, not a binary Postgres dump. Restoring it means re-inserting the rows in foreign-key order. Users, settings, locations, and zones were left out of the dump because the reset plan keeps them.

An earlier backup from 25 December 2026 remains at `.tmp-business-reset-backup/2026-12-25T08-38-47-715Z`.

## After reset

Not applicable. Counts are unchanged. The post-reset zeros were not executed.
