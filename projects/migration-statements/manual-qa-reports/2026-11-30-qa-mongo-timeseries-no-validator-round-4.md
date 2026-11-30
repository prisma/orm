# Manual QA, round 4: a MongoDB time-series collection gets no validator

Date: 2026-11-30. Branch `gandhi-65/mongo-timeseries-no-validator`, commit `8a490c0925`. Earlier rounds: [round 1](2026-11-30-qa-mongo-timeseries-no-validator.md), [round 2](2026-11-30-qa-mongo-timeseries-no-validator-round-2.md), [round 3](2026-11-30-qa-mongo-timeseries-no-validator-round-3.md).

Status: done. No defect found in what this round set out to check. The time-series warning is gone, so round 3 findings 1 and 2 (a false warning after following the rename advice, and a warning that repeats on every `db update`) no longer happen. Every change to a time-series model plans nothing and warns of nothing, under both commands, and repeated `db update` runs are clean. A value object held only by a time-series collection gets no warning; one also held by a collection with a validator does. The `--backfill` refusal now says the documents "stay without the field". Both routes the docs give for changing old documents work on a live server. Two low findings: the copy route moves the documents to a new collection name, and the docs do not say how to keep the name (finding 1); round 3 finding 5 is still open (finding 3).

## Setup

- The built CLI through `examples/mongo-demo/node_modules/.bin/prisma`. No build was run: `packages/3-targets/mongo/1-target/dist` was built at 16:04:05, after the newest changed source (16:03:46). `dist/control.mjs` and the public `@prisma/orm-target-mongo` bundle hold "stay without the field", and no `dist` file holds `timeSeriesDocumentsNotRewritten`.
- MongoDB 8.2.6, one-node replica set from mongodb-memory-server, started by `wip/mongo-timeseries/qa4/startdb.mjs` with its own URI file `wip/mongo-timeseries/qa4/db-uri.txt`. `wip/qa-mongo/db-uri.txt` was not touched. The server was stopped at the end.
- Helpers and contracts copied from round 3 into `wip/mongo-timeseries/qa4/`. New: `matrix.sh` (the change matrix, output in `qa4/run-changes.log`), `advice.mjs` (the docs' advice, run against a project's database), and contracts `ctr/vo0.ts`, `ctr/vo-retype.ts`, `ctr/shared-vo0.ts`, `ctr/shared-vo-retype.ts`, `ctr/vo-zone.ts`.
- Base contract `ctr/t0.ts`, as in round 3. Project `u` set up with `db update`, project `m` with `migration plan --name init` and `db migrate`; each holds a `temp` reading with `level: 'low'` and a `humid` reading with `level: 'critical'`.

## Journeys

### 1. Changes to a time-series model, under both commands (`u`, `m`)

For each contract: `db update --dry-run`, `db update`, read the readings through the ORM, `db verify --strict`, `db update` a second time, `db update` back on `t0.ts`; then `migration plan` on `m`.

| Change | Contract | `migration plan` | `db update --dry-run` | `db update`, twice |
| --- | --- | --- | --- | --- |
| Remove enum value `Level.Critical` | `enum-rm.ts` | "⚠ Planned 0 operation(s). The storage the contract describes changed, but the database needs no operation for it … What changed: value set "Level"." No other warning | 0 planned, no warning | "(no operations)" both times |
| Remove variant `Humid` | `var-rm.ts` | "No changes detected" | 0, no warning | clean |
| `Humid` discriminator to `humidity` | `disc.ts` | "No changes detected" | 0, no warning | clean |
| Add optional `unit` | `add-opt.ts` | "No changes detected" | 0, no warning | clean |
| Add required `unit` | `add-req.ts` | "No changes detected" | 0, no warning | clean |
| Remove `value` | `rm-value.ts` | "No changes detected" | 0, no warning | clean |
| `value` Int to Double | `to-double.ts` | "No changes detected" | 0, no warning | clean |
| Rename `value` to `amount`, no statement | `rename.ts` | "No changes detected" | 0, no warning | clean |
| Rename, stored name kept with `.mongo({ field: 'value' })` | `rename-mapped.ts` | "No changes detected" | 0, no warning | clean |

Strict verify passed after every change and after each return to `t0.ts`. The ORM read what the docs say: `level: "critical"` and `kind: "humid"` stay, `unit` is missing after the required `unit`, `value` is gone from the result after its removal, `value: 1` stays after the change to Double. After `rename.ts` the result has neither `value` nor `amount`; after `rename-mapped.ts` it has `"amount":1` and `"amount":2`. Round 3 finding 1 (false warnings after the rename advice) and finding 2 (a warning on every later run) are gone with the warning.

### 2. Value objects (`vo`, `vs`)

`vo`: `Reading` (time-series) holds value object `Probe { serial: String }`. `vs`: the same, and `Device` (managed, with a validator) holds `Probe` too; its validator lists `probe.serial` as a string. One document in each collection. Then `Probe.serial` changes to `Int`.

- `vo`, `db update --dry-run`: "Planned 0 operation(s)", "(no operations)", no warning. `migration plan`: "⚠ Planned baseline (2 operation(s)) + 0 operation(s). … What changed: value object "Probe"." No other warning.
- `vs`, both commands: one operation, "Update validator on devices (changed: probe)", with the warning:

```text
⚠ Field "Probe.serial" of a value object changes type. No statement (--rename, --delete, --convert, --backfill) covers this change, so the plan does not rewrite the documents. Write a dataTransform in migration.ts, before the validator change, that rewrites them to fit; until they fit, the validator change checks the documents and fails the apply. With db update, plan the change with migration plan instead.
```

Both as the docs say.

### 3. Refusal texts, and following them (`b`, `vo`)

`migration plan --backfill Reading.unit` on `add-req.ts`:

```text
  why: Cannot backfill field "unit" in collection "readings": it is a time-series collection
→ MongoDB updates the documents of a time-series collection only through its metaField, so a data transform cannot fill the field. Run this command again without this statement: the collection has no validator, so without it the plan rewrites nothing there, and the documents written before stay without the field.
```

Round 3 finding 4 is fixed. Followed: "No changes detected", and `db update` "(no operations)". `db update --backfill Reading.unit` gives `MIGRATION.STATEMENT_NEEDS_MIGRATION_FILE` ("→ Run db update without these statements"), which is the general rule for `--backfill` under `db update` and also works when followed.

`migration plan --backfill Probe.zone` after adding a required `zone` to the time-series value object (`vo-zone.ts`):

```text
  why: Cannot fill value object field "Probe.zone" inside field "probe" in collection "readings": it is a time-series collection
→ … so a data transform cannot fill the key. Run this command again without this statement: … and the documents written before stay without the key.
```

Followed: nothing planned, no warning. `--backfill Reading.probe.zone` gives `MIGRATION.STATEMENT_UNRESOLVED` "The destination contract has no namespaces"; see finding 2.

Unchanged and still right: `--convert Reading.value` and variant `--convert Humid` end "the documents written before keep their values"; `db update --rename Reading.value:Reading.amount` says to keep the stored name with `.mongo({ field: "value" })` and run again without the statement.

### 4. The docs' time-series paragraph, followed on a live server (`b`)

The paragraph after the rewrite order in `docs/architecture docs/subsystems/7. Migration System.md`. On project `b` (set up by `migration plan` and `db migrate`), with a `low` and a `critical` reading:

- **Delete and insert again.** `advice.mjs b delins`: `deleteMany({ level: 'critical' })` then `insertMany` of the same documents with `level: 'high'`, keeping their `_id`s. "deleted 1 inserted 1"; the document holds `level: "high"` with its old `_id`. `db verify --strict` passes.
- **Copy into a new collection.** `advice.mjs b copy`: `aggregate([{ $set }, { $out: { coll: 'readings_copy', timeseries } }])` with the options read from `listCollections`. The copy is `timeseries` with the same options and the rewritten documents. To keep the collection name, I dropped `readings` and copied back with `$out` into `readings`, then dropped the copy. `readings` is `timeseries` again, holds the rewritten documents with their `_id`s, and has `sensor_1_at_1` only. `db verify --strict` passes, `db update --dry-run` plans 0, `migration status` "Up to date".
- `renameCollection` of `b.readings`: refused, "166 CommandNotSupportedOnView cannot rename view: b.readings". So the copy route ends in a collection with another name unless the documents are copied back.

The claims checked again: no change plans anything and nothing warns (journey 1); the documents keep their shape and the ORM reads them as stored (journey 1); updates other than of the metaField are refused (round 3 probe, unchanged); both routes work (above).

### 5. Quick passes

- **First migration** (`m`, `b`): `migration plan --name init` "Planned 2 operation(s)", `db migrate` "Applied 1 migration(s) (2 operation(s))"; `readings` is `timeseries` with no validator.
- **metaField** (`j1`, round 2's `ctr/j1.ts`): first `db update` "Applied 2 operation(s)", `--dry-run` "Planned 0 operation(s)", second `db update` "(no operations)", strict verify passes, `sensor_1_at_1` is the only index on `readings`.
- **Contract from an earlier version** (`j3`, the fixture `time-series-validator/contract.json`): `db update --dry-run` and `migration plan --name init` both refuse with "Collection readings is a time-series collection, so it cannot have a validator", "→ … run `contract emit` again …". After `contract emit`: `db update` "Applied 2 operation(s)", strict verify passes.

## Findings

1. **Low. The docs' copy route leaves the documents in a collection with another name, and the docs do not say how to keep the name.** The paragraph says to "copy them into a new collection, as the route the planner gives for renaming a time-series collection does: create the new collection …, copy the documents into it, rewritten as needed, and drop the old one". MongoDB 8.2.6 refuses `renameCollection` of a time-series collection (166). A user who only wants to rewrite old documents, not rename the collection, must either change the contract's collection name and follow the rename route, or copy the documents back into a recreated collection of the old name (which works, journey 4). One sentence saying so would help. The delete-and-insert route keeps the name and may be the one to suggest first for that case.
2. **Low, not from this branch.** `--backfill Reading.probe.zone` (a path into a value object) is read as a namespace and answered "The destination contract has no namespaces". The advice that follows says how to name a field, but not how to name a value object key (`Probe.zone` works). Seen on a time-series model, but the parsing is general.
3. **Low, not from this branch, still open.** An unused `--delete` gets `CLI.CONSENT_UNUSED` from `migration plan` and `MIGRATION.STATEMENT_ANSWERS_NO_QUESTION` from `db update` (round 2 finding 6, round 3 finding 5). Not tested again this round.

Not a finding, by design: renaming `value` to `amount` with no statement and no stored-name mapping plans nothing and warns of nothing, and the ORM then reads neither field from the old documents. The docs cover this ("A field added later is missing from them"), and the refusal of `--rename` points to the mapping that keeps the data readable.

Round 3 findings 1, 2, 3 and 4 are fixed.
