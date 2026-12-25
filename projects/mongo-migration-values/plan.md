# Plan: MongoDB migration files hold every BSON value

Spec: [spec.md](spec.md). Each slice is one pull request, and each starts with a test that shows the defect against a real server.

Merge policy: the MongoDB GA coordinator checks each pull request after its reviews and manual QA, and brings it to Will for approval.

| # | Slice | Ticket | Depends on | State |
| --- | --- | --- | --- | --- |
| 1 | BSON values in `ops.json` | TML-4140 | – | Ready, prisma/orm#31624 |
| 2 | Each migration is recorded when it has finished | TML-4477 | TML-4483 (merge order) | Ready, prisma/orm#31646 |
| 3 | Transforms from the typed builder | TML-2506 | 1 | Ready, prisma/orm#31657 |
| 4 | The whole validator | TML-4138, TML-4478 | 1 (comparison) | Ready, prisma/orm#31660 |
| 5 | A run stops before it drops a collection that an earlier run renamed into place | TML-4581 | 2, same release | In review, prisma/orm#31686 |
| 6 | `db update` leaves an extension's collections alone | TML-4511 | – | In review, prisma/orm#31683 |
| 7 | `db init` and `db update` on collections no contract declares | TML-4582, TML-4587 | 6 | In progress |
| 8 | Names that begin with `prisma_` are Prisma's | TML-4592 | – | Next |
| 9 | Finished operations are recorded | TML-4578, TML-4579, TML-4580, TML-4591 | 5 | In progress |

## 1. BSON values in `ops.json`

**Outcome:** a migration that names any BSON value applies with that value, and an earlier release refuses it.

- Start with the riskiest assumption: make the factories return their documents in stored form, and find every reader of an operation that runs before the deserializer.
- Covers criteria 1 to 5, 10, 11, 12 and 13, ADR 188, 192 and 331, the previews, the skill, the upgrade instructions and the stored samples' `mongo` project. Criterion 11 runs the published packages in a scratch project.
- Files: `1-target/src/core/migrations/{mongo-ops-serializer,migration-factories,filter-evaluator,op-factory-call}.ts`, `1-target/src/core/bson-codec-helpers.ts`, `mongo-runner.ts`, `control-target.ts` and `render-ops.ts` there; `9-family/src/core/{operation-preview,field-rewrite,mongo-migration}.ts`; `query-ast/src/migration-operation-types.ts`; `deepEqual` in `mongo-schema-ir/src/index-equivalence.ts`; `mongo-contract/src/canonicalize.ts`, which also treats all dates as equal and must keep its output for plain JSON; the exports of `9-facade/src/exports/bson.ts`; a new module with its own entry point in `1-foundation/mongo-value`, with `bson` as a dependency there and in the published family package.
- By far the largest slice. Order inside it: module, factories, reader, check of hand-made operations, printing.
- New tests `await` the result of `dataTransform` already, which also works on a plain value.
- The writer stops storing `resultShape` here and not in slice 3, because the document reads project adds information to that shape, which would otherwise change the hash of an unchanged `migration.ts`. The reader keeps accepting it in existing files. No release may contain that project's additions without this change.

## 2. Each migration is recorded when it has finished

**Outcome:** a `db migrate` that stopped goes on at the migration that stopped.

- Covers criteria 7 and 8. Starts with a test that shows the defect on a real server.
- Shape: one method that applies one migration, called for each. That resets what `apply` keeps for the whole run today: `existingSignature`, the count of executed operations in `isNoOp`, and the advice about running again (`rerunText`, `ranBefore`, `outCopyRerunText`). The operation index in a failure and `laterValidator` still need the whole plan. All operations are read before the first runs, as today.
- Files: `mongo-runner.ts`, `mongo-apply-progress.ts`, `storageHashMovedFailure`, and in the adapter `writeLedgerEntries`. Check whether the first comparison also fits `db update`, whose plan has no origin on purpose.
- Docs: ADR 339 (MongoDB no longer has the limit it describes; its test in `prisma-collections-space.test.ts` asks for this change), ADR 190 (race, ledger key, profile hash), ADR 038 (a failed verification leaves the earlier migrations recorded), ADR 037 (its resume rules read the ledger, which no runner does), ADR 212 and "7. Migration System" (split what they say of MySQL and MongoDB together), "10. MongoDB Family", the skill's section on a partially applied migration, and the upgrade instructions.
- Find the way out for a database that 8.0.1 stopped, with the published 8.0.1 and a real server, before writing it into the upgrade instructions.
- Merges after TML-4483 (implied indexes project): after a killed run, the next one takes an index that MongoDB is still building as done. Recording each migration would sign that sooner. A test stops a run during an index build.
- TML-4481 changes the advice about a copy that lost its connection (`outCopyRerunText` and its neighbours), in a pull request of the driver versions project after prisma/orm#31622. Whichever is second reads the other's text first, so that the two agree.
- Two comments in `packages/1-framework` (`run-migration.ts`, `migrate.ts`) say that the signature is a space's last step. Tell the coordinator, for the next framework change.
- Independent of slice 1, except that both edit `mongo-runner.ts`.

## 3. Transforms from the typed builder

**Outcome:** every query the builder makes can be the check or the run of a transform.

- Move the lowering that needs no codec from `2-adapter/src/lowering.ts` to `mongo-lowering`, then lower in `dataTransform`, which returns a promise from here on. The tests that call it follow, and `examples/retail-store/test/manual-migration.test.ts`, which reads `operations` itself.
- Covers criterion 6 and the `upsert` part of 11, with ADR 188 and 192, the skill, the upgrade instructions and the stored samples for `upsert`.
- `examples/retail-store` has a typed check, and `pnpm fixtures:emit` runs its chain again, so its files change here. Write its transform with the typed builder, as it was before TML-2506.
- Also `raw-commands.ts`, `mongo-lowering/src/adapter-types.ts` and `mongo-adapter.ts`, which passes a fixed `false` for `upsert`.
- Until project 1.3 makes the builder encode values by field, a typed transform given an id as text matches no document, and its check then reports success. The skill's migration page shows `new ObjectId(id)` and says why.
- The object form `.match({ state: 'open' })` is the ORM client's `where()` syntax. The query builder's `match()` never took it, by its types or its docs, but Node runs `migration.ts` without a type check, so it was written to `ops.json` and refused only by `db migrate`. `match()` now refuses it at once and shows the callback form. Supporting it would need its own rules for `null`, list fields, operators and codecs.
- Stacked on slice 1, because both change what `dataTransform` returns.

## 4. The whole validator

**Outcome:** no condition in a validator goes unseen.

- Covers criterion 9, with ADR 188, the MongoDB Family doc and the upgrade instructions. Files: `introspect-schema.ts`, `mongo-schema-ir/src/schema-validator.ts`, `schema-diff.ts`, `schema-to-view.ts`, `validatorBodyFilter` in `migration-factories.ts`, and the planner's readers of `validator.jsonSchema`. `mongo-field-fills.ts:117` takes any validator as proof of which fields were stored, which a validator without a `$jsonSchema` is not.
- `db update` prints the whole condition it removes, with the mongosh printer from slice 1. Check first where its output can carry that without a change to the framework.
- Two `mongo-demo` migrations and one of `retail-store` call `collMod`, and `pnpm fixtures:emit` runs them again, so their hashes change here on purpose.
- Uses the comparison slice 1 corrects, so it starts from slice 1's branch while that is unmerged.

Slice 4 needs nothing else from the others. At most one implementer runs at a time on this machine, so the order is 1, 2, 3, 4, and a slice waiting for approval does not hold up the next.

## 8. Names that begin with `prisma_` are Prisma's

**Outcome:** a later 8.x can add a collection for its own records without an earlier release planning to drop it.

- First run it: `db update` of the released version on a database with an unknown `prisma_…` collection.
- No command plans to drop such a collection, and a contract that declares one is refused, with the way on in the message. ADR 338 announces the refusal; ADR 339 says that `8.0.1` would still plan to drop a new one.
- Whether SQLite and MySQL have the same fault is found by reading. If so, a ticket, and no change here.

## 9. Finished operations are recorded

**Outcome:** a migration that stopped goes on where it stopped, without repeating what the database can't show.

- Two pull requests for the review, which land as one. The first adds the field, its writes and the two comparisons; the second adds the rule, the refusal of `db sign`, the messages, and the trial with an agent that has only the messages. No release may have the first alone: a run that repeats a migration would write a record that looks as if it had run once, and a later release would trust it.
- ADR 190 holds the reasons for the narrow rule and for the copy, so that nobody simplifies them away. ADR 037 (journal and resume rules) and ADR 038 change with the rule.
- Tests on a real server, through the commands: the four tickets; a fill with a document written after the stop; a copy with late writes to its source and an index on it that fails; an old index built again by hand after the new one couldn't be built; a finished index dropped by hand after a later operation failed; a `db update` that fails after a stop; a stop in the schema check after a transform without a check; a stopped migration planned again; `8.0.1` on a database that has the field.
- The refusals about indexes move out of `mongo-runner.ts` into a file of their own, after prisma/orm#31648 has merged.
- The advice to rename a collection back stays for databases without a record, such as those that `8.0.1` stopped.

## Close-out

Manual QA of the whole as a user, the lasting parts of the spec in the decision records and the MongoDB Family doc, and this folder deleted by the last pull request.
