# Manual QA, round 6: a MongoDB time-series collection gets no validator

Date: 2026-11-30. Branch `gandhi-65/mongo-timeseries-no-validator`, commit `9c0d09c5c2`. Earlier rounds: [round 1](2026-11-30-qa-mongo-timeseries-no-validator.md), [round 2](2026-11-30-qa-mongo-timeseries-no-validator-round-2.md), [round 3](2026-11-30-qa-mongo-timeseries-no-validator-round-3.md), [round 4](2026-11-30-qa-mongo-timeseries-no-validator-round-4.md), [round 5](2026-11-30-qa-mongo-timeseries-no-validator-round-5.md).

Status: done. No defect found in this branch's changes. Round 5's change matrix and quick passes give the same results. The `--convert`, variant `--convert` and `--backfill` refusals all end "the documents written before are not changed", and in each case following the advice plans nothing and leaves the documents as they were. A statement naming a field the model does not have is refused by the CLI before planning, on a `tolerated` and on a managed time-series collection alike. Both changed docs sentences hold on a live server. Two low findings, neither from this branch.

## Setup

- `dist` was older than the source: `packages/3-targets/mongo/1-target/dist/control.mjs` was built at 16:35:18, and five files under `src/core/migrations/` changed after it. Rebuilt once: `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock mise exec -- pnpm build` (103 tasks, 94 cached). Afterwards no source file under `packages/3-targets/mongo/1-target/src` is newer than `dist/control.mjs`, and `dist/control.mjs` holds "are not changed".
- The built CLI through `examples/mongo-demo/node_modules/.bin/prisma`.
- MongoDB 8.2.6, one-node replica set from mongodb-memory-server, started by `wip/mongo-timeseries/qa6/startdb.mjs` with its own URI file `wip/mongo-timeseries/qa6/db-uri.txt`. `wip/qa-mongo/db-uri.txt` was not touched. The server was stopped at the end.
- Helpers and contracts copied from `qa5/` into `wip/mongo-timeseries/qa6/`, paths changed to `qa6`. New: `seed.sh` (inserts a `temp` reading with `level: 'low'` and a `humid` reading with `level: 'critical'`), `refusals.sh` (plans a change with a statement, then without it, and prints the documents), `stmt.sh`, and contracts `ctr/tts0.ts` and `ctr/tts-double.ts` (`t0.ts` and `to-double.ts` with `controlPolicy: 'tolerated'` on `Reading`) and `ctr/idx-nometa.ts` (`idx.ts` without a metaField).
- Projects `u` (set up with `db update`) and `m` (`migration plan --name init`, `db migrate`) on `ctr/t0.ts`, each seeded with `seed.sh`.

## Journeys

### 1. Round 5's change matrix (`u`, `m`)

`sh matrix.sh`, output in `qa6/run-changes.log`. Same results as round 5:

| Change | `migration plan` | `db update --dry-run` | `db update`, twice |
| --- | --- | --- | --- |
| Remove enum value `Level.Critical` | "⚠ Planned 0 operation(s). The storage the contract describes changed, but the database needs no operation for it, so the migration has none. What changed: value set "Level"." No other warning | 0, no warning | "(no operations)" both times |
| Remove variant, change discriminator, add optional or required `unit`, remove `value`, `value` to Double, rename `value` with or without `.mongo({ field: 'value' })` | "✔ No changes detected" | 0, no warning | clean |

No command failed and no other warning appeared. `db verify --strict` passed after every change ("Database marker and schema match contract", 9 of 9), and again on `u` and `m` at `t0.ts` at the end. The ORM read the documents as stored: `level: "critical"` stays, `value` is gone after its removal and after the unmapped rename, and `"amount":1` appears after the mapped rename.

### 2. Quick passes

- **First migration** (`m`): "✔ Planned 2 operation(s)", "✔ Applied 1 migration(s) (2 operation(s))". `readings` is `timeseries` and has no validator.
- **metaField** (`j1`): first `db update` "Applied 2 operation(s)", `--dry-run` "Planned 0 operation(s)", second `db update` "(no operations)", strict verify passes, `sensor_1_at_1` is the only index.
- **Contract from an earlier version** (`j3`, fixture `packages/3-targets/mongo/1-target/test/fixtures/time-series-validator/contract.json`): `db update --dry-run` and `migration plan --name init` both refuse with "Collection readings is a time-series collection, so it cannot have a validator" and "→ … If the contract was emitted from models, run `contract emit` again …". After `contract emit`: `db update` "Applied 2 operation(s)", strict verify passes.

### 3. The refusal texts (`m`)

`sh refusals.sh m <contract> <statement>`, output in `qa6/refusals.log`.

`to-double.ts`, `migration plan --convert Reading.value`:

```text
✘ [MIGRATION.PLANNING_FAILED] Migration planning failed
  why: Cannot convert field "value" in collection "readings": it is a time-series collection
→ MongoDB updates the documents of a time-series collection only through its metaField, so a data transform cannot convert the values of the field. Run this command again without this statement: the collection has no validator, so without it the plan rewrites nothing there, and the documents written before are not changed.
```

`add-req.ts`, `migration plan --backfill Reading.unit`:

```text
  why: Cannot backfill field "unit" in collection "readings": it is a time-series collection
→ MongoDB updates the documents of a time-series collection only through its metaField, so a data transform cannot fill the field. Run this command again without this statement: … and the documents written before are not changed.
```

`disc.ts` (`Humid` becomes `humidity`), `migration plan --convert Humid`, and the same from `db update --dry-run --convert Humid`:

```text
  why: Cannot convert variant "Humid": collection "readings" is a time-series collection
→ MongoDB updates the documents of a time-series collection only through its metaField, so the plan does not rewrite the documents of a variant there. Run this command again without this statement: … and the documents written before are not changed.
```

The advice was followed each time: without the statement, `migration plan` says "✔ No changes detected" and `db update --dry-run` "Planned 0 operation(s)". The documents stay as they were: `value` stays `1` and `2`, no `unit` is added, and the `humid` reading keeps `kind: "humid"`. So "are not changed" is true for all three. Under `db update`, `--convert Reading.value` and `--backfill Reading.unit` still get `MIGRATION.STATEMENT_NEEDS_MIGRATION_FILE`, as in round 5.

### 4. A `tolerated` time-series collection, and a field the model does not have (`tts`, `m`)

`tts`: `Reading` as in `t0.ts` with `controlPolicy: 'tolerated'`. Set up by migration; `readings` is `timeseries` with no validator; seeded. Output in `qa6/missing-field.log`.

- A field the model has (`tts-double.ts`, `migration plan --convert Reading.value`): refused for the control policy, not for being time-series. The text is true: nothing needs changing, and nothing changes.

```text
  why: Cannot convert field "Reading.value": collection "readings" has control policy "tolerated"
→ Leave out this statement.
```

- A field the model does not have: `--convert Reading.nosuch` (on `tts-double.ts` and `tts0.ts`), `--backfill Reading.nosuch` and `--convert Temp.nosuch` are all refused by the CLI before planning, under `migration plan` and `db update --dry-run`:

```text
✘ [MIGRATION.STATEMENT_UNRESOLVED] Cannot resolve statement "--convert Reading.nosuch"
  why: The destination model "Reading" has no field "nosuch" (fields: _id, at, kind, level, sensor, value).
→ A --convert statement names the field as the destination contract names it: after --rename User.age:User.years, write --convert User.years. Names match exactly, including case.
```

The managed time-series collection in `m` gives the same text. So the `--convert` time-series check, which no longer asks about the control policy, is not reached for a missing field, and the user never sees the time-series ending there. One exception: `db update --dry-run --backfill Reading.nosuch` gives `MIGRATION.STATEMENT_NEEDS_MIGRATION_FILE` instead of `STATEMENT_UNRESOLVED`, on `tts` and `m`. See finding 1.

### 5. The two changed docs sentences, on a live server

From the time-series paragraph in `docs/architecture docs/subsystems/7. Migration System.md`. Output in `qa6/stored.log` and `qa6/indexes.log`.

**The stored-name condition.** "`db update` refuses it as a rename of the field when its origin contract holds the field under the old stored name; an origin contract left stale by an earlier change that kept the storage hash does not, and then nothing is refused." Both halves hold:

- Origin holds `value` (`u`, set up on `t0.ts`, then `stored.ts`): `db update --dry-run` and `db update` refuse, "Cannot rename field "value" to "val" in collection "readings": collection "readings" is a time-series collection", with the advice to keep the stored name.
- Stale origin (`st`): `db update` on `rm-value.ts` (no `value`), then `db update` on `t0.ts` ("(no operations)", same storage hash, so the stored origin stays `rm-value.ts`), then seeded, then `stored.ts`. `db update --dry-run` "Planned 0 operation(s)", `db update` "(no operations)", no refusal, strict verify passes. The documents still hold `value`, and the ORM reads both readings without `value`, as the docs say.
- `migration plan` on `stored.ts` (`m`): "✔ No changes detected".

**The copy route's indexes.** "A copy with `$out` gives the new time-series collection only the index MongoDB creates on its metaField, so create the collection's declared indexes on it again: `db update` creates them, and under `db migrate`, whose migrations have already run, create them by hand." Holds:

- `db update` project (`ixu`, `ctr/idx.ts` declares `{ value: 1 }`): before the copy the indexes are `sensor_1_at_1`, `value_1`. After copy and copy back (`advice.mjs ixu copy`), only `sensor_1_at_1`. `db verify --strict` fails, "missing: readings/index:value_1". `db update` plans "Create index value_1 on readings (value:1)" and applies it; strict verify passes.
- `db migrate` project (`ixm`): after copy and copy back, `migration status` says "Up to date", `db migrate` does nothing, strict verify fails the same way. `createIndex({ value: 1 }, { name: 'value_1' })` by hand: strict verify passes, status "Up to date".
- Without a metaField (`ixn`, `ctr/idx-nometa.ts`): after the copy back the collection has no index at all. The sentence still reads true, since MongoDB creates no metaField index there.

## Findings

1. **Low, not from this branch.** With a statement naming a field the model does not have, `db update --dry-run --convert Reading.nosuch` gives `MIGRATION.STATEMENT_UNRESOLVED` ("The destination model "Reading" has no field "nosuch""), but `db update --dry-run --backfill Reading.nosuch` gives `MIGRATION.STATEMENT_NEEDS_MIGRATION_FILE` ("--backfill asks for a migration file … The database is already at the emitted contract …"). The user learns only from `migration plan` that the field name is wrong. The text comes from `packages/1-framework/3-tooling/cli/src/utils/cli-errors.ts`, last changed by #31192. The same message names the storage hash for `--convert` ("already at `78f1…`") and says "the emitted contract" for `--backfill`.
2. **Low, not from this branch, still open.** An unused `--delete` gets `CLI.CONSENT_UNUSED` from `migration plan` and `MIGRATION.STATEMENT_ANSWERS_NO_QUESTION` from `db update` (round 2 finding 6 to round 5 finding 2). Not tested again this round.

Not a finding: after a copy under `db migrate`, `db verify --strict` advises `prisma db update` to create the missing index, while the docs say to create it by hand. Both work. The verify advice is generic and not from this branch.

Round 5 finding 1 is fixed in the docs, and the fix holds on a live server.
