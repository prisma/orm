# Architecture decision records

An ADR records a decision as it is now, why it was made, and which designs lost. If the decision changes, its ADR is corrected in place, and no new one is written. The page of each [subject](../../README.md) lists the ADRs on it. The [governance page](../../design/policies/governance.md#where-a-decision-is-written-down) says when to write one, and [how to change a decision](../../design/policies/governance.md#changing-a-decision).

**Some ADRs hold only in part, or describe something that was never built.** A note at the top of an ADR or a section wins over the text below it. Not every such ADR has a note yet, so before you rely on a command, a setting or an API that an ADR names, check that it exists.

## Numbers that are not used again

These ADRs were deleted because nothing in them holds any more. The ADR on the right says what holds, with the old design among its alternatives. Don't give one of these numbers to a new ADR, because commits, issues and released versions still use it for the old one. Git keeps the old texts: `git log --diff-filter=D -- "docs/architecture docs/adrs/ADR 029*"`.

| Deleted | What holds now |
| --- | --- |
| 014 | [ADR 271](ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities%2C%20each%20started%2C%20ended%20and%20finalized.md) |
| 027 | [ADR 239](ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md) |
| 029 | [ADR 364](ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md) and [ADR 365](ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md) |
| 042 | [ADR 339](ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma's%20own%20tables.md) |
| 044 | [ADR 028](ADR%20028%20-%20Migration%20Structure%20&%20Operations.md) and [ADR 188](ADR%20188%20-%20MongoDB%20migration%20operation%20model.md) |
| 051 | [ADR 365](ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md) |
| 068 | [ADR 239](ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md) |
| 098 | [ADR 274](ADR%20274%20-%20A%20client%20takes%20a%20typed%20contract%20value%2C%20so%20every%20other%20option%20is%20inferred.md) |
| 154 | [ADR 212 (Contract spaces)](ADR%20212%20-%20Contract%20spaces.md) and [ADR 312](ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity%2C%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md) |
| 156 | [ADR 157](ADR%20157%20-%20Execution%20enums.md) and [ADR 244](ADR%20244%20-%20Check%20constraints%20are%20opaque%20wire-named%20expressions.md) |
| 160 | [ADR 271](ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities%2C%20each%20started%2C%20ended%20and%20finalized.md) |
| 162 | [ADR 015](ADR%20015%20-%20ORM%20as%20Optional%20Extension.md) |
| 167 | [ADR 254](ADR%20254%20-%20Data%20types%20and%20casts.md) |
| 171 | [ADR 254](ADR%20254%20-%20Data%20types%20and%20casts.md) |
| 184 | [ADR 254](ADR%20254%20-%20Data%20types%20and%20casts.md) |
| 211 | [ADR 242](ADR%20242%20-%20Public%20npm%20surface%20-%20single%20%40prisma%20scope%20with%20consolidated%20publish%20packages.md) |
| 220 | [ADR 271](ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities%2C%20each%20started%2C%20ended%20and%20finalized.md) |
| 246 | [ADR 275](ADR%20275%20-%20Client%20generators%20are%20field%20attributes%2C%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md) |
| 260 | [ADR 271](ADR%20271%20-%20The%20runtime%20middleware%20observes%20a%20tree%20of%20activities%2C%20each%20started%2C%20ended%20and%20finalized.md) |

These ADRs weren't about architecture, so the page of their subject states their decisions now, with the reasons and the designs that were turned down. Their numbers aren't used again, either.

| Merged | Stands now in |
| --- | --- |
| 287 | Its rule was dropped, because no command knows whether a database is production. When to use migrations: [Changing a database](../../design/subjects/migrations/changing-a-database.md#use-migrations-where-changes-must-be-controlled-and-db-update-elsewhere) |
| 327 | [Refs](../../design/subjects/migrations/refs.md#by-default-db-migrate-and-db-update-change-only-the-ref-db) |
| 334 | [The change policy and the data protection policy](../../design/subjects/migrations/policies.md#a-changed-policy-takes-effect-in-a-database-only-with---permit-policy-change), and [Refs](../../design/subjects/migrations/refs.md#you-add-the-required-data-changes-and-policies-to-a-ref-yourself) |
| 343 | [Refs](../../design/subjects/migrations/refs.md#by-default-db-migrate-and-db-update-change-only-the-ref-db) |
| 349 | [Checking a migration before the deploy](../../design/subjects/migrations/previewing.md#db-migrate---dry-run-lists-the-migrations-that-the-deploy-will-run) |
| 350 | [Refs](../../design/subjects/migrations/refs.md#migration-ref-set-production-staging-points-production-to-the-contract-of-staging) |
