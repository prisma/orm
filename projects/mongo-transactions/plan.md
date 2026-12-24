# Plan

Spec: [spec.md](./spec.md). Coordinator: vader-75.

Merge policy: the MongoDB GA coordinator judges each pull request and takes it to Will; it stays a draft until then.

| Order | Slice | Outcome | Spec | Depends on | State |
| --- | --- | --- | --- | --- | --- |
| 1 | Runtime | `createMongoRuntime(...).transaction(fn)` works on a real server | 2 to 8, 10; criteria 1 to 11 and 15 through the runtime | Nothing | In review |
| 2 | Client | `db.transaction(fn)`, `upsert` in a transaction, and everything users read | 1, 9; criteria 1 to 14 through the client | Slice 1, and from the client API project the upsert slice and the names slice | Not started |

**Runtime** starts with failing tests for order and open streams (criterion 6), then failure tracking (criterion 4). Packages: `mongo-lowering`, `3-driver`, `7-runtime`. It writes the decision record, and corrects the sentences in ADRs 271 and 326, the MongoDB Family document and the runtime document that say MongoDB has no transactions, because they are wrong once it merges. It adds the new error code to the error reference, and an upgrade instruction for anyone who implements `MongoDriver`. `inTransaction()` is on the runtime from here on. Before it merges, the client API project has agreed that `db.runtime()` keeps `transaction` and `inTransaction`, because `main` can be released between the slices.

Agreed with the client API project on 2026-12-24: `MongoClientRuntime` has `transaction` and `inTransaction`, and `MongoRuntime` extends it. Whichever pull request merges first adds the two members, and the other moves or extends them. `RUNTIME.DECODE_FAILED` gets `write: 'in-transaction'` in whichever of this slice and the document reads slice merges second.

**Client** starts once the names slice is in review, on top of its branch if it has not merged. Packages: `orm`, `9-facade`. Its manual QA ports the Prisma 6 example from the spec, runs the documented retry loop under contention, and tries a standalone server. A fresh agent tries the changed skill text. It also replaces the skill's advice to use the driver's sessions (`queries.md`, `queries-mongo.md`, `runtime.md`) and the row in `docs/reference/mongodb-user-promise.md`. Until then the skill and the user promise say only that the runtime can run a transaction. How to use it is in the error reference, the decision record and the package's own documentation.

**Every slice** runs the test files it touches, plus typecheck and lint for its packages. The integration suite runs in the merge queue and not on pull requests, so the slice also runs `gh workflow run integration.yml --ref <branch>` on its final commit.

Close-out: delete this folder, close TML-2875, tell project 5.1 what to try (Atlas, a sharded cluster, a change of primary), the driver and server versions project that these tests must pass with driver 8, and project 4.1 that its pages set up a standalone server, where the first transaction fails.
