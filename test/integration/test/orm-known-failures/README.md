# Known failures of the SQL ORM client

Each test here is marked `it.fails` because the ORM client does not yet do what it should. A test records two outcomes of its call: what happens today and what should happen. Its body throws only while the call has today's outcome, so the test starts failing the run as soon as the outcome changes, for whatever reason. When a fix gives the expected outcome, move the test beside the fix as a plain test that asserts it.

Database setup and the rows a test needs are created in suite hooks (`beforeAll`, with cleanup in `afterAll`), one database per `describe`. `it.fails` inverts a failure in the test body and in `beforeEach` and `afterEach` too, so setup there would pass the test when it fails; a failing suite hook fails the run. The tests run with `retry: 0`: vitest retries an `it.fails` test whose body throws before it inverts the result, and a retry would repeat the call on the rows the first attempt changed.

| Test | What happens today |
| --- | --- |
| `select` before `create` on a variant stored in its own table | `select` is ignored and every field is returned |
| `create` on a variant stored in its own table, with a relation callback | refused with `ORM.FIELD_UNKNOWN` |
| `upsert` on a variant whose key a row of another variant holds | updates that row and returns it, though the variant does not contain it |
| `updateFirst` whose filter across a relation its own nested write stops matching | the nested write is kept and the record is not updated |
| `deleteAll` returning rows, on a model related to itself with `onDelete: SetNull` | with `RETURNING`, a row another deleted row changed comes back with its foreign key `null`; without, as it was before the delete |
| `updateFirst` of a key, on a model related to itself with `onUpdate: Cascade` | with `RETURNING` the call returns the foreign key as written, and the table holds what the cascade left |
| Postgres: a `TimeTemporal(p)` value from `23:59:59.5` up | the database rounds it to `24:00:00`; the create stores the row and then fails with `RUNTIME.DECODE_FAILED`, and so does every read of it |

The two cascade cases follow from what `RETURNING` reports in SQL, so they may be accepted; the tests then need to say so.

The fixtures are emitted contracts: `pnpm emit` in `test/integration` writes `fixtures/*/generated/`. `sqlite-without-returning` emits the `sqlite` schema without the `db.returning` capability, for the client that reads rows back without `RETURNING`.
