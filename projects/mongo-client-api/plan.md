# Plan

Spec: [spec.md](./spec.md). Coordinator: ragnar-94.

Merge policy: nothing merges before the product manager and the MongoDB GA coordinator have approved the design as a whole. The coordinator then judges each pull request and takes it to Will; it stays a draft until then. Anything left to do at the release goes to the coordinator for `planning/rollout.md` on the branch `planning/mongodb-ga`.

| Order | Slice | Ticket | Outcome | Spec | Documents it updates | State |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Upsert | TML-4515 | `upsert` inserts what `create` says | 1 | MongoDB Family, skill, upgrade instructions | In progress |
| 2 | Names | TML-4516, TML-4377, TML-2400, TML-2633 | `db.orm` by model name, `db.mql` builds, `db.query` and `db.execute` run; a count is the documents that matched; TML-4377 | 7, 8 | ADRs 174, 175, 201, 238, 318, 330 and 351, Data Contract, MongoDB Family, Runtime & Middleware Framework, `Mongo Pipeline Builder.md`, glossary, error reference, user promise, skill, READMEs, the scaffold's `init-quick-reference.md`, every example | Next |
| 3 | Type trial | TML-3427 | We know what the class types of ADR 265 cost on MongoDB. Thrown away | 5 | This plan | Not started |
| 4 | Client | TML-4517 | `runtime()` is direct and cannot be closed by its caller; one URL option; the client type's new name | 2, 3, 4 | MongoDB Family, Runtime & Middleware Framework, ADR 219, ADR 318, user promise, README | Not started |
| 5 | Collection type | TML-3427 | The class, its type state and row, writes that need a filter, and `/orm` becomes `/orm-client` | 5 | ADR 175, ADR 265, MongoDB Family, glossary | Not started |
| 6 | Custom classes | TML-4518 | The `collections` option | 5 | README, skill | Not started |
| 7 | Value types | TML-4519, TML-3573, TML-4629 | Embedded documents and unions are typed in `where`; updates and variant creates take input types; the type of `create` includes a model's embedded models, once it is settled whether they are required there (TML-4629, before GA) | 6 | Skill, user promise | Not started |
| 8 | Writes inside the filter | TML-4475 | `create`, `createAll`, `createAndCount` and `upsert` through a filtered collection no longer store a document the filter does not find | To be written | MongoDB Family, ADR 259, skill | Design first |

One slice is built at a time, because the machine is shared, and one worker runs at a time: implementer, reviewer or QA. No new slice starts while a finished pull request of this project waits for Will or for another project's merge. CI does the builds, type checks and suites. Slices 5 to 7 follow each other because they change the same signatures. Slice 2 edits every call in the docs and examples, so it starts from the upsert branch once that is in review, and nothing else is built beside it.

**Type trial.** Convert `where`, `orderBy`, `limit`, `include` and one write, with a custom class and a contract with variants, and compare type instantiations with `main` on `examples/mongo-demo`. The limit is the one `test/type-perf` sets for SQL: 15% more, and no growth from 10 to 500 models. If it is exceeded, slice 5 is redesigned before it starts. Slice 5 adds the MongoDB cases to `test/type-perf`.

**Tickets.** Will follows the work in Linear, so each slice has a ticket in the right state: Backlog until it starts, In Progress once it has code or a design, Done when it has merged. The coordinator of this project keeps them.

**Every slice** runs the test files it touches, plus typecheck and lint for its packages. The integration suite runs in the merge queue and not on pull requests, so the slice also runs `gh workflow run integration.yml --ref <branch>` on its final commit. Existing tests whose expectations change are listed in the pull request. A fresh agent tries the changed skill text and upgrade instructions. The review bot CodeRabbit skips drafts, and on slice 1 it found two defects that every other review had missed. So each slice asks for it on the draft with the comment `@coderabbitai review`, and settles its threads before the pull request counts as finished. All pull requests share a small allowance, so it is asked once, as the last step, after `drive-review`, manual QA and the last code change. It reviews again by itself when the pull request is marked ready, so the coordinator hears "ready" only after that review is dealt with, or after the bot refused because of its limit. Every description opens as the `write-pr-description` skill says, and passes its `cold-read.sh`. A ticket is In Review only while its pull request waits for Will, and the MongoDB GA coordinator sets that.

**Upsert** starts with tests that compare each operation with `updateFirst` on the same stored document. If the change to `compileFieldOperations` from the project that fixes wrong data lands first, merge `main` and run them again. They run once on MongoDB 8.0 as well, the oldest server we support. #31621 merges after #31623, which has merged, and after #31619. It is stacked on the branch of #31619, and has no auto-merge while that is its base. It contains both: it removes the refusal `ambiguous-insert` of the first, keeps its check on a filter that fixes the id to null, and uses the check of the second for two operations on one field.

**Names** starts with failing tests for two models in one collection. It also changes the counts, because it gives the client `db.execute(plan)`, which should not change its meaning a release later. The compiler has to find a collection's root model from the contract's types, so the slice measures type instantiations on `examples/mongo-demo` before and after. Fixtures are regenerated, never edited by hand.

It lands before slice 4, so until then the skill and the error for a prepared handle given `db` say `await db.runtime()`, and `db.query` connects as the ORM does today. Its manual QA takes a project emitted by 8.0.1-ea.0 through the upgrade: run on the old `contract.json`, emit, `migration plan` finds nothing to do, `db verify` passes.

It also finishes two tickets whose defect is gone, as a type probe on 2026-12-24 showed. TML-2400: `from()` already refuses an unknown name on emitted and TypeScript contracts, so the README and the test comment that deny it are corrected, and the test contract that hid it is typed like an emitted one. TML-2633: `test/integration/test/mongo-runtime/query-builder.test.ts` and `test/integration/test/mongo/fixtures/contract.ts` move to the package's own `defineContract`.

Names (#31633) is stacked on #31621. It gets auto-merge only when its base is `main` and #31628 is on `main`, because its upgrade instructions refer to a section of #31628. When Names (#31633) merges, tell the transactions session: its client slice, #31643, waits for #31621 and #31633. If its #31627 merges before #31633, the two conflict in ADR 318, `mongo-runtime.ts` and `api-breaks.json`; commit 795cccdf05 on `wmadden-electric/mongo-transactions-client` holds a reviewed resolution.

Names (#31633) also clashes with #31647, and CI does not show it. #31647 adds two projects in `test/integration/scripts/stored-samples/` that use the old names: `mongo-prisma6/application.ts` has `db.orm.notes`, and `mongo-typescript` has `db.orm.posts` and `db.orm.pages` in `application.ts` and gives `roots` in `initial.ts` and `changed.ts`. Whichever of the two merges second changes both projects and runs `save-stored-samples.ts` for them, because otherwise it fails only when the next release saves its samples. They also conflict in `stored-by-release.test.ts` and in the upgrade instructions `mongo-one-operation-per-field`.

**Collection type** also settles `createMongoCollection(ctx, 'Bug')`, which extensions can call: for a variant it gives a collection without the variant's filter, so a bulk write through it reaches the whole base. It has to be refused or narrowed before GA. (Read in the code by the review of slice 2, not run.)

**Collection type** builds a subclass directly to prove at run time that it survives the chain, because registration comes a slice later.

**Value types** also closes TML-3573, with type tests for a contract that is not emitted.

**Writes inside the filter** came out of the review of slice 1. `where({ tenantId: 7 }).create({ tenantId: 9 })` stores a document of tenant 9: MongoDB's `create` methods ignore the filter, and `upsert` lets `create` contradict it. ADR 259 says that such a call writes only rows inside the filter, and the SQL client checks that in a transaction. MongoDB cannot count on having transactions, so the design has to say which filters can be checked without one, and what happens with the others. A field that holds a list needs care: `where({ tags: 'x' })` finds a document whose `tags` are `['x', 'y']`. Refusing more calls after GA would break code, so this lands before it.

**Releases.** `main` can be released after any slice, so each is complete: code, docs, skill and upgrade instructions. Holding a release for MongoDB would hold back PostgreSQL fixes. No line of a user's code should change twice for the same reason, which gives two rules:

- The names come before the collection type, and every documented `(await db.runtime()).query(plan)` becomes `db.query(plan)` with them, before slice 4 changes `db.runtime()`.
- `/orm` becomes `/orm-client` in the slice that renames what it exports.

The names slice changes the names in `roots` in `contract.json`, though no hash and no format. So it merges when it has passed, without waiting for the contract-fields project. Whichever of the two merges second regenerates the fixtures.

Close-out: manual QA of the examples on a real server, the upgrade instructions put in order with the changes that still compile first, this folder deleted, TML-3427 and PRS-153 closed, and a note on TML-2213 that types were matched without a shared base class.
