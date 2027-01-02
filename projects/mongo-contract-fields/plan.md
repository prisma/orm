# Plan: the MongoDB contract records each collection's fields

**Spec:** [spec.md](spec.md). **What runs showed:** [reproductions](spikes/2026-12-24-reproductions.md). **Linear:** [the project](https://linear.app/prisma-company/project/mongodb-ga-the-contract-records-each-collections-fields-6435286e24fd). Criteria are numbered as in the spec.

## How it reaches `main`

- **Group A changes no storage hash and no stored file format.** These slices start from `main` and merge as soon as they are approved.
- **Group B changes hashes.** B1 ships in one release with the slices of the migration-values project that change stored files (#31624, merged). Each slice starts from `main` and merges when it is approved and those it builds on have merged. Later changes of a hash, here and in the implied-indexes project (1.11), are an ordinary emit, plan and migrate. B1 and B3 both have to be in before MongoDB is Generally Available, because hashes can't change after that. The client API's change to `roots` moves no hash; whoever merges second regenerates the fixtures.

The coordinator of the MongoDB GA work and the product manager approved the design as a whole on 2026-12-24. Will approves each pull request, and it stays a draft until the coordinator has judged it. Work that is left for the release goes to the coordinator for the release checklist, with its owner and the check that shows it is done.

## Slices

| # | Slice | Ticket | Builds on | State |
| --- | --- | --- | --- | --- |
| 0 | [Reproductions](spikes/2026-12-24-reproductions.md) and the riskiest assumptions | | | Done |
| A1 | An embedded model belongs to the model that embeds it | TML-4391 | | Merged, #31628 |
| A2 | A collection's documents are derived in one place | TML-2961 | A1 | Part of B1, #31647 |
| A3 | Two validators are compared by shape, not by position | TML-4155 | | Dropped, #31652 closed |
| A4 | Moving from Prisma 6 fills missing lists and announces the first validator | TML-4392 | #31620 | Not started |
| A5 | A field whose data type changes is a retyped field | TML-4396 | | Not started |
| A6 | A validator too large for MongoDB is refused at emit | TML-3597 | | After GA |
| B1 | `storage` lists each collection's documents | TML-2961 | A1 | In review, #31647 |
| B3.1 | A number field accepts every number that Prisma reads from it | TML-4753 | B1, #31620 | In progress |
| B3.2 | Patterns for `Time` and `Duration` | TML-3821 | B3.1 | In progress |
| B3.3 | The order of variants, and `null` for an embedded model | TML-4003 | B3.1 | Not started |
| B3.4 | No validator on a time series | TML-4131 | B3.1 | Not started |
| B3.5 | A changed number of root models, and the advice for a rename | TML-4155 | B3.1 | Not started |
| B4 | A field change on a collection Prisma does not manage is planned and announced | TML-3641 | B1, A4, A5 | Not started |
| B5 | A plan asks about an `@ignore` field before it is lost | TML-4393 | B4 | Not started |
| B6 | The upgrade, proved together with the migration-values project | TML-4394 | all | Not started |

One implementer works at a time, because the machine is shared; only A4 may run beside another slice. Order: A1, B1 (with A2), B3.1, B3.2, B3.3, the other parts of B3, A5, B4, B5, B6. B3.2 and B3.3 come right after B3.1, because both change hashes and have to be in before MongoDB is Generally Available. A4 starts as soon as #31620 has merged, whichever of them is being built. A6 comes after MongoDB is Generally Available. The format comes early because it carries the most risk and other projects wait for it.

### A1. An embedded model belongs to the model that embeds it

- **Outcome:** the builder refuses an embed relation whose target is not owned by the embedding model, one whose target is a base or a variant, and every embed relation on a variant, which the ORM neither reads nor writes. Each message says the way out.
- **Criteria:** 13, with a stored contract for each case that still loads and plans as before.
- **Where:** `contract-ts` (`build-models.ts`, `build-refusals.ts`), `mongo-contract` (`contract-refusals.ts`), "10. MongoDB Family". PSL has no embedded models. Tests with recursive embedded models change to value objects or go.
- **Notes:** the new refusals must stay out of `validateMongoStorage`, which shares `lookupFreeRefusalsOf` and runs whenever an application starts. Needs an upgrade instruction.

### A2. A collection's documents are derived in one place

This is part of B1, its only user, and no slice of its own. The validator isn't derived from the list, because no user would see it and a test compares the two.

### A3. Two validators are compared by shape, not by position (dropped)

On `main`, `db update` without the saved contract refuses when the branches of a shared collection's validator change places and a field that they share differs in type. A3 was to accept this as a rename. But two models that exchange their types look exactly the same, so the refusal is right. Only its advice is wrong, and TML-4155 is about that.

The work stays on two branches:

- `wmadden-electric/mongo-model-matching`;
- `wmadden-electric/mongo-document-check-steps`, which has `documentFitOf`, the function that says why a document doesn't fit a validator. The script of project 1.6 waits for it.

### A4. Moving from Prisma 6 fills missing lists and announces the first validator

- **Outcome:** a plan from a Prisma 6 contract writes `[]` where a list is missing, as an operation the user sees. Any plan that adds the first validator to an existing collection says so, in the output and in `migration.ts`.
- **Criteria:** 7, 16.
- **Where:** `mongo-field-fills.ts`, `mongo-stored-key-fills.ts`, the renderer of `migration.ts`, `docs/reference/error-reference.md`, the skill and its guide text.
- **Notes:** today's fills skip a field the origin has, are reported as temporary values the user must replace, and refuse a type that contains itself. This fill does none of that. Like them, it writes where the value is missing or `null`. Its operations use the rewrite kinds `ops.json` already has, tested through the unchanged reader; a new kind would move the slice to group B. What Prisma 6 reads for a missing field is in the reader project's `prisma6-probe/missing-fields/`. The operation takes the value to write, so that it serves lists and, once the Prisma 6 reader project records them, literal defaults; criterion 16 may land after the rest of this slice. Writing a warning into `migration.ts` is new; it has to work for a migration with no operations too, because B4 needs it.

### A5. A field whose data type changes is a retyped field

- **Outcome:** the planner compares data types, so `DateTime` to `Date` is asked about and can be converted.
- **Criteria:** 14, except on a `tolerated` collection.
- **Where:** `mongo-type-changes.ts`, `mongo-data-transforms.ts`, `mongo-stored-key-planning.ts`, `mongo-documents-not-rewritten.ts`.
- **After B1:** the contract records the data type of every scalar in `storage`, so the planner can compare the two contracts without asking a codec, also one that is no longer registered.
- **Notes:** confirmed by a run. First the mechanism, with `Date` as the type that uses it: a data type declares the condition for values it does not hold. `Uuid` and `Bytes` (project 1.10) declare theirs once the type exists and `ops.json` holds BSON values (project 1.2). A5 and `Uuid` ship in the same release. An operation that only checks has an empty `run`; if the reader of `ops.json` in 8.0.1-ea.0 refuses that, this part moves to group B. If the work is larger than one slice, tell the coordinator.
- **No cast to a type that has a pattern,** such as from `DateTime` to `Time` with `--delete`. It writes text that never fits, so the check of the documents stops the migration afterwards.

### A6. A validator too large for MongoDB is refused at emit

- **Outcome:** `contract emit` names the collection and the cause instead of leaving it to the server.
- **Criteria:** 12.
- **When:** after GA. It only replaces an error of the server with a better one, and moves no hash.
- **Notes:** first measure on a server which command fails, at what size, and with which error. B3.1 makes the validators longer.

### B1. `storage` lists each collection's documents

- **Outcome:** a changed stored name, type, nullability or list setting changes the storage hash of every MongoDB collection. Every source writes `documentShapes`, every scalar in `storage` records its data type beside its codec, and a file without either still loads with its hash.
- **Contains:**
  - the function that derives the list from the models (A2), with its normal form;
  - the key on every collection: type, schema, normal form, the builder that writes it, and the emitter, which leaves it out of `contract.d.ts`;
  - the data type of every scalar in `storage`: fields of documents and of embedded models, and members of value objects. MongoDB gets a schema of its own for value objects, as SQL has, so no file in `packages/1-framework` changes;
  - the checks that the spec lists under "What a reader checks";
  - fields marked `@ignore` in the list, and a planner that leaves their values alone.
- **Not in it:** checks of the list against the models, a key that names a model's unmapped fields, and new refusals of schemas. The `_id` cases that no document can fit are on TML-4709. `kind` stays optional for a reader, and the validator isn't derived from the list.
- **Criteria:** 3 (renames, with the limit it names), 4, 5, 6 (the part about B1), 8 (stored files).
- **Proof:** `hash-rules.fixed-answers.test.ts` gets cases and changes none. New tests fix the pairs of codec and data type of all built-in codecs, what moves the hash of a Prisma 6 schema and what doesn't, what moves the hash of a collection of several root models, and that each entry of the list has the same field names as its branch of the validator, for every contract in the repository that has both.
- **Where:** `mongo-contract`, `contract-ts`, `contract-prisma6`, the emitter, the family's checks in commands, the planner's removals, every MongoDB fixture and example, a new decision record (ADR 360), ADRs 010, 172, 267 and 309, "10. MongoDB Family". Regenerated files go in a commit of their own.

### B3. The validator in its final form

- **Outcome:** each part has a pull request of its own, as in the table.
  - **B3.1:** `Int`, `BigInt` and `Float` accept an `int`, a `long` or a `double` if the type holds the value exactly. It also starts the decision record of the validator's defaults (ADR 367), to which the later parts add theirs, and repairs the validator of a list of `Json` with nullable elements.
  - **B3.2:** a pattern for `Time` and `Duration`.
  - **B3.3:** variants follow the order of their discriminator values, so the order in which they are written doesn't reach the hash, and `null` is accepted for an embedded model.
  - **B3.4:** a time series gets no validator.
  - **B3.5:** what a plan does when a root model is added or removed, and the advice for a rename that looks like an exchange.
- **Not in it:** the validator isn't derived from `documentShapes`, because no user would see it and a test compares the two, and `kind` stays optional for a reader.
- **When:** before MongoDB is Generally Available. The validator is in the storage hash of every managed collection, so no default and no order in it can change after that.
- **Condition:** if two models of one collection exchange the types of a field, `migration plan` and `db update` refuse or ask, with and without the saved contract. Without it, the order of the validator's branches is the only sign of the exchange that the database holds. So in a managed collection with several root models:
  - the validator has one branch for each entry of the list, in the same order, also when two are equal;
  - the order of root branches counts as a difference in the planner (`validatorsEqual`) and in `db verify` (`schema-diff.ts`), as today. Only variants may be compared without their order, because their discriminator values pair them.
- **What it costs:** without the saved contract, `db update` refuses a rename that changes the order of the names if a field that both models have differs in type, because it looks like an exchange. The message has to say so and name the way that works (TML-4155).
- **Tests for the condition:**
  - an exchange, with and without the saved contract;
  - three root models of which two are equal;
  - a rename that changes the order of the names, and one that doesn't;
  - the first `db update` from a validator that 8.0.1 wrote, with and without the saved contract: a changed order of variants and wider number types are no change of type, and an exchange made in the same step is refused;
  - branch *n* describes the same fields as entry *n*.
- **What the condition doesn't reach:**
  - Two types that the validator can't tell apart, such as `DateTime` and `Date`: the list and the hash change, so the planner is asked, but only A5 makes it refuse, and only with the saved contract.
  - An exchange together with a rename that turns the order of the names round: the list and the branches stay the same. `db update` finds it with the saved contract. `migration plan` reports no change, because it stops at equal hashes before it asks the planner. Changing that is work in `packages/1-framework` and not part of this project (TML-4726). It moves no hash, so it can come after GA.
- **Open question:** without the saved contract, `main` doesn't notice an exchange if a root model is added or removed in the same update, because it compares nothing when the numbers of branches differ. B3.5 decides whether to refuse there if a field that the models share differs in type.
- **Criteria:** 3 (order of variants, and the exception for root models), 10 (managed collections), 11, 15, 17.
- **Where:** also the decision record, which gets the validator defaults, and "10. MongoDB Family".
- **Notes:** carries over from #31278 only that a time series has no validator and that an old contract's one is ignored. The rest belongs to project 1.9.

### B4. A field change on a collection Prisma does not manage is planned and announced

- **Outcome:** the case that opens the spec: a new hash, a migration without operations, and a warning that says what the application will read. Fields of value objects and embedded models too.
- **An exchange of types between two models of one collection is warned of, too,** in `migration plan` and in `db update`. The list and the hash change with it, so the planner is asked. It pairs models by name and compares what each of them stores.
- **Criteria:** 1, 2, 10 for collections that Prisma doesn't manage, and 14 on a `tolerated` collection.
- **Where:** `mongo-planner.ts` and the planning files that return early on a policy other than `managed`; `mongo-suppressed-calls.ts`; pairing of `documentShapes` entries; ADRs 224 and 324; the reference text of `db sign`.

### B5. A plan asks about an `@ignore` field before it is lost

- **Outcome:** B1 records the field and never removes it. This slice asks about it when a Prisma 8 schema leaves it out.
- **Criteria:** 6, for a schema of Prisma 8 that leaves the field out.
- **Where:** `contract-prisma6`, `contract-definition.ts`, the planner's removals, ADRs 267 and 324.
- **Notes:** the Prisma 6 reader project (2.1) changes the same file and leaves `@ignore` to this slice. It makes `Unsupported("...")` an ordinary `mongo/bson@1` field, which agrees with the rule here for a type without a codec. Whoever merges second merges `main` in.

### B6. The upgrade, proved together with the migration-values project

- **Outcome:** the upgrade instructions of both projects, in order, run on projects and databases made by 8.0.1-ea.0 and by the newest release published by then.
- **Criteria:** 8, 9 on real files, and a second run of 2 and 7.
- **Notes:** runs on a branch that holds both projects. Both regenerate `examples/mongo-demo` and `examples/retail-store`; whoever merges second regenerates them. It extends the sample projects of stored files with one read from a Prisma 6 schema and one with an extension; the release saves the samples. In the guide, this project writes when to stop writing with Prisma 6, the closed validator, the `[]` writes, and when to emit and sign again; project 2.1 writes the list of refused schema features (TML-4388) and owns the order of the guide's steps, and project 1.6 the script that finds what stops the move. The upgrade text for the release is written with the implied-indexes project (1.11) and lists both projects' operations. No row is needed in `UPGRADES_THAT_CHANGE_HASHES`: it is for upgrades that rewrite recorded hashes, and this one keeps them.

## While group B waits

1. Merge `main` into the bottom of the stack weekly and after each merged MongoDB pull request, then regenerate the fixtures. Never resolve a generated file by hand.
2. Run `gh workflow run integration.yml --ref <top branch>` after each such merge, because those tests otherwise run only in the merge queue.
3. A merge that needed a hand-resolved conflict in code goes back to its reviewer.
4. When the coordinator says so, combine the stack into one branch, have the combined difference reviewed, and merge it once. No release is cut between it and the migration-values slices.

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
- 2026-12-31: B1 was cut down to its purpose, after a reader held it against that purpose. It lost the checks against the models, `unmappedFields`, the new refusals, the `kind` checks and the derivation of the validator, and it took in A2. An architect judged the stored form alone, and every scalar in `storage` now records its data type, because that can't be added after GA.
- 2026-12-31: A3 was dropped. Without the saved contract, two models of one collection that exchange their types can't be told from a rename, so the refusal on `main` is right.
- 2026-12-31: `documentShapes` has one entry for each root model, in the order of the models' names, equal ones included. It was a sorted set. Two reviewers found that a set hides the change of one model if another model already stores the same. The branches of the validator have the same order, so B3 can derive them from the list.
- 2027-01-02: `Int`, `BigInt` and `Float` accept every number that the type holds exactly, stored as an `int`, a `long` or a `double`. Before, only an `int` was to be accepted beside the written type. But the JavaScript driver stores 3000000000 as a `double`, and programs in Java and Go store every 64-bit integer as a `long`. This can't be added after GA.
- 2027-01-02: B3 was split into five parts with a pull request each. The validator isn't derived from `documentShapes`, because no user would see it and a test compares the two, and `kind` stays optional. A6 moved behind GA, because it moves no hash.
- 2027-01-02: B2 was dropped. Prisma's own collections keep the contract and the validators that 8.0.1 released. ADR 339 asks that released hashes stay, a second migration would give users nothing, and `db verify` would fail on every database until it has run. Nothing emits that contract in a build or on a user's machine. When these collections next change for a reason of their own, that migration takes the new form along.
- 2027-01-02: `Time` and `Duration` (B3.2), then the order of variants (B3.3), come right after B3.1, because they change hashes and have to be in before MongoDB is Generally Available. A4 no longer waits for a part of B3.
