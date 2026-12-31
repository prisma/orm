# Plan

Spec: [spec.md](./spec.md). Each slice is decided and built with its own pull request, and is a proposal until then. Coordinator: ragnar-94.

Merge policy: nothing merges before the product manager and the MongoDB GA coordinator have approved the design as a whole. The coordinator then judges each pull request and takes it to Will; it stays a draft until then. Anything left to do at the release goes to the coordinator for `planning/rollout.md` on the branch `planning/mongodb-ga`.

| Order | Slice | Outcome | Spec | Documents it updates | State |
| --- | --- | --- | --- | --- | --- |
| 1 | Upsert | `upsert` inserts what `create` says | 1 | ADR 359 (new), MongoDB Family, error reference, skill, upgrade instructions | Merged, #31621 |
| 2 | Builder names, TML-4727 | `db.mql` builds, `db.query` and `db.execute` run, `from()` and `db.raw` take collection names; `from()` refuses a collection that stores several root models | 8 | ADRs 174, 201, 318 and 351, MongoDB Family, `Mongo Pipeline Builder.md`, error reference, skill, READMEs, the scaffold's `init-quick-reference.md`, the examples, upgrade instructions | In review |
| 12 | Model names | `db.orm` by model name; both of two models in one collection are in `db.orm` (TML-4377) | 8 | ADRs 172, 174, 175, 177, 178, 180, 238, 330 and 359, Data Contract, MongoDB Family, glossary, user promise, skill, READMEs, every example, upgrade instructions | In review, #31633. Stacked on slice 2 |
| 3 | Type trial | We know what the class types of ADR 265 cost on MongoDB. Thrown away | 5 | This plan | Not started |
| 4 | Client | `runtime()` is direct and cannot be closed by its caller; one URL option; the client type's new name | 2, 3, 4 | MongoDB Family, Runtime & Middleware Framework, ADR 219, ADR 318, user promise, README | Not started |
| 5 | Collection type | The class, its type state and row, writes that need a filter, and `/orm` becomes `/orm-client` | 5 | ADR 175, ADR 265, MongoDB Family, glossary | Not started |
| 6 | Custom classes | The `collections` option | 5 | README, skill | Not started |
| 7 | Value types | Embedded documents and unions are typed in `where`; updates and variant creates take input types | 6 | Skill, user promise | Not started |
| 8 | Writes inside the filter | `create`, `createAll`, `createAndCount` and `upsert` through a filtered collection no longer store a document the filter does not find | To be written | MongoDB Family, ADR 259, skill | Design first |
| 9 | Matched counts, TML-4697 | An update counts the documents that matched, as on PostgreSQL | 7 | Runtime and middleware, Runtime & Middleware Framework, MongoDB Family, error reference, skill, upgrade instructions | Taken out of slice 2 |
| 10 | Names set by an author, TML-4698 | `defineContract` takes no `roots`, and `mongo()` refuses a root that names a variant | 8 | ADR 174, MongoDB Family, error reference, skill, upgrade instructions | Taken out of slice 2 |
| 11 | Compile error for a shared collection, TML-4699 | `from()` on a collection that stores several root models doesn't compile | 8 | MongoDB Family, `Mongo Pipeline Builder.md`, the query builder's README, skill, upgrade instructions | Taken out of slice 2 |

The number of a slice is its name, and not its place in the order. Slices 9 and 11 need slice 2 and nothing else, and slice 10 needs slice 12. Each comes before GA, or not in Prisma 8 at all, because it would break working code.

One slice is built at a time, because the machine is shared. The next starts while the previous one is in review. Slices 5 to 7 follow each other because they change the same signatures. Slice 2 edits every call in the docs and examples, so it starts from the upsert branch once that is in review, and nothing else is built beside it.

**Type trial.** Convert `where`, `orderBy`, `limit`, `include` and one write, with a custom class and a contract with variants, and compare type instantiations with `main` on `examples/mongo-demo`. The limit is the one `test/type-perf` sets for SQL: 15% more, and no growth from 10 to 500 models. If it is exceeded, slice 5 is redesigned before it starts. Slice 5 adds the MongoDB cases to `test/type-perf`.

**Every slice** runs the test files it touches, plus typecheck and lint for its packages. The integration suite runs in the merge queue and not on pull requests, so the slice also runs `gh workflow run integration.yml --ref <branch>` on its final commit. Existing tests whose expectations change are listed in the pull request. A fresh agent tries the changed skill text and upgrade instructions.

**Upsert** starts with tests that compare each operation with `updateFirst` on the same stored document. If the change to `compileFieldOperations` from the project that fixes wrong data lands first, merge `main` and run them again. They run once on MongoDB 8.0 as well, the oldest server we support.

**Builder names and model names** were built as one pull request, #31633, and then divided, because each can be decided by itself and the whole was too large for anybody to read. Both are for the same release, because each breaks callers. The first is right without the second: it leaves `db.orm`, `roots` and every recorded contract as they are, and its documents say nothing about model names in `db.orm`. The second starts with failing tests for two models in one collection. Neither changes anything that its names don't need, so that a person can judge it. So `db.execute(plan)` counts the documents that an update changed, as the runtime does today, until slice 9. `defineContract` still takes `roots`, and `db.orm` serves those names, until slice 10. `from()` on a shared collection throws and compiles, until slice 11. The compiler has to find a collection's root model from the contract's types, so slice 2 measures type instantiations on `examples/mongo-demo` before and after. Slice 12 changes the recorded contracts by a script, and CI checks that a real emit gives the same.

Slice 2 lands before slice 4, so until then the skill and the error for a prepared handle given `db` say `await db.runtime()`, and `db.query` connects as the ORM does today. The manual QA of both takes a project emitted by 8.0.1-ea.0 through the upgrade: run on the old `contract.json`, emit, `migration plan` finds nothing to do, `db verify` passes.

Slice 2 also finishes TML-2400. An unknown name in `from()` already failed to compile for a real contract. The README and the test comment that denied it are corrected, and the test contract that hid it is typed like an emitted one.

**Matched counts, names set by an author, and the compile error** were built together with slices 2 and 12 once. Their code, tests and upgrade instructions are on the branch `wmadden-electric/mongo-names-before-split`, at `46734df359`, and each ticket names the files. Slice 9 reverses what the recorded design says about counts, and slice 10 a part of ADR 174, so each says why in the documents it corrects. Slice 11 has one cost: in a contract with a shared collection, a function that passes on a name of its own type parameter no longer compiles.

TML-2633 is not part of this project's slices. It moves two test files to the package's own `defineContract`.

**Collection type** builds a subclass directly to prove at run time that it survives the chain, because registration comes a slice later.

**Value types** also closes TML-3573, with type tests for a contract that is not emitted.

**Writes inside the filter** came out of the review of slice 1. `where({ tenantId: 7 }).create({ tenantId: 9 })` stores a document of tenant 9: MongoDB's `create` methods ignore the filter, and `upsert` lets `create` contradict it. ADR 259 says that such a call writes only rows inside the filter, and the SQL client checks that in a transaction. MongoDB cannot count on having transactions, so the design has to say which filters can be checked without one, and what happens with the others. A field that holds a list needs care: `where({ tags: 'x' })` finds a document whose `tags` are `['x', 'y']`. Refusing more calls after GA would break code, so this lands before it.

**Releases.** `main` can be released after any slice, so each is complete: code, docs, skill and upgrade instructions. Holding a release for MongoDB would hold back PostgreSQL fixes. No line of a user's code should change twice for the same reason, which gives two rules:

- Slices 2 and 12 come before the collection type, and every documented `(await db.runtime()).query(plan)` becomes `db.query(plan)` with slice 2, before slice 4 changes `db.runtime()`.
- `/orm` becomes `/orm-client` in the slice that renames what it exports.

Slice 12 changes the names in `roots` in `contract.json`, though no hash and no format. So it merges when it has passed, without waiting for the contract-fields project. Whichever of the two merges second regenerates the fixtures.

Close-out: manual QA of the examples on a real server, the upgrade instructions put in order with the changes that still compile first, this folder deleted, TML-3427 and PRS-153 closed, and a note on TML-2213 that types were matched without a shared base class.
