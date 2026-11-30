# Manual QA: a MongoDB time-series collection gets no validator

Date: 2026-11-30. Branch `gandhi-65/mongo-timeseries-no-validator`, commit `babdce5c7a`.

Status: done. The fix works. A time-series collection is now created from a contract on MongoDB 8.2.6. A contract with a validator on one is refused with advice that helps. A command the server refuses is reported as `MIGRATION.EXECUTION_FAILED` with MongoDB's code and name. Two new problems came up, both in what happens after the collection exists: a second `db update` drops the index MongoDB makes for a `metaField` (finding 1), and `migration plan` no longer sees any field change of a time-series model (finding 2).

## Setup

- The built CLI from the worktree, through `examples/mongo-demo/node_modules/.bin/prisma`. `dist` was built at 12:07 from the second commit's code (it holds "Fix what MongoDB names" and the `MongoServerError` check); the commit itself is later. No build was run.
- MongoDB 8.2.6, one-node replica set from mongodb-memory-server, started by `wip/mongo-timeseries/qa/startdb.mjs`, with its own URI file `wip/mongo-timeseries/qa/db-uri.txt`. `wip/qa-mongo/db-uri.txt` was not touched. The server was stopped at the end.
- Helpers in `wip/mongo-timeseries/qa/`: `mk.sh` (project with its own database), `p.sh` (runs the CLI), `q.sh`/`q.mjs` (runs a driver call), `show.mjs` (prints each collection's options and validator from a `contract.json`), `addval.mjs` and `rehash.mjs` (journey 5). Contracts in `ctr/`, projects `j1` to `j6`.
- PSL has no syntax for time-series collections (the Mongo PSL interpreter knows `@@map`, `@@index`, `@@unique`, `@@textIndex`, `@@base`, `@@discriminator`, `@@type`), so every journey uses a `contract.ts` with `collectionOptions: { timeseries }`. That is not new.

## Journeys

### 1. `db update` from a contract with a time-series model and an enum (`j1`, `j1m`, `j1n`, `j1i`)

Contract `ctr/j1.ts`: `Device` (`devices`, enum `Status` with `active`/`retired`) and `Reading` (`readings`, `timeseries: { timeField: 'at', metaField: 'sensor', granularity: 'minutes' }`). A first try without the enum in `defineContract({ enums })` gave a clear `CONTRACT.ENUM_UNKNOWN`.

- `contract emit`: `devices` has a validator listing `["active","retired"]`; `readings` has its `timeseries` options and `validator= none`.
- First `db update`: "Applied 2 operation(s)", "Create collection devices", "Create collection readings". `listCollections` shows `readings` as `type: "timeseries"` with no validator.
- Second `db update`: **not empty**. "Applied 1 operation(s)", "Drop index sensor_1_at_1 on readings (sensor:1, at:1)". MongoDB creates that index itself when a `metaField` is given. A third `db update` plans nothing. Before the second run, `db verify` warns "readings/index:sensor_1_at_1" and `db verify --strict` fails with "extra: readings/index:sensor_1_at_1". See finding 1.
- Without a `metaField` (`j1n`) the second `db update --dry-run` says "No operations."
- Declaring the index in the contract (`indexes: [{ fields: { sensor: 1, at: 1 } }]`, `j1i`) also fixes it: the first run says "Applied 2 of 3 operation(s) …; the other 1 had nothing to do, since their postchecks already held", and the next plan is empty.
- Client (`j1/app.ts`, `@prisma/orm-mongo/runtime`): created a device, inserted three readings with `createAll`, read back the two for `sensor: 'probe-1'` and counted 3. A bad enum value was refused by the client: `"broken" is not a value of enum Status; the values are "active" and "retired"`. Straight through the driver, `devices` refused it ("Document failed validation"), and `readings` accepted `value: "not-an-int"`, as expected with no validator.

### 2. `migration plan` and `db migrate` (`j2`, `j2m`)

- `j2` (index declared): `migration plan --name init` planned 3 operations. The preview shows `db.createCollection("readings", { timeseries: {"timeField":"at","metaField":"sensor","granularity":"minutes"} })` with no validator. `db migrate` applied it ("2 of 3 operation(s); the other 1 had nothing to do"). The next `migration plan` says "No changes detected", `migration status` "Up to date", `db verify --strict` passes.
- `j2m` (no index declared): the same, but `db verify` then warns about `sensor_1_at_1`, as in journey 1.

### 3. A contract with a validator on the time-series collection (`j3`)

- The fixture `packages/3-targets/mongo/1-target/test/fixtures/time-series-validator/contract.json`, copied as it is, never reaches the planner: every command stops with `CONTRACT.VALIDATION_FAILED`, "records the storage hash bd2d1aeb…, but its storage section hashes to f16ce771…". Its hash is the one without the validator. The planner test loads it without checking the hash, so this is fine for the test, but it is not what a user would have.
- With the hash the error names written into the file (what this release's emitter before the fix would have written; saved as `qa/j3-validator-contract.json`), `db update`, `db init` and `migration plan` all print:

  ```text
  ✘ [MIGRATION.PLANNING_FAILED] Migration planning failed
    why: Collection readings is a time-series collection, so it cannot have a validator
  → MongoDB refuses a validator on a time-series collection, when it creates the collection and in a later collMod. If the contract was emitted from models, run `prisma contract emit` again: a contract built from models gives a time-series collection no validator. If it was written by hand, remove the validator from collection readings, or remove its timeseries option.
  ```

  The message says what is wrong and leads with the fix most users need. Nothing was created.
- With `readings` already made by hand as a time-series collection, `db update` gives the same refusal (the `collMod` path). `db sign` instead says "missing: readings/validator" and advises `prisma db update`, which then gives the refusal above. Acceptable; see finding 5.

### 4. Changing a time-series model's field (`j2`, with two documents in `readings`)

| Change | `migration plan` | `db update --dry-run` |
| --- | --- | --- |
| Add optional `unit` | "No changes detected" | not run |
| Add required `unit` | "No changes detected" | refused: `Cannot fill field "unit" in collection "readings": it is a time-series collection` … "Make the field optional in the contract" |
| Remove `value` | "No changes detected" | refused: `Cannot remove field "value" …` … "Keep the field in the contract, as an optional field if new documents leave it out" |
| `value` Int to Double | "No changes detected" | refused: `Cannot cast field "value" …` … "Keep the field's type in the contract" |
| Rename `value` to `amount`, with `--rename Reading.value:Reading.amount` | refused: `Cannot rename field "Reading.value" to "Reading.amount": collection "readings" is a time-series collection` … "store the field as "value" (with @map("value") in PSL)" | not run |
| The same rename, no statement | "No changes detected" | not run |
| `granularity` minutes to hours | refused: "Cannot change immutable collection option 'timeseries' on readings" | not run |

Each time `from` and `to` are the same storage hash: with no validator, a time-series model's fields are not in the storage section at all. After adding the required `unit`, the client read both documents with `unit` missing, although its type says `string` (`read.ts` printed `undefined`). See findings 2 to 4.

### 5. Refusals from the server (`j5`, `j5b`, `j5u`)

- A migration as an earlier release planned it: I planned `init` with this release, added a validator to the `readings` create in `ops.json` (`addval.mjs`) and rehashed `migration.json`. `db migrate`:

  ```text
  ✘ [MIGRATION.EXECUTION_FAILED] Operation collection.readings.create failed: MongoDB refused the command with error 72 (InvalidOptions): j5.readings: 'timeseries' is not allowed with 'validator'
    why: Fix what MongoDB names, then run the command again; operations that already ran are skipped. The operations that ran before the failure stay applied.
  → Resolve the cause the failure names, then re-run `prisma db migrate`
  ```

  JSON payload: `operationId: "collection.readings.create"`, `mongoCode: 72`, `codeName: "InvalidOptions"`, `failingSpace: "app"`, and `databaseUnchanged: false` on the first run (`devices` had been created), `true` on the re-run (only the refused create ran). Both are right. Before the fix this was `CLI.UNEXPECTED`.
- A unique index on a time-series collection (`indexes: [{ fields: { value: 1 }, options: { unique: true } }]`): `contract emit` accepts it, and `db update` gives `MIGRATION.EXECUTION_FAILED`, "MongoDB refused the command with error 72 (InvalidOptions): Unique indexes are not supported on time-series collections", "The failed apply changed nothing." The index was not created. See finding 6.

### Also checked

- An enum whose codec a validator cannot list (`mongo/date@1`), stored only in a time-series model (`j6`): `contract emit` accepts it. The same enum in a regular collection is refused with `CONTRACT.ENUM_INVALID`. This matches the rule that an enum is refused only where a validator is written.

## Findings

1. **Medium. A second `db update` drops the index MongoDB creates for a `metaField`.** MongoDB 8.2.6 makes `<metaField>_1_<timeField>_1` when it creates a time-series collection with a `metaField`. The contract does not declare it, so the next `db update` plans and applies "Drop index sensor_1_at_1 on readings", with no question. The brief expects that run to plan nothing. The drop loses MongoDB's default index for queries by sensor and time, and `db verify --strict` fails on the fresh database before it. Declaring the index in the contract avoids it. Either the contract should state that index for a time-series collection with a `metaField`, or the planner and verifier should treat it as part of the collection.
2. **High. `migration plan` sees no field change of a time-series model.** The contract now gives a time-series collection no validator, so its fields no longer reach the storage section and its storage hash. Adding a required field, removing one, changing a type or renaming one without a statement all give "No changes detected". `db update` refuses the same changes, so the two commands disagree. A user on migrations ships the change with no migration, and the client then reads documents that lack a required field typed as `string`. Before this branch the validator carried the fields, so `migration plan` would have met the same refusals as `db update`.
3. **Low. The rename refusal names PSL syntax for a model PSL cannot write.** "store the field as "value" (with @map("value") in PSL)": a time-series model can only be written in `contract.ts`.
4. **Low, not from this branch. A granularity increase is refused as if `timeseries` could not change.** "Cannot change immutable collection option 'timeseries'" and "MongoDB does not support modifying the 'timeseries' option after collection creation". MongoDB allows raising `granularity` with `collMod`. The message is also short on what to do.
5. **Low. `db sign` and `db verify` on the old contract advise `db update` first.** They report "missing: readings/validator" and advise `prisma db update`, which then gives the helpful refusal. One extra step; the user still gets there.
6. **Low. `contract emit` accepts a unique index on a time-series model.** The server refuses it at apply, now with a clear structured error. It could be refused when the contract is built, as other index shapes MongoDB refuses already are.
7. **Low, note on the test fixture.** The fixture's storage hash leaves out its validator, so the CLI refuses the file on its hash before the planner runs. The planner refusal is reachable from the CLI only with a hash computed over the validator, as an emitter before this fix wrote it. The test proves the planner check, not the path a user takes.
