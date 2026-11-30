# Manual QA, round 2: a MongoDB time-series collection gets no validator

Date: 2026-11-30. Branch `gandhi-65/mongo-timeseries-no-validator`, commit `acede6b511`. Round 1: [2026-11-30-qa-mongo-timeseries-no-validator.md](2026-11-30-qa-mongo-timeseries-no-validator.md).

Status: done. Every round 1 finding this round was meant to fix is fixed. A second `db update` with a `metaField` plans nothing and `db verify --strict` passes. `migration plan` and `db update` now agree on every field change of a time-series model: both plan nothing. The statements `--rename`, `--convert` and `--backfill` on such a field are still refused. The rename advice names `contract.ts`, and following it works. The fixture now reaches the planner's refusal from the CLI. The upgrade note works when followed, on a clean database and on one where the old migration ran in part. New findings are small, apart from one sentence in the docs that tells the user to do what MongoDB refuses (finding 1).

## Setup

- The built CLI through `examples/mongo-demo/node_modules/.bin/prisma`. No build was run. `dist` was built at 14:25; three planner sources were touched again at 14:27:13, before the commit. I compared every `isTimeSeriesCollection(` call in `packages/3-targets/mongo/1-target/dist/control.mjs` with the source; they match, so the late change was formatting. The public bundle `@prisma/orm-target-mongo` holds the same code.
- MongoDB 8.2.6, one-node replica set from mongodb-memory-server, started by `wip/mongo-timeseries/qa2/startdb.mjs` with its own URI file `wip/mongo-timeseries/qa2/db-uri.txt`. `wip/qa-mongo/db-uri.txt` and round 1's `qa/db-uri.txt` were not touched. The server was stopped at the end.
- Helpers copied from round 1 into `wip/mongo-timeseries/qa2/`, pointed at `qa2`. New: `oldify.mjs` (adds the validator an earlier emitter wrote to `readings`). Contracts in `qa2/ctr/`; `n4*.ts` are round 1's `j4*.ts` without the declared `sensor`/`at` index.

## Journeys

### 1. Two `db update` runs with a `metaField` (`j1`, `j1i`, `j1v`, `j1d`)

Contract `ctr/j1.ts`: `Device` with enum `Status`, and `Reading` on `readings` with `timeseries: { timeField: 'at', metaField: 'sensor', granularity: 'minutes' }`, no index declared.

- First `db update`: "Applied 2 operation(s)", "Create collection devices", "Create collection readings". MongoDB adds `sensor_1_at_1`.
- Second `db update --dry-run`: "Planned 0 operation(s)", "No operations." A real second `db update`: "(no operations)". The index is still there.
- `db verify` and `db verify --strict` (before and after the second run): "Database marker and schema match contract".
- Index declared on the same keys (`j1i`): "Applied 2 of 3 operation(s) …; the other 1 had nothing to do", then 0 planned, strict verify passes. Removing the declared index from the contract afterwards: 0 planned, the index stays.
- Another index declared (`{ value: 1 }`, `j1v`) and a descending one (`{ sensor: 1, at: -1 }`, `j1d`): each is created, MongoDB's own index stays, the next plan is empty and strict verify passes.
- Client (`j1/app.ts`): created a device, inserted readings, read and counted them; a bad enum value was refused: `"broken" is not a value of enum Status; the values are "active" and "retired"`.

### 2. `migration plan` and `db migrate` (`j2`)

Same contract, no index declared. `migration plan --name init` planned 2 operations; the preview shows `db.createCollection("readings", { timeseries: {"timeField":"at","metaField":"sensor","granularity":"minutes"} })`. `db migrate` applied it. Then `migration plan` "No changes detected", `migration status` "Up to date", `db verify --strict` passes, `db update --dry-run` plans 0. Round 1's `j2m` warning about `sensor_1_at_1` is gone.

### 3. Field changes of a time-series model, with two documents in `readings` (`j2`)

| Change | `migration plan` | `db update --dry-run` |
| --- | --- | --- |
| Add optional `unit` | "No changes detected" | "Planned 0 operation(s)" |
| Add required `unit` | "No changes detected" | "Planned 0 operation(s)" |
| Remove `value` | "No changes detected" | "Planned 0 operation(s)" |
| `value` Int to Double | "No changes detected" | "Planned 0 operation(s)" |
| Rename `value` to `amount`, no statement | "No changes detected" | "Planned 0 operation(s)" |
| Rename with `--rename Reading.value:Reading.amount` | refused (below) | refused, same text |
| `--convert Reading.value` on Int to Double | refused (below) | flag not offered by `db update` |
| `--backfill Reading.unit` on required `unit` | refused (below) | flag not offered by `db update` |
| `--delete Reading.value` on removed `value` | `CLI.CONSENT_UNUSED` | `MIGRATION.STATEMENT_ANSWERS_NO_QUESTION` |
| `granularity` minutes to hours | refused, "Cannot change immutable collection option 'timeseries'" | same (deferred, round 1 finding 4) |

The storage hash stays `e54d5f78…` for every field change, so `from` and `to` match. The two commands now agree.

The rename refusal:

```text
✘ [MIGRATION.PLANNING_FAILED] Migration planning failed
  why: Cannot rename field "Reading.value" to "Reading.amount": collection "readings" is a time-series collection
→ MongoDB updates the documents of a time-series collection only through its metaField, so a statement cannot move the values of a field in them. Keep the stored name: store the field as "value" (with .mongo({ field: "value" }) on the field in contract.ts), then run this command again without this statement.
```

Following it: `amount: field.scalar(type.Int()).mongo({ field: 'value' })` emits the same storage hash, both commands plan nothing, and the client reads `"amount":1` and `"amount":2` from the stored `value`.

The other two refusals:

```text
why: Cannot convert field "value" in collection "readings": it is a time-series collection
→ … so a data transform cannot convert the values of the field. Keep the field's type in the contract, then run this command again.

why: Cannot backfill field "unit" in collection "readings": it is a time-series collection
→ … so a data transform cannot fill the field. Make the field optional in the contract, then run this command again.
```

Following either literally (same command, flag kept) gives a second error: `MIGRATION.STATEMENT_UNRESOLVED`, "Leave out --convert Reading.value." and "Leave out --backfill Reading.unit." See finding 3.

Also checked:

- Applying the required `unit` with `db update`: "(no operations)", the marker stays, strict verify passes, `migration status` "Up to date". The client reads both documents without `unit`, although `contract.d.ts` types it as required. The docs now say so.
- A mixed change (a new required field on `Device` and on `Reading`): both commands plan the fill on `devices` only. The time-series skip does not swallow other collections.
- MongoDB 8.2.6 refuses `updateMany` with `$set` of a non-meta field ("Cannot perform an update or delete on a time-series collection when querying on a field that is not the metaField 'sensor'"; with `{}` as filter: "… which updates a field that is not the metaField"), and refuses pipeline updates. See finding 1.

### 4. The contract from an earlier version, from the CLI (`j3`)

The fixture `packages/3-targets/mongo/1-target/test/fixtures/time-series-validator/contract.json`, copied as it is, now passes the hash check and reaches the planner. `db update --dry-run`, `db init --dry-run`, `migration plan` and `db update` all print:

```text
✘ [MIGRATION.PLANNING_FAILED] Migration planning failed
  why: Collection readings is a time-series collection, so it cannot have a validator
→ MongoDB refuses a validator on a time-series collection, when it creates the collection and in a later collMod. If the contract was emitted from models, run contract emit again: a contract built from models gives a time-series collection no validator. If it was written by hand, remove the validator from collection readings, or remove its timeseries option.
```

Nothing was created. Round 1 finding 7 is gone. Round 1 printed "run `prisma contract emit` again"; it is now "run contract emit again". See finding 4.

### 5. A migration an earlier version planned, and the upgrade note (`j5`, `j5f`)

Built as an earlier version would have left it: I planned `init` with this release, added the validator to the `readings` create (`addval.mjs`), set `migration.json`'s `to` to the hash of the contract with a validator (`269620be…`, which the CLI's hash error reported), rehashed it, and put that contract in `snapshots/269620be…/`. `output/contract.json` is the newly emitted one (`e54d5f78…`).

Before following the note:

- `migration status`: "No migration path from the database state to the application's contract (e54d5f78f1da). Run `prisma migration plan --from 269620be… --name <name>` to author one."
- `db migrate`: `MIGRATION.PATH_UNREACHABLE`, with the same `--from` advice.
- Following that advice (`j5f`): "Planned 0 operation(s). The storage the contract describes changed, but the database needs no operation for it … What changed: collection "readings"." So no `collMod` is planned from the old origin (review item F06 holds). `db migrate` then runs the old `init` and stops: `MIGRATION.EXECUTION_FAILED`, "MongoDB refused the command with error 72 (InvalidOptions): j5f.readings: 'timeseries' is not allowed with 'validator'", "Fix what MongoDB names, then run the command again". `devices` was created, `readings` was not. See finding 2.

Following `upgrade-instructions/pending/mongo-time-series-no-validator/app/instructions.md` as written, on both projects:

1. Its detection pattern `"timeseries"\s*:` finds the old `init`'s `ops.json`.
2. `contract emit`: storage hash `e54d5f78…`, as step 1 says.
3. Deleting `init` (and, in `j5f`, the empty `upgrade` planned after it), then `migration plan --name init`: 2 operations; the `readings` create is `{"kind":"createCollection","collection":"readings","timeseries":{…}}` with no validator.
4. `db migrate`: on `j5`, "Applied 1 migration(s) (2 operation(s))"; on `j5f`, where `devices` already existed, "1 of 2 operation(s); the other 1 had nothing to do". Then "Up to date" and strict verify passes on both.

The note works. The old snapshot directory is left behind, which does no harm. See finding 5.

## Findings

1. **Medium. The docs tell the user to write a missing field into time-series documents, which MongoDB refuses.** `docs/architecture docs/subsystems/7. Migration System.md`, in the paragraph after the rewrite order: "write the value into those documents yourself if the application needs it". On MongoDB 8.2.6 an update of a field that is not the `metaField` is refused, with a filter on it and without one, and so is a pipeline update. The same paragraph, and every refusal, says MongoDB updates these documents only through the metaField. The sentence should say what a user can actually do (for example, keep the field optional, or copy the documents into a new collection), or be removed.
2. **Low. With an old migration on disk, the CLI's own advice leads to MongoDB's refusal, not to the fix.** `migration status` and `db migrate` advise `migration plan --from 269620be…`. That plans an empty migration, and the next `db migrate` fails with error 72 and "Fix what MongoDB names". Nothing on that path points to the upgrade note. The note does cover it ("and of every migration planned after it"), so a user who reads the release notes gets out. Only the advice text could do better, and the CLI may not be able to tell this case apart.
3. **Low. The `--convert` and `--backfill` refusals end with "then run this command again", which fails a second time.** Kept as written, the flag now answers nothing, and the user gets `MIGRATION.STATEMENT_UNRESOLVED`, "Leave out --convert Reading.value." The rename refusal already says "without this statement". The same words would fix the other two. They could also say that leaving the flag out works with no other change: the change then plans nothing.
4. **Low. The old-contract refusal now says "run contract emit again", without `prisma` and without code formatting.** The notes explain why: the engine does not replace `{bin}` in `meta`, and the conflict text is also copied there. The other advice in the same output says `prisma db update` with backticks, so this line reads like plain words. Backticks alone, without `{bin}`, would help.
5. **Low. The upgrade note says no database can have applied the old migration, but part of it can run.** "No database can have applied it, because MongoDB refuses that create." The operations before the refused create are applied (`devices`, in `j5f`). Following the note still works, since the new migration skips what already exists. A short "operations before it may have run; the new migration skips them" would stop a careful user from worrying.
6. **Low, not from this branch. An unused `--delete` gets two different errors.** `migration plan` gives `CLI.CONSENT_UNUSED`, `db update` gives `MIGRATION.STATEMENT_ANSWERS_NO_QUESTION`, for the same flag on the same change. It happens on a regular model too (`--delete Device.name` with no change).

Round 1 findings 1, 2, 3 and 7 are fixed. Findings 4, 5 and 6 were left as they are by design and are recorded in `projects/migration-statements/deferred.md`.
