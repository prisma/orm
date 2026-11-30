# Manual QA, round 3: a MongoDB time-series collection gets no validator

Date: 2026-11-30. Branch `gandhi-65/mongo-timeseries-no-validator`, commit `880f00eca5`. Earlier rounds: [round 1](2026-11-30-qa-mongo-timeseries-no-validator.md), [round 2](2026-11-30-qa-mongo-timeseries-no-validator-round-2.md).

Status: done. Every change this round was meant to check behaves as designed. On a time-series model, removing an enum value, removing a variant, changing a discriminator value and every field change of round 2 plan nothing under both `migration plan` and `db update`, and `db update` prints the new `timeSeriesDocumentsNotRewritten` warning for each. The `--convert`, `--backfill`, variant `--convert` and enum `--rename` refusals now say to run the command without the statement, and doing so works. The emit advice and the upgrade note work when followed literally. Two new problems are in the new warning: it is wrong after the user follows the rename advice (finding 1), and it repeats on every later `db update` because it compares with a snapshot that is never updated (finding 2). One sentence in the docs overstates what MongoDB refuses (finding 3).

## Setup

- The built CLI through `examples/mongo-demo/node_modules/.bin/prisma`. No build was run. `dist` was built at 15:16:46. Three planner sources have a later time (15:17:41), one second before the lint run that reported "No fixes applied", so it was a formatting pass. The refusal texts and `rewritesToFitValidator` calls in `packages/3-targets/mongo/1-target/dist/control.mjs` match the source, and the public `@prisma/orm-target-mongo` bundle holds `timeSeriesDocumentsNotRewritten`.
- MongoDB 8.2.6, one-node replica set from mongodb-memory-server, started by `wip/mongo-timeseries/qa3/startdb.mjs` with its own URI file `wip/mongo-timeseries/qa3/db-uri.txt`. `wip/qa-mongo/db-uri.txt` was not touched. The server was stopped at the end.
- Helpers copied from round 2 into `wip/mongo-timeseries/qa3/`. New: `ch.sh` (copy a contract into a project and emit it), `rd.sh` with `u/read.ts` (read every reading through the ORM), `probe.mjs` (each kind of write on a time-series collection). Contracts in `qa3/ctr/`. The full output of the change matrix is in `qa3/run-changes.log`.
- Base contract `ctr/t0.ts`: `Device` (managed, enum `Status`) and `Reading` on `readings` with `timeseries: { timeField: 'at', metaField: 'sensor', granularity: 'minutes' }`, discriminator `kind` with variants `Temp` (`temp`) and `Humid` (`humid`), `value: Int`, and `level` typed by enum `Level` (`low`, `high`, `critical`). Project `u` was set up with `db update`, project `m` with `migration plan --name init` and `db migrate`. Each holds two readings: a `temp` one with `level: 'low'` and a `humid` one with `level: 'critical'`.

## Journeys

### 1. Changes to a time-series model, under both commands (`u`, `m`)

| Change | Contract | `migration plan` | `db update --dry-run` |
| --- | --- | --- | --- |
| Remove enum value `Level.Critical` | `enum-rm.ts` | "Planned 0 operation(s) … What changed: value set "Level"", with the warning; writes an empty migration | 0 planned, with the warning |
| Remove variant `Humid` | `var-rm.ts` | "No changes detected" | 0 planned, with the warning |
| `Humid` discriminator `humid` to `humidity` | `disc.ts` | "No changes detected" | 0 planned, with the warning |
| Add optional `unit` | `add-opt.ts` | "No changes detected" | 0 planned, no warning |
| Add required `unit` | `add-req.ts` | "No changes detected" | 0 planned, with the warning |
| Remove `value` | `rm-value.ts` | "No changes detected" | 0 planned, with the warning |
| `value` Int to Double | `to-double.ts` | "No changes detected" | 0 planned, with the warning |
| Rename `value` to `amount`, no statement | `rename.ts` | "No changes detected" | 0 planned, two warnings (new required `amount`, removed `value`) |

Only the enum removal changes the storage hash (`78f1f672…` to `660715a4…`), so it is the only one where `migration plan` runs the planner and prints the warning. That matches the docs. The empty migration it writes applies with `db migrate`, then "Up to date" and `db verify --strict` passes; the `critical` document is still there.

The warnings from `db update`, as printed:

```text
⚠ documents not rewritten: enum value "Level.Critical" is removed from field "Reading.level" — collection "readings" is a time-series collection. MongoDB updates the documents of a time-series collection only through its metaField, and the collection has no validator for them to fit, so the plan leaves the documents written before as they are: a document written before may hold the value, and the ORM reads it as it is.
⚠ documents not rewritten: variant "Humid" is removed — collection "readings" is a time-series collection. … : its documents keep discriminator value "humid".
⚠ documents not rewritten: variant "Humid" changes discriminator value from "humid" to "humidity" — collection "readings" is a time-series collection. … : its documents keep discriminator value "humid".
⚠ documents not rewritten: field "Reading.unit" is new and required — collection "readings" is a time-series collection. … : a document written before may lack the field, and the ORM reads it as missing.
⚠ documents not rewritten: field "Reading.value" is removed — collection "readings" is a time-series collection. … : they keep the field, which the ORM no longer reads.
⚠ documents not rewritten: field "Reading.value" changes type — collection "readings" is a time-series collection. … : they keep the values of the old type, and the ORM reads them as they are.
```

I applied each change with a real `db update`, read the readings through the ORM, ran `db verify --strict`, and went back to `t0.ts`. Each `db update` applied "(no operations)", strict verify passed every time, and the ORM read what the warning says: `level: "critical"` after the enum removal, `kind: "humid"` after the variant removal and the discriminator change, no `unit` after the required `unit`, no `value` after the removal, and `value: 1` after the change to Double. The warnings are accurate for these cases.

Without an origin contract (snapshots moved away), `db update --dry-run` on `to-double.ts` plans 0 and warns nothing, as the docs say.

### 2. Statements on a time-series model, and following the refusal advice

`--rename Reading.value:Reading.amount`, under both commands:

```text
✘ [MIGRATION.PLANNING_FAILED] Migration planning failed
  why: Cannot rename field "Reading.value" to "Reading.amount": collection "readings" is a time-series collection
→ MongoDB updates the documents of a time-series collection only through its metaField, so a statement cannot move the values of a field in them. Keep the stored name: store the field as "value" (with .mongo({ field: "value" }) on the field in contract.ts), then run this command again without this statement.
```

Followed with `amount: field.scalar(type.Int()).mongo({ field: 'value' })` (`rename-mapped.ts`): `migration plan` "No changes detected", `db update` "(no operations)", and the ORM reads `"amount":1` and `"amount":2`. But `db update` still prints the two rename warnings; see finding 1.

`migration plan --convert Reading.value` on `to-double.ts`:

```text
  why: Cannot convert field "value" in collection "readings": it is a time-series collection
→ MongoDB updates the documents of a time-series collection only through its metaField, so a data transform cannot convert the values of the field. Run this command again without this statement: the collection has no validator, so without it the plan rewrites nothing there, and the documents written before keep their values.
```

`migration plan --backfill Reading.unit` on `add-req.ts`:

```text
  why: Cannot backfill field "unit" in collection "readings": it is a time-series collection
→ MongoDB updates the documents of a time-series collection only through its metaField, so a data transform cannot fill the field. Run this command again without this statement: the collection has no validator, so without it the plan rewrites nothing there, and the documents written before keep their values.
```

Followed literally, both give "No changes detected". Round 2 finding 3 is fixed. See finding 4 for the last words of the backfill text.

Also checked, each under both commands:

- `--convert Humid` on `disc.ts`: "Cannot convert variant "Humid": collection "readings" is a time-series collection", "… Run this command again without this statement: …". Without it: nothing planned, with the discriminator warning.
- `--rename Level.Critical:Level.Severe` (`enum-ren.ts`): "Cannot replace enum value "Level.Critical" inside field "level" in collection "readings": it is a time-series collection", "→ … Keep the enum value's stored value in the contract, then run this command again without this statement." Followed with `member('Severe', 'critical')` (`enum-ren-kept.ts`): same storage hash, both commands plan nothing, the ORM reads `critical`. Without the statement and without keeping the value: the enum removal warning, nothing planned.
- A member that keeps its name and changes its stored value (`critical` to `crit`, `enum-val.ts`), no statement: refused as a replacement, "Keep the enum value's stored value in the contract, then run this command again." No statement was given, so the text rightly leaves out "without this statement".
- `--rename Level.Critical:Level.High`: `MIGRATION.STATEMENT_UNRESOLVED`, "The value "High" already exists in the origin enum "Level"". Correct and not specific to time-series.
- `--delete Level.Critical` and `--delete Humid`: `migration plan` gives `CLI.CONSENT_UNUSED`, `db update` gives `MIGRATION.STATEMENT_ANSWERS_NO_QUESTION`. Same as round 2 finding 6.

### 3. The contract from an earlier version (`j3`)

The fixture `packages/3-targets/mongo/1-target/test/fixtures/time-series-validator/contract.json`, copied as it is. `db update --dry-run` and `migration plan --name init`:

```text
✘ [MIGRATION.PLANNING_FAILED] Migration planning failed
  why: Collection readings is a time-series collection, so it cannot have a validator
→ MongoDB refuses a validator on a time-series collection, when it creates the collection and in a later collMod. If the contract was emitted from models, run `contract emit` again: a contract built from models gives a time-series collection no validator. If it was written by hand, remove the validator from collection readings, or remove its timeseries option.
```

The command is now in backticks; `--json` carries the same text in `meta.conflicts`, with no `{bin}` placeholder. Round 2 finding 4 is fixed. Followed (`prisma contract emit`, hash `e54d5f78…`): `db update` "Applied 2 operation(s)", strict verify passes, `readings` is `timeseries` with no validator.

### 4. The upgrade note, followed literally (`j5`, `j5f`)

Both projects use round 2's old `init` migration and its `269620be…` snapshot (`qa2/j5-backup-src`), with a contract emitted by this release.

Before the note: `migration status` advises `prisma migration plan --from 269620be… --name <name>`, and `db migrate` gives `MIGRATION.PATH_UNREACHABLE` with the same advice. In `j5f` I followed that advice: it planned an empty `upgrade` migration, and `db migrate` then stopped:

```text
✘ [MIGRATION.EXECUTION_FAILED] Operation collection.readings.create failed: MongoDB refused the command with error 72 (InvalidOptions): j5f.readings: 'timeseries' is not allowed with 'validator'
  why: Fix what MongoDB names, then run the command again; operations that already ran are skipped. The operations that ran before the failure stay applied.
```

`devices` was created. Error 72 is on the refusal list, so this is reported as a refusal, as intended.

Then `upgrade-instructions/pending/mongo-time-series-no-validator/app/instructions.md`, step by step, on both projects:

1. The detection pattern `"timeseries"\s*:` finds the old `init`'s `ops.json`; its `collection.readings.create` has both `timeseries` and `validator`.
2. `prisma contract emit`: hash `e54d5f78…`.
3. Deleted the old `init` and, in `j5f`, the `upgrade` planned after it.
4. `prisma migration plan` (no `--name`, as written): "Planned 2 operation(s)", the `readings` create has `timeseries` and no validator.
5. `prisma db migrate`: on `j5`, "Applied 1 migration(s) (2 operation(s))"; on `j5f`, "(1 of 2 operation(s); the other 1 had nothing to do, since their postchecks already held)". Then "Up to date" and strict verify passes on both.

The note now says what `j5f` showed: the operations before the refused create may have run, the new migration skips them, and `migration plan --from <hash>` does not help. Round 2 findings 2 and 5 are covered by the note; the missing pointer from the CLI is in `deferred.md`.

### 5. Round 2's metaField journey (`j1`)

Round 2's `ctr/j1.ts` (`metaField: 'sensor'`, no declared index): first `db update` "Applied 2 operation(s)"; `db update --dry-run` "Planned 0 operation(s)"; second `db update` "(no operations)"; `db verify --strict` "Database marker and schema match contract"; MongoDB's `sensor_1_at_1` is the only index. Unchanged from round 2.

### 6. The docs' time-series paragraph, against MongoDB 8.2.6

The paragraph after the rewrite order in `docs/architecture docs/subsystems/7. Migration System.md`. `probe.mjs` on a time-series collection with `metaField: 'sensor'`:

| Write | Result |
| --- | --- |
| `updateMany({}, { $set: { unit } })` | refused, 72: "Cannot perform an update on a time-series collection which updates a field that is not the metaField 'sensor'" |
| `updateMany({ sensor }, { $set: { unit } })` | refused, same |
| `updateMany({ level: 'critical' }, { $unset: { level } })` | refused, 72: "… when querying on a field that is not the metaField 'sensor'" |
| `updateOne` and `replaceOne` | refused, 72: "Cannot perform a non-multi update on a time-series collection" |
| `updateMany({}, [ { $set } ])` | refused, 72: "… using a pipeline update" |
| `updateMany({ sensor }, { $set: { sensor } })` | allowed |
| `deleteMany({ level: 'critical' })` | allowed, 1 deleted |
| delete then `insertMany` of the rewritten documents, same collection | allowed; the document now holds `level: 'high'` |
| `aggregate([{ $set }, { $out: { coll, timeseries } }])` into a new collection | allowed; the new collection is `timeseries` with the rewritten documents |

What the paragraph claims and what holds:

- No rewrite is planned for a time-series model, under both commands, for each case it lists: holds (journey 1).
- The documents keep their old shape and the ORM reads them as they are: holds (journey 1).
- MongoDB refuses an update of any field but the metaField, with or without a filter, and refuses an update pipeline: holds.
- `migration plan` prints the warning only when it plans, because the storage hash does not change: holds; the enum removal is the case where it plans.
- A statement is refused and the refusal says to run the command again without it, for `--convert`, `--backfill`, variant `--convert` and a rename: holds. `--delete` of a removed field is refused as an answer no question takes: holds.
- "These documents cannot be changed in place … The only way to change them is to copy them into a new collection": not quite. See finding 3.

## Findings

1. **Medium. After the user follows the rename advice, `db update` warns about a change that did not happen.** The rename refusal says to keep the stored name with `.mongo({ field: "value" })`. Done, the field `amount` is stored as `value`, the storage hash is unchanged and the ORM reads `amount` from the stored values. Yet `db update` prints "field "Reading.amount" is new and required … a document written before may lack the field, and the ORM reads it as missing" and "field "Reading.value" is removed … they keep the field, which the ORM no longer reads". Both are false. The warning seems to compare models by field name, where it should compare by stored name, as the planner's field matching does. A user who did what the CLI told them is then told their data is missing.
2. **Medium. The warning compares with a snapshot that is never updated, so it repeats on every later `db update`, and can miss a real change.** `db update` reads the origin contract from `migrations/snapshots/<storage hash>/contract.json`. That file was written once, by the first `db update` (15:26:41 in `u`), and every later contract had the same hash, so it still holds `t0.ts`. Results: after `rm-value.ts` was applied, a second `db update` printed the same "Reading.value is removed" warning again, and it would on every run until the storage hash changes. After that, going back to `t0.ts` (re-adding the required `value`) printed no warning, although documents written in between have no `value`. With finding 1, a user who renames a field gets a false warning on every run. Fixing this probably means writing the snapshot whenever the applied contract differs, even when the storage hash is the same, or having the warning compare with the contract that was last applied; that is outside this branch's target code, so it may belong in `deferred.md`.
3. **Low. The docs say the documents cannot be changed in place and the only way is a copy into a new collection. MongoDB 8.2.6 allows deleting them by any filter and inserting them again, in the same collection.** The update claims are right. But `deleteMany` with a filter on a field that is not the metaField works, and so does `insertMany`, so a user can rewrite documents in place by deleting and inserting them again (not atomically, and with new `_id`s unless they keep them). The sentence could say "cannot be updated in place" and name both routes, or say why the copy is the recommended one.
4. **Low. The `--backfill` refusal ends "the documents written before keep their values", but they have no value for a new field.** The `--convert` and variant `--convert` texts share the ending and it fits them. For `--backfill`, "the documents written before stay without the field" would match the warning, which says "may lack the field".
5. **Low, not from this branch, still open.** An unused `--delete` gets `CLI.CONSENT_UNUSED` from `migration plan` and `MIGRATION.STATEMENT_ANSWERS_NO_QUESTION` from `db update` (round 2 finding 6). Seen again with `--delete Level.Critical` and `--delete Humid`.

Round 2 findings 1, 3, 4 and 5 are fixed, and finding 2 is covered by the upgrade note plus a `deferred.md` entry.
