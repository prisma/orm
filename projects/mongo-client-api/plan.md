# Plan

Spec: [spec.md](./spec.md). Coordinator: ragnar-94.

Merge policy: the MongoDB GA coordinator judges each pull request and takes it to Will; it stays a draft until then.

| Order | Slice | Outcome | Spec | Documents it updates | State |
| --- | --- | --- | --- | --- | --- |
| 1 | Upsert | `upsert` inserts what `create` says | 1 | MongoDB Family, skill, upgrade instructions | In progress |
| 2 | Type trial | We know what the class types of ADR 265 cost on MongoDB. Thrown away | 5 | This plan | Not started |
| 3 | Client | `runtime()` is direct and cannot be closed by its caller; one URL option; the client type's new name | 2, 3, 4 | MongoDB Family, Runtime & Middleware Framework, ADR 219, ADR 318, user promise, README | Not started |
| 4 | Collection type | The class, its type state and row, writes that need a filter, and `/orm` becomes `/orm-client` | 5 | ADR 175, ADR 265, MongoDB Family, glossary | Not started |
| 5 | Custom classes | The `collections` option | 5 | README, skill | Not started |
| 6 | Value types | Embedded documents and unions are typed in `where`; updates and variant creates take input types | 6, 7 | Skill, user promise | Not started |
| 7 | Names | What the answer says, and TML-4377 | 8 | ADR 174 or 238, every example | Waiting for the answer |

One slice is built at a time, because the machine is shared. The next starts while the previous one is in review. Slices 4 to 6 follow each other because they change the same signatures. Slice 7 edits every call in the docs and examples, so it waits for the slice in flight to finish.

**Type trial.** Convert `where`, `orderBy`, `limit`, `include` and one write, with a custom class and a contract with variants, and compare type instantiations with `main` on `examples/mongo-demo`. The limit is the one `test/type-perf` sets for SQL: 15% more, and no growth from 10 to 500 models. If it is exceeded, slice 4 is redesigned before it starts. Slice 4 adds the MongoDB cases to `test/type-perf`.

**Every slice** runs the test files it touches, plus typecheck and lint for its packages. The integration suite runs in the merge queue and not on pull requests, so the slice also runs `gh workflow run integration.yml --ref <branch>` on its final commit. Existing tests whose expectations change are listed in the pull request. A fresh agent tries the changed skill text and upgrade instructions.

**Upsert** starts with tests that compare each operation with `updateFirst` on the same stored document. If the change to `compileFieldOperations` from the project that fixes wrong data lands first, merge `main` and run them again. They run once on MongoDB 8.0 as well, the oldest server we support.

**Collection type** builds a subclass directly to prove at run time that it survives the chain, because registration comes a slice later.

**Releases.** `main` can be released after any slice, so each is complete: code, docs, skill and upgrade instructions. Holding a release for MongoDB would hold back PostgreSQL fixes. No line of a user's code should change twice for the same reason, which gives two rules:

- When the names are settled, the names slice goes next, before the collection type if possible. If that slice is ready first, the MongoDB GA coordinator decides whether it waits.
- `/orm` becomes `/orm-client` in the slice that renames what it exports.

If the names slice changes `roots` in `contract.json`, the coordinator hears before it merges, so that it lands beside the contract-fields project's format change.

Close-out: manual QA of the examples on a real server, the upgrade instructions put in order with the changes that still compile first, this folder deleted, TML-3427 and PRS-153 closed, and a note on TML-2213 that types were matched without a shared base class.
