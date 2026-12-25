# Plan: the MongoDB contract records each collection's fields

**Spec:** [spec.md](spec.md). **What runs showed:** [reproductions](spikes/2026-12-24-reproductions.md). **Linear:** [the project](https://linear.app/prisma-company/project/mongodb-ga-the-contract-records-each-collections-fields-6435286e24fd). Criteria are numbered as in the spec.

## How it reaches `main`

- **Group A changes no storage hash and no stored file format.** These slices start from `main` and merge as soon as they are approved.
- **Group B changes hashes.** Each slice merges when it is approved and the one below it has merged. B1 also waits for #31624 (migration values), with which it ships. Later changes of a hash, here and in the implied-indexes project (1.11), are an ordinary emit, plan and migrate. The client API's change to `roots` moves no hash; whoever merges second regenerates the fixtures.

The coordinator of the MongoDB GA work and the product manager approved the design as a whole on 2026-12-24. Will approves each pull request, and it stays a draft until the coordinator has judged it. Work that is left for the release goes to the coordinator for the release checklist, with its owner and the check that shows it is done.

## Slices

| # | Slice | Ticket | Builds on | State |
| --- | --- | --- | --- | --- |
| 0 | [Reproductions](spikes/2026-12-24-reproductions.md) and the riskiest assumptions | | | Done |
| A1 | An embedded model belongs to the model that embeds it | TML-4391 | | In review, #31628 |
| A2 | A collection's documents are derived in one place | TML-2961 | A1 | In review, #31626 |
| A3 | Two validators are compared by shape, not by position | TML-4155 | A2 | In review, #31652 |
| A4 | Moving from Prisma 6 fills missing lists and announces the first validator | TML-4392 | | Not started |
| A5 | A field whose data type changes is a retyped field | TML-4396 | | Not started |
| A6 | A validator too large for MongoDB is refused at emit | TML-3597 | | Not started |
| B1 | `storage` lists each collection's documents | TML-2961, TML-4003 | A2 | In review, #31647 |
| B2 | Prisma's own collections move to the new format | TML-2961 | B1, B3, B5 | Not started |
| B3 | The validator in its final form | TML-3821 | B1, A3 | Not started |
| B4 | A field change on a collection Prisma does not manage is planned and announced | TML-3641 | B1, A3, A4, A5 | Not started |
| B5 | A plan asks about an `@ignore` field before it is lost | TML-4393 | B4 | Not started |
| B6 | The upgrade, proved together with the migration-values project | TML-4394 | all | Not started |

One implementer works at a time, because the machine is shared. Order: A1, A2, B1, A3, A4, B3, A5, B4, B5, A6, B2, B6. A6 needs nothing and fills any wait. The format comes early because it carries the most risk and other projects wait for it. B2 comes after everything that can change how a contract is written, because its migration runs on every user's database and should be written once.

### A1. An embedded model belongs to the model that embeds it

- **Outcome:** the builder refuses an embed relation whose target is not owned by the embedding model, one whose target is a base or a variant, and every embed relation on a variant, which the ORM neither reads nor writes. Each message says the way out.
- **Criteria:** 13, with a stored contract for each case that still loads and plans as before.
- **Where:** `contract-ts` (`build-models.ts`, `build-refusals.ts`), `mongo-contract` (`contract-refusals.ts`), "10. MongoDB Family". PSL has no embedded models. Tests with recursive embedded models change to value objects or go.
- **Notes:** the new refusals must stay out of `validateMongoStorage`, which shares `lookupFreeRefusalsOf` and runs whenever an application starts. Needs an upgrade instruction.

### A2. A collection's documents are derived in one place

- **Outcome:** a function in `mongo-contract` works out the entries of a collection from its models, and today's validator is derived from them, byte for byte as now. Nothing new is written to a contract.
- **Also:** a function that takes a contract and gives the validator each managed collection gets when it has one, for a contract read from a Prisma 6 schema too. Project 1.6's script calls it.
- **Proof:** no fixture and no hash changes.
- **Notes:** if keeping today's bytes needs more than a few special cases, merge the derivation with its tests and leave the validator to B3. The reader does not learn the `documentShapes` key here: a release in between would accept a new file and ignore its fields.

### A3. Two validators are compared by shape, not by position

- **Outcome:** the spec's rules for comparing two validators without contracts hold in the planner, the runner's advice and `db verify`, and the order of branches never counts as a difference. `validateMongoStorage` names a model only when its shape says which it is.
- **Criteria:** 10, the parts about comparing without contracts. One test per row of the spec's `db verify` table.
- **Where:** `validator-shapes.ts`, `validate-storage.ts`, `mongo-type-changes.ts`, `mongo-collection-plan.ts`, `mongo-runner.ts`, `schema-diff.ts`.
- **Also:** the code that says why a document does not fit a validator (`problemsAgainst` and `shapeOfDocument` in `mongo-runner.ts`) becomes a function in `mongo-contract`, which the runner and project 1.6's script both call, so that they cannot disagree.
- **Notes:** starts with a failing test for the wrong comparison. The old planner did not carry out a wrong cast: it refused the plan over a change of type that did not happen.

### A4. Moving from Prisma 6 fills missing lists and announces the first validator

- **Outcome:** a plan from a Prisma 6 contract writes `[]` where a list is missing, as an operation the user sees. Any plan that adds the first validator to an existing collection says so, in the output and in `migration.ts`.
- **Criteria:** 7, 16.
- **Where:** `mongo-field-fills.ts`, `mongo-stored-key-fills.ts`, the renderer of `migration.ts`, `docs/reference/error-reference.md`, the skill and its guide text.
- **Notes:** today's fills skip a field the origin has, are reported as temporary values the user must replace, and refuse a type that contains itself. This fill does none of that. Like them, it writes where the value is missing or `null`. Its operations use the rewrite kinds `ops.json` already has, tested through the unchanged reader; a new kind would move the slice to group B. What Prisma 6 reads for a missing field is in the reader project's `prisma6-probe/missing-fields/`. The operation takes the value to write, so that it serves lists and, once the Prisma 6 reader project records them, literal defaults; criterion 16 may land after the rest of this slice. Writing a warning into `migration.ts` is new; it has to work for a migration with no operations too, because B4 needs it.
- **Which documents:** a filter of `{ tags: null }` also matches a list that holds a `null`, so it would turn `['a', null]` into `[]`. A run on 7.0 showed it. `{ tags: { $eq: null, $not: { $type: 'array' } } }` matches only a missing field and a stored `null`. Test it with `['a', null]`, at the top level and inside composite types.
- **Which collections:** `missingListMeansEmpty(contract, collection)` in `mongo-contract` (#31620) decides, for reads and for this fill alike.
- **Texts to change when it lands:** #31620 tells users to write missing lists by hand before they move to a Prisma 8 schema. This slice makes that unnecessary: "With a Prisma 6 schema" in `upgrade-instructions/pending/mongo-reads-refuse/app/instructions.md`, or a new instruction if a release has shipped that one by then, and the sentence about lists in ADR 356.

### A5. A field whose data type changes is a retyped field

- **Outcome:** the planner compares data types, so `DateTime` to `Date` is asked about and can be converted.
- **Criteria:** 14, except on a `tolerated` collection.
- **Where:** `mongo-type-changes.ts`, `mongo-data-transforms.ts`, `mongo-stored-key-planning.ts`, `mongo-documents-not-rewritten.ts`.
- **Notes:** confirmed by a run. First the mechanism, with `Date` as the type that uses it: a data type declares the condition for values it does not hold. `Uuid` and `Bytes` (project 1.10) declare theirs once the type exists and `ops.json` holds BSON values (project 1.2). A5 and `Uuid` ship in the same release. An operation that only checks has an empty `run`; if the reader of `ops.json` in 8.0.1-ea.0 refuses that, this part moves to group B. If the work is larger than one slice, tell the coordinator.
- **Also test:** a team that changed `Bytes` to `Uuid` before this slice and converted the values by hand (#31632 will probably merge first). Its last saved contract may still say `Bytes`, so the plan would find the change now and ask for `--convert`, which only checks. The upgrade instruction says what such a team does.

### A6. A validator too large for MongoDB is refused at emit

- **Outcome:** `contract emit` names the collection and the cause instead of leaving it to the server.
- **Criteria:** 12.
- **Notes:** first measure on a server which command fails, at what size, and with which error. Test again on B3, where a validator grows slightly.

### B1. `storage` lists each collection's documents

- **Outcome:** every source writes `documentShapes`; the hash covers it; a reader checks it; a file without it still loads.
- **Criteria:** 3 (renames), 4, 5, 8 (stored files), 12 (the two `_id` cases).
- **Where:** `mongo-contract` (schema, normal form, reader checks, `MongoCollection`), `contract-ts` (`build-contract.ts`), the emitter, every MongoDB fixture and example, "10. MongoDB Family", the new decision record, ADRs 010, 172 and 309.
- **Notes:** the derivation is `collectionDocumentShapesOf`, from A2. The builder also refuses the two `_id` cases the format cannot hold. The validator does not change here. `hash-rules.fixed-answers.test.ts` must not change, except for added cases; `contract-builder.storage-hash-pin.test.ts` must, because it builds a contract. `contract.d.ts` does not print the key; the spec has the measurement. Regenerated files go in a commit of their own.

### B2. Prisma's own collections move to the new format

- **Outcome:** their contract space gets a second migration, with no operations, and every command that changes a database applies it.
- **Where:** `packages/3-targets/mongo/1-target/migrations`, `prisma-collections-hashes.test.ts`, ADR 339.
- **Notes:** it runs on every user's database. The first test takes a database made by 8.0.1-ea.0 through each command. If CI needs the emitted contract to match in B1, this is B1's last commit and gets its own review.

### B3. The validator in its final form

- **Outcome:** branches in the normal form's order, `null` accepted for an embedded model, `int` accepted where the type holds it exactly, a pattern for `Time` and `Duration`, none on a time series. B1 already requires the keys Prisma writes as `kind`.
- **Criteria:** 3 (order of variants and models), 11, 15, 17.
- **Where:** also the decision record, which gets the validator defaults, and "10. MongoDB Family".
- **Notes:** carries over from #31278 only that a time series has no validator and that an old contract's one is ignored. The rest belongs to project 1.9.
- **Also:** `documentFitOf` and `usesKnownKeywords` (A3) learn the patterns, so that the advice for a document that does not fit still names the reason. And once a `Float` accepts `double` and `int`, a plan without contracts finds no cast from `String` to `Float` and refuses; it has to go by the type Prisma writes.
- **A bug that is on `main` already:** for a list with nullable elements whose codec has several BSON types, such as `Json?[]`, `derive-json-schema.ts` writes a list inside a list, `['null', ['array', …]]`. Read in the code, not run; MongoDB probably refuses it. This slice gives `Float` and `BigInt` several types, so every such list would meet it. Start with a test on a server, then use `withNull` as for a nullable field.

### B4. A field change on a collection Prisma does not manage is planned and announced

- **Outcome:** the case that opens the spec: a new hash, a migration without operations, and a warning that says what the application will read. Fields of value objects and embedded models too.
- **Criteria:** 1, 2, 10 where contracts are known, and 14 on a `tolerated` collection.
- **Where:** `mongo-planner.ts` and the planning files that return early on a policy other than `managed`; `mongo-suppressed-calls.ts`; pairing of `documentShapes` entries; ADRs 224 and 324; the reference text of `db sign`.

### B5. A plan asks about an `@ignore` field before it is lost

- **Outcome:** B1 records the field and never removes it. This slice asks about it when a Prisma 8 schema leaves it out.
- **Criteria:** 6, and a case in the fixed-hash test for a field no model maps.
- **Where:** `contract-prisma6`, `contract-definition.ts`, the planner's removals, ADRs 267 and 324.
- **Notes:** the Prisma 6 reader project (2.1) changes the same file and leaves `@ignore` to this slice. It makes `Unsupported("...")` an ordinary `mongo/bson@1` field, which agrees with the rule here for a type without a codec. Whoever merges second merges `main` in.
- **Also:** removing `@ignore` from a field and changing its type at once gives an empty plan without a warning, and the application then reads old values of another type. The plan has to say so.
- **From the QA of B1:** removing `@ignore` from a required field says nothing about documents without the field. When a Prisma 8 schema leaves an ignored field out, the document check offers `checkDocuments: false`, with which the next update of such a document fails; it should name the three answers of the spec, declaring the field first. Whether the plan asks or stops there depends today on whether the saved contract already lists the field as ignored; it has to be the same in both cases.
- **Also:** when one model of a collection drops a field that another ignores, the plan is refused with "move the models to separate collections". For a Prisma 6 schema the easiest answer is to mark the field `@ignore` in both, and the message should say so.
- **Also:** the diagnostic for a field of type `Unsupported` in `contract-prisma6/src/interpreter.ts`, and its entry in `docs/reference/error-reference.md`, advise `@@ignore` on the model. If an earlier contract had the model, the next plan then proposes to drop its collection. The advice has to say so.

### B6. The upgrade, proved together with the migration-values project

- **Outcome:** the upgrade instructions of both projects, in order, run on projects and databases made by 8.0.1-ea.0 and by the newest release published by then.
- **Criteria:** 8, 9 on real files, and a second run of 2 and 7.
- **Notes:** runs on a branch that holds both projects. Both regenerate `examples/mongo-demo` and `examples/retail-store`; whoever merges second regenerates them. It extends the sample projects of stored files with one read from a Prisma 6 schema and one with an extension; the release saves the samples. In the guide, this project writes when to stop writing with Prisma 6, the closed validator, the `[]` writes, and when to emit and sign again; project 2.1 writes the list of refused schema features (TML-4388) and owns the order of the guide's steps, and project 1.6 the script that finds what stops the move. The upgrade text for the release is written with the implied-indexes project (1.11) and lists both projects' operations. No row is needed in `UPGRADES_THAT_CHANGE_HASHES`: it is for upgrades that rewrite recorded hashes, and this one keeps them.

## While group B waits

1. Merge `main` into the bottom of the stack weekly and after each merged MongoDB pull request, then regenerate the fixtures. Never resolve a generated file by hand.
2. Run `gh workflow run integration.yml --ref <top branch>` after each such merge, because those tests otherwise run only in the merge queue.
3. A merge that needed a hand-resolved conflict in code goes back to its reviewer.

## Validation in every slice

The test files the slice touches, `typecheck` with the `test` project, `lint` for each touched package, `lint:deps` when imports change. `fixtures:check` covers the whole repository, so CI runs it unless a slice regenerates fixtures. Whole suites run in CI only. Slices whose behaviour shows only on a server name the integration files they ran.

Each slice adds its own upgrade instruction when a user or an extension author has something to do, gets an in-loop reviewer, both passes of `drive-review`, manual QA against a real MongoDB, and a description read by someone without context.

## Close-out

Move what lasts to `docs/`, close the tickets, delete `projects/mongo-contract-fields/`.

## Revisions

- 2026-12-24: slice 0 ran on the published packages. Every defect was confirmed. 8.0.1-ea.0 refuses the new files, and commands handle a migration with no operations, so the design stands.
- 2026-12-24: slice A5 added. Two data types can share a BSON type and still refuse each other's values; the ORM wrong-data project found it.
- 2026-12-24: after the plan's review, the derivation (A2) and Prisma's own collections (B2) became slices of their own, the slices were numbered again, and group B got its routine for the time it waits.
- 2026-12-24: the client API's change to `roots` left group B, because it changes no hash and no format.
- 2026-12-24: the validator also accepts an `int` for `double` and `long` fields, because the driver writes whole numbers as `int`. A run confirmed that everything downstream copes. The first validator also fills Prisma 6's literal defaults, as a run showed that Prisma 6 does on read.
- 2026-12-24: `Time` and `Duration` get a pattern in the validator (TML-3821).
- 2026-12-24: the design was approved with six changes: `null` is filled too, one script finds what stops the move, `tolerated` as the third answer for an `@ignore` field, a read refuses `09:30`, one upgrade text and one order of operations with the implied-indexes project.
- 2026-12-24: the order of a plan changed once more: a unique index that only gains a filter is replaced before the rewrites, because a run showed that the old one can refuse a fill.
- 2026-12-24: A5 covers a change between `Bytes` and `Uuid`, where the server cannot rewrite the values, and a changed `_id` type.
- 2026-12-24: the key in `contract.json` is `documentShapes`, not `documents`, after the system design review of A2.
- 2026-12-24: B2 moved behind B3 and B5. The CI of B1 did not need it, and B3 can change the validators of Prisma's own collections again.
- 2026-12-24: QA of B1 showed that a field marked `@ignore` in a Prisma 6 schema after the last migration is planned as a removal once `documentShapes` is recorded. So B1 records these fields, and a plan removes nothing the new contract still records. The question at the move to Prisma 8 stays in B5.
- 2026-12-24: a model lists the stored fields it does not map (`unmappedFields`, in its domain storage block). The first rule had to guess which model holds an ignored field, and refused renames in shared collections without any `@ignore`.
- 2026-12-24: B1 merges after #31624, whose section in ADR 331 says why a family below GA may add keys without a new format version, and before the rest of group B. A later change of a hash is an ordinary emit, plan and migrate, so the stack no longer waits to merge as a whole.
