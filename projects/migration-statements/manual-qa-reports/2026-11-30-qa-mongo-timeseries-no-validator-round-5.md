# Manual QA, round 5: a MongoDB time-series collection gets no validator

Date: 2026-11-30. Branch `gandhi-65/mongo-timeseries-no-validator`, commit `b404c376fb`. Earlier rounds: [round 1](2026-11-30-qa-mongo-timeseries-no-validator.md), [round 2](2026-11-30-qa-mongo-timeseries-no-validator-round-2.md), [round 3](2026-11-30-qa-mongo-timeseries-no-validator-round-3.md), [round 4](2026-11-30-qa-mongo-timeseries-no-validator-round-4.md).

Status: done. No defect found in this branch's changes. Round 4's change matrix and quick passes give the same results. The `--backfill` refusal now ends "the documents written before are not changed", which is true for a new field and for an optional field made required. A value object held through a union by a time-series model gets no warning; held also by a managed collection, it does. A `tolerated` collection gets no validator advice; the same change on a managed collection does. The docs' new sentences hold on a live server. One new low finding about the docs' copy route (finding 1); one old finding not from this branch is still open (finding 2).

## Setup

- The built CLI through `examples/mongo-demo/node_modules/.bin/prisma`. No build was run. `packages/3-targets/mongo/1-target/dist/control.mjs` was built at 16:35:18, after the newest changed source file (16:31:46). The other change under `packages/` since round 4 is a test file. `dist/control.mjs` and the public `@prisma/orm-target-mongo` bundle hold "are not changed".
- MongoDB 8.2.6, one-node replica set from mongodb-memory-server, started by `wip/mongo-timeseries/qa5/startdb.mjs` with its own URI file `wip/mongo-timeseries/qa5/db-uri.txt`. `wip/qa-mongo/db-uri.txt` was not touched. The server was stopped at the end.
- Helpers and contracts copied from `qa4/` into `wip/mongo-timeseries/qa5/`, paths changed to `qa5`. New: `unionize.mjs` (turns an emitted field into a union of two value objects, since the TypeScript builder and PSL cannot write unions), and contracts `ctr/un0.ts`, `ctr/un-retype.ts`, `ctr/us-0.ts`, `ctr/us--retype.ts`, `ctr/tol0.ts`, `ctr/tol-retype.ts`, `ctr/man0.ts`, `ctr/man-retype.ts`, `ctr/stored.ts`, `ctr/idx.ts`.
- Projects `u` (set up with `db update`) and `m` (`migration plan --name init`, `db migrate`) on `ctr/t0.ts`, each with a `temp` reading (`level: 'low'`) and a `humid` reading (`level: 'critical'`).

## Journeys

### 1. Round 4's change matrix (`u`, `m`)

`sh matrix.sh`, output in `qa5/run-changes.log`. Same results as round 4, change by change:

| Change | `migration plan` | `db update --dry-run` | `db update`, twice |
| --- | --- | --- | --- |
| Remove enum value `Level.Critical` | "⚠ Planned 0 operation(s). … What changed: value set "Level"." No other warning | 0, no warning | "(no operations)" both times |
| Remove variant, change discriminator, add optional or required `unit`, remove `value`, `value` to Double, rename `value` with or without `.mongo({ field: 'value' })` | "No changes detected" | 0, no warning | clean |

`db verify --strict` passed after every change and after each return to `t0.ts`. The ORM read the documents as stored: `level: "critical"` stays, `value` is gone after its removal and after the unmapped rename, and `"amount":1` appears after the mapped rename.

### 2. Quick passes

- **First migration** (`m`): "✔ Planned 2 operation(s)", "✔ Applied 1 migration(s) (2 operation(s))". `readings` is `timeseries` and has no validator.
- **metaField** (`j1`): first `db update` "Applied 2 operation(s)", `--dry-run` "Planned 0 operation(s)", second `db update` "(no operations)", strict verify passes, `sensor_1_at_1` is the only index.
- **Contract from an earlier version** (`j3`, fixture `time-series-validator/contract.json`): `db update --dry-run` and `migration plan --name init` both refuse with "Collection readings is a time-series collection, so it cannot have a validator", "→ … run `contract emit` again …". After `contract emit`: `db update` "Applied 2 operation(s)", strict verify passes.

### 3. The `--backfill` refusal text

A new required field (`m`, `t0.ts` to `add-req.ts`) and an optional field made required (`b`, set up by migration on `add-opt.ts`, one document with `unit: 'c'` and one without, then `add-req.ts`). `migration plan --backfill Reading.unit` gives the same text for both:

```text
✘ [MIGRATION.PLANNING_FAILED] Migration planning failed
  why: Cannot backfill field "unit" in collection "readings": it is a time-series collection
→ MongoDB updates the documents of a time-series collection only through its metaField, so a data transform cannot fill the field. Run this command again without this statement: the collection has no validator, so without it the plan rewrites nothing there, and the documents written before are not changed.
```

The ending is true in both cases. Followed on `b`: "✔ No changes detected"; `db update --dry-run` "Planned 0 operation(s)"; the documents stay as they were (`{"kind":"temp"}`, `{"kind":"humid","unit":"c"}`). `db update --backfill Reading.unit` still gives `MIGRATION.STATEMENT_NEEDS_MIGRATION_FILE`, as in round 4.

The key fill on a value object (`vo`, `vo0.ts` to `vo-zone.ts`, `--backfill Probe.zone`) ends the same way: "… a data transform cannot fill the key. … and the documents written before are not changed." Followed: 0 operations, no warning.

### 4. A value object held through a union (`un`, `us`)

`un`: `Reading` (time-series) holds `device`, a union of value objects `Probe { serial: String }` and `Gauge { level: Int }`. Emitted with both as plain value object fields, then turned into a union with `unionize.mjs`. Set up by migration; two documents, one of each shape. Strict verify passes. Then `Probe.serial` changes to `Int`.

- `migration plan`: "⚠ Planned 0 operation(s). … What changed: value object "Probe"." No other warning.
- `db update --dry-run`: "Planned 0 operation(s)", "(no operations)", no warning.

`us`, the control: the same, and `Device` (managed, with a validator) also holds `Probe` directly. Both commands plan "Update validator on devices (changed: probe)" with the warning:

```text
⚠ Field "Probe.serial" of a value object changes type. No statement (--rename, --delete, --convert, --backfill) covers this change, so the plan does not rewrite the documents. Write a dataTransform in migration.ts, before the validator change, that rewrites them to fit; until they fit, the validator change checks the documents and fails the apply. With db update, plan the change with migration plan instead.
```

### 5. A `tolerated` collection (`tol`, `man`)

`tol`: `Device` with `controlPolicy: 'tolerated'`, a `state: String` field and `probe: Probe`. The emitted contract gives `devices` no validator. Set up by migration, one document. Then `Probe.serial` to `Int` and `state` gains enum `Status`.

- `migration plan`: "⚠ Planned 0 operation(s). … What changed: value object "Probe"." No `documentsNotRewritten` warning.
- `db update --dry-run`: "Planned 0 operation(s)", "(no operations)", no warning.

`man`, the control: the same contracts without `controlPolicy`. `migration plan` warns `Field "Device.state" gains enum "Status"` and `Field "Probe.serial" of a value object changes type`, and plans "Update validator on devices (changed: probe, state)".

### 6. The docs' new sentences, on a live server

From the time-series paragraph in `docs/architecture docs/subsystems/7. Migration System.md`.

**A field that keeps its name and gets a new stored name** (`ctr/stored.ts`: `value` stored as `val`). The docs say `db update` refuses it as a rename, `migration plan` writes nothing, and the old documents then read as missing the field. All three hold:

- `db update --dry-run` and `db update`:

```text
  why: Cannot rename field "value" to "val" in collection "readings": collection "readings" is a time-series collection
→ The stored name of field "Reading.value" changes from "value" to "val", and MongoDB updates the documents of a time-series collection only through its metaField, so the plan cannot move the values of a field in them. Keep the stored name: store the field as "value" (with .mongo({ field: "value" }) on the field in contract.ts), then run this command again.
```

- `migration plan`: "✔ No changes detected", the storage hash unchanged; `migration status` "Up to date"; `db verify --strict` passes.
- The ORM then reads both readings without `value`.

**Keeping the collection's name.** The docs now suggest delete-and-insert first and say how the copy route keeps the name.

- Delete and insert (`advice.mjs b delins`): "deleted 1 inserted 1"; the document holds `level: "high"` with its old `_id`. Strict verify passes.
- `renameCollection` of `m.readings`: refused, "166 CommandNotSupportedOnView cannot rename view: m.readings", as the docs now say.
- Copy and copy back (`advice.mjs m copy`): copy to `readings_copy` with the same time-series options, drop `readings`, copy back into `readings`, drop the copy. `readings` is `timeseries` with the same options and the rewritten documents with their `_id`s. Strict verify passes, `db update --dry-run` plans 0, `migration status` "Up to date".
- Copy and copy back with a declared index (`ix`, `ctr/idx.ts` adds `{ fields: { value: 1 } }`): after the copy back, `readings` has only `sensor_1_at_1`. `db verify --strict` fails, "missing: readings/index:value_1". `db update` then plans "Create index value_1 on readings (value:1)". See finding 1.

### 7. Round 4 finding 3, checked again

On `rm-value.ts`, `migration plan --delete Reading.value` gives `CLI.CONSENT_UNUSED` ("--delete Reading.value was given but nothing in this run asked about Reading.value."), and `db update --dry-run --delete Reading.value` gives `MIGRATION.STATEMENT_ANSWERS_NO_QUESTION`. Unchanged.

## Findings

1. **Low. The docs' copy route does not say to create the collection's indexes again.** `$out` into a new time-series collection creates only the metaField index. A user who follows the copy route, to keep the name or to rename, loses every index the contract declares. `db verify --strict` catches it ("missing: readings/index:value_1") and `db update` creates it again. A project that only uses `db migrate` must create it by hand, since its migrations are already applied. One clause in the copy route ("and create its indexes again") would cover it. The delete-and-insert route keeps the indexes, which is one more reason the docs are right to suggest it first.
2. **Low, not from this branch, still open.** An unused `--delete` gets `CLI.CONSENT_UNUSED` from `migration plan` and `MIGRATION.STATEMENT_ANSWERS_NO_QUESTION` from `db update` (round 2 finding 6, round 3 finding 5, round 4 finding 3).

Not a finding, by design: a stored-name change with no statement plans nothing under `migration plan` and gives no warning, and the ORM then reads the field as missing. The docs now name this case, and `db update` refuses it with the advice that keeps the data readable.

Round 4 finding 1 is fixed in the docs. Round 4 finding 2 (`--backfill Reading.probe.zone` read as a namespace) was not tested again this round.
