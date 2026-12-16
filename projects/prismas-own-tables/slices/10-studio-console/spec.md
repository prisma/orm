# Slice 10: Studio and the Console show a migration with no stored contract simply and consistently

Part of [the plan](../../plan.md). Read [ADR 344](../../../../docs/architecture%20docs/adrs/ADR%20344%20-%20Storing%20contracts%20in%20the%20database%20is%20a%20family%20capability%20that%20a%20project%20setting%20controls.md) (storing contracts in the database, `db.ledgerContracts`), [ADR 339](../../../../docs/architecture%20docs/adrs/ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma's%20own%20tables.md) (the Prisma contract space), [ADR 207](../../../../docs/architecture%20docs/adrs/ADR%20207%20-%20Family-instance%20capability%20views%20for%20the%20framework%20CLI.md) (optional capabilities of a family), and slice 7's [spec](../7-contract-store/spec.md).

This slice changes two repositories, prisma/studio and prisma/pdp-control-plane (the Console); in prisma/orm it changes only the plan.

## Where it stands today

- **What is stored.** On PostgreSQL the ledger, `prisma.ledger` (`prisma_contract.ledger` in a database a release candidate last changed), records each applied migration with its origin and destination storage hashes. When storing is on, the contract behind each destination hash is kept in `prisma.contract` (`prisma_contract.contract`). Slice 7 made storing optional (`db.ledgerContracts`). Contracts are never stored for the Prisma contract space's own migrations (`space = '_prisma'`).
- **Nobody reading the database can know why a contract is missing.** The setting is in `prisma.config.ts`, not in the database (ADR 344 rejected a database flag on purpose). A migration applied with storing off looks exactly like one whose snapshot was unreadable.
- **Studio's Migrations view** (`ui/studio/views/migrations/MigrationsView.tsx`, `ui/schema-diff/SchemaDiff.tsx`, `data/migrations.ts`) reads the ledger joined to the contract table, for both table layouts (`prisma`, then `prisma_contract`). Today:
  - it lists `_prisma` rows, each of which shows "Please update to the latest version of Prisma Next to view migrations in Studio";
  - a migration whose destination contract is missing but whose origin is stored is diffed against an empty contract, so every model is drawn as removed (and the reverse draws every model as added);
  - three user-visible strings say "Prisma Next" (lines 147, 165, 206 of `MigrationsView.tsx`).
- **The Console** (`packages/interactors/src/database/getRecordedDatabaseSchema.ts`, used by the topology-schema route and the MCP tool `get_database_schema`) calls Studio's `readRecordedSchema` through an executor that sends SQL via its tenant manager. It says "The current migration has no recorded contract snapshot. Update Prisma 8 and apply a migration to record it." for a missing contract or a missing table, and "The database on main has no current contract snapshot. Compare is unavailable." in compare mode.
- **The ORM's `ControlClient.readContract`** (slice 7) is not for Studio or the Console: they reach the database without the ORM (Studio's interface runs in the browser behind a host-supplied executor; the Console sends SQL through its tenant manager). They keep reading the tables directly. `readContract` stays: with `readSignature`, `readAllSignatures`, `readDatabaseConfig` and `readLedger` it completes the control client's reads of Prisma's own records, for Node programs that have the ORM's driver.

## What is true when this slice is done

### Studio

1. **The Migrations view lists only the project's migrations.** Ledger rows of the Prisma contract space (`space = '_prisma'`) are not listed, in either table layout. The application's and extensions' rows stay listed. The navigation item's "has migration history" check ignores them too, so a database whose ledger holds only `_prisma` rows shows no Migrations item.
2. **One rule for every migration, decided where the origin is known.**
   - **A baseline** is a migration with no origin. The ledger records that in four forms: `null`, `''` (`db init`, `db update`), `'empty'` (`db migrate`, the ORM's `EMPTY_CONTRACT_HASH`) and `'sha256:empty'` (written only by builds before `8.0.0-rc.1`, as in Studio's demo fixture; the ORM's reader rightly does not accept it, so it is not added there). `data/migrations.ts` normalises all four to "no origin" in one place, matching the ORM's own reader (`ledgerOriginFromStored`) plus the legacy form.
   - **A contract is available** when it is stored and Studio's parser can read it. The parser reports an unreadable document as unreadable, not as an empty schema, and an unreadable contract counts as missing. "Unreadable" is decided by the document's structure, never by its having no models: a readable contract with no models, as after a migration that drops them all, still shows its diff.
   - **Shown with its diff:** a migration whose origin and destination contracts are both available, or a baseline whose destination contract is available (an all-added diff).
   - **Otherwise** it is listed with its SQL and, in place of the diff, one neutral line: "This migration's contract is not available, so its schema change cannot be shown." The view never diffs against an empty contract to stand in for a missing one. The line gives no reason and no advice: Studio cannot know the reason.
   - **Where:** the decision is made per migration in the Migrations view's data, which knows the origin hash. The shared `SchemaDiff` component, which the Console renders directly with `mode="schema"` and `before = null`, keeps its behaviour; at most it gains an optional prop whose default is today's behaviour. `SchemaDiffCanvas.tsx`'s line "This migration was applied before contract snapshots were recorded…" gives a reason, so it becomes the neutral line or is removed if unreachable.
3. **No "Prisma Next" in what users see.** The three strings become: "No migration ledger was found in this database." (no ledger), "The migration ledger is empty. Apply a migration with Prisma to see it here." (empty ledger), and the neutral line above (missing contract). The internal names (`hasPrismaNextMigrations`, query keys) are renamed where cheap; repository docs (`Architecture/migrations-view.md`, `FEATURES.md`) are updated to describe the rule; changelog history stays.
4. **Both table layouts keep working**: the fallback to `prisma_contract` stays, with tests for both layouts under the new rule.
5. `readRecordedSchema` (used by the Console) keeps reading the newest migration of the `app` space, never an extension's or `_prisma`'s, and reports `missing-snapshot` when that migration's destination contract is missing or unreadable. It reads the ledger before it checks for the contract table, so a ledger with no `app` row reports `empty`, never `no-contract-store`. Its status names stay; their documentation says what each means.

### The Console

6. **Neutral messages, consistent with Studio, one per status, in both modes** (the recorded-schema page and the MCP tool share them). No "Update Prisma 8".

   | Status of the database read | Single database | Compare mode, the database on main |
   | --- | --- | --- |
   | `no-ledger`, `empty` | "No Prisma 8 migrations have been recorded in this database." (unchanged) | "No Prisma 8 migrations have been recorded in the database on main, so the comparison cannot be shown." |
   | `missing-snapshot`, `no-contract-store` | "The newest migration's contract is not available, so its schema cannot be shown." | "The contract of the newest migration on main is not available, so the comparison cannot be shown." |

   The other messages stay.
7. The Console moves to the Studio release that carries points 1–5.

### The ORM

8. **The plan** marks slice 10 done once the Studio and Console pull requests have merged, and lists the release steps.
9. **`readContract`'s documentation stops overclaiming.** Its doc comment and ADR 344 say a reader can tell a target that never stores contracts (`unsupported`) from a missing one (`missing`); on PostgreSQL a migration applied with storing off reads as `missing`, like one whose snapshot was unreadable. Say exactly that.

## Delivery

In order:

1. The Studio pull request, then a Studio release.
2. The Console pull request, with its bump to that Studio release. (Its message change may ship earlier as its own pull request. Until the Studio release with item 5, one case stays wrong as before: a database with a ledger table, no contract table and no `app` migration gets the "contract is not available" message, because Studio 0.38.0's `readRecordedSchema` reports `no-contract-store` before it reads the ledger.)
3. A prisma-cli bump to that Studio release, and a prisma-cli release, for `prisma studio`.
4. The ORM pull request (plan and `readContract` documentation) at any time; it marks the slice done once 1 and 2 have merged.

Steps 1–3 go on the stream lead's rollout checklist, with the list of Studio's other unreleased changes that the release will also carry.

## Out of scope

- Saying why a contract is missing, or guidance on turning storing on (a later improvement).
- A way for `prisma studio` to pass the project's setting to Studio.
- A Migrations view on MySQL, SQLite or MongoDB.
- Changing what the ORM stores.

## How it is checked

- **Studio**, unit tests of the view and `data/migrations.ts`, for both table layouts: `_prisma` rows are not listed and extension rows are; a ledger with only `_prisma` rows hides the navigation item; both contracts available shows the diff; a baseline shows an all-added diff for each of the four origin forms (`null`, `''`, `'empty'`, `'sha256:empty'`; the `'empty'` case fails without the fix); destination missing, origin missing, both missing, and an unreadable stored contract each show the neutral line and no diff; a readable contract with no models shows its diff (the "every model removed" case fails without the fix); the three strings no longer contain "Prisma Next". The Console's single-schema render of `SchemaDiff` is unchanged.
- **Studio's `readRecordedSchema`**: chooses the newest `app` migration even when an extension's row is newer; reports `missing-snapshot` when its destination is missing or unreadable.
- **The Console**: unit tests of `getRecordedDatabaseSchema` for each row of the table, in both modes.
- Manual QA: Studio against a PostgreSQL database with a migration applied with storing on, one with storing off after it, and `_prisma` rows; and a release candidate's database.

## Alternatives considered

- **Explain why the contract is missing, and how to turn storing on.** Studio cannot know the reason; a list of possible reasons adds text without telling the user anything true about their database. Deferred to later guidance.
- **Have `prisma studio` pass the project's setting to Studio.** Needs a new channel from host to interface, helps only local Studio, and the neutral line is true without it.
- **Remove `ControlClient.readContract`, since Studio and the Console cannot use it.** Rejected: it completes the client's reads of Prisma's own records (signatures, config, ledger), and Node programs with the ORM's driver can use it to show what each ledger entry changed.
- **Read through `readContract` in the Console with an executor-backed driver.** No such driver exists; it would read one contract per call, and would refuse release candidates' databases.
