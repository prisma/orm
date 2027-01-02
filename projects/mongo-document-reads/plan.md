# Plan: MongoDB reads tell the truth

Spec: [spec.md](spec.md). Coordinator of this project: luthien-77. Pull requests stay drafts until the MongoDB GA coordinator says otherwise; Will approves; the owner turns on auto-merge.

| # | Slice | Outcome | Depends on | State |
| --- | --- | --- | --- | --- |
| 1 | Fields | A field reads as a value of its type or the read fails. A list Prisma 6 left out reads as `[]`. The decision record is in | Nothing any more: prisma/orm#31624 has merged | prisma/orm#31620, finished, waits for approval |
| 2a | Related documents that are gone | `include` of a required relation fails when the related document is gone, and `author User?` over a required key is accepted on MongoDB | 1 | Started on 2027-01-02, TML-4512 |
| 2b | Embedded models | Embedded models are decoded and may be absent; a value object that contains itself decodes at every depth | 1 | Not started, TML-4454 and TML-3245 |
| 3 | Literal defaults | A literal default Prisma 6 left out is filled on read | 1 | Not started |
| 4 | Vector length | A vector of another length than its type says is refused on read and write | 1 | Not started |
| 5 | Cutover checks | One script finds the documents that a read refuses, and those that would stop the move to a Prisma 8 schema: fields the schema does not declare, and values the new validator refuses | 1; the function that says why a document does not fit a validator, left out of prisma/orm#31626 for a later pull request | First part built, waits for the end of the pause |

## 1. Fields

- **Rebuilt smaller:** on 2026-12-31 the pull request was held against its purpose, and much of it did not follow from it: 7,400 added lines, of which the script, its tests, the instructions for writing lists and this project's files alone made about 2,700. What does not follow was taken out, and the rest is rebuilt on `main`. The first version is on the branch `wmadden-electric/mongo-reads-fields-before-rebuild`.
- **Where it differs from the spec:** the error has no `reason` and no `allowed`. For an included document it names that document's own `collection`, `documentId` and `path`. `_id` is not fetched when `select` leaves it out. The script and the commands that write lists go to slice 5.
- **Criteria:** 1 to 4, 9 to 14 as far as they concern fields (without the length of `Vector(n)` and without the script), and TML-3384, TML-4453 and TML-3243 (the decision record settles it).
- **Files:** codecs in `packages/3-targets/mongo/1-target/src/core/`, `7-runtime/src/codecs/decoding.ts`, `query-ast/src/result-shape.ts`, `query-builder/src/result-shape.ts` (all under `packages/2-mongo-family/` where not stated), the condition in `mongo-contract`.
- **Transactions:** the project on transactions (prisma/orm#31627) adds its own value of `details.write`, for a write inside a transaction that can still be rolled back, if this pull request merges first. If it merges second, it has to bring that value.
- **`Time`** goes on reading a stored `09:30`. Whether it should refuse it has to be decided before GA: TML-4703.
- **Risk:** the ORM wrong-data project changes the `Binary` codec's `fromWire` at the same time. Leave binary subtypes to it.

## 2. Relations

Two pull requests since 2027-01-02, because nobody needs both changes to get one of them. 2a has criterion 7 and TML-4512, and its spec stands in a comment on its pull request. The upgrade guide, which the Prisma 6 reader project writes, has to say what the `?` does to the Prisma 6 application that still runs: only the type of its client changes, and deleting an author with posts still fails with P2014. 2b has the rest of this section.

- **Criteria:** 5, 6, 7 and the rest of 10, 13 and 14; TML-4512, TML-4454 and TML-3245.
- **Files:** `orm/src/compile.ts`, `orm/src/types.ts`, `query-builder/src/result-shape.ts`, the three contract sources, `validate-storage.ts`.
- **Risk:** the ORM wrong-data project rewrites the include stages in `compile.ts`, and the contract-fields project the rules for embedded models. Merge `main` before starting and keep to the shape, not the stages.
- **A variant's own embedded model:** lift the refusal that prisma/orm#31628 adds, once reading and creating through `variant(...)` both work. Start with `modelStoredNamesOf` in `orm/src/model-stored-names.ts`, which takes embedded models from the base only, then check the create type and the collection's validator.
- **The error for an embedded model or an included document** keeps the form that slice 1 gives it: it names the document that holds the wrong value.
- **Not here: a relation whose two fields can never match,** such as `authorId String` for an `_id` of type `ObjectId`. The Prisma 6 reader project refuses it in PSL and TypeScript (TML-4458, its slice `id-lists`). The script of slice 5 reports it for contracts that exist already.
- **Before GA:** a value object that contains itself needs a new kind of node in `MongoFieldShape`, which refers back to an enclosing one. The set is recorded as closed, because a runtime that met an unknown kind would return an unchecked value, so adding a kind after GA would need a major version.
- **Framework:** two edits, for the reasons the spec gives from ADR 250. The operator was told before they are built, as the framework rule asks. `relationLine` in `packages/1-framework/3-tooling/emitter/src/model-types-emission.ts` writes `| null` for a single embedded model, and `pnpm fixtures:check` shows that no SQL output changes. The comment on `resolveToOneRelationNullable` in `packages/1-framework/2-authoring/contract/src/relation-nullability.ts` is corrected: the function derives nullability from the fields, and a family without foreign keys may accept a relation declared optional.

## 3. Literal defaults

- **Criteria:** 8; TML-4513.
- **Note:** the reader project's slice that accepts literals must not merge before this one.
- **Shape, fixed on 2026-12-24:** "What the contract stores" in `projects/mongo-prisma6-reader/specs/literal-defaults.spec.md` on `wmadden-electric/mongo-prisma6-reader`: `onCreate: { kind: 'generator', id: 'literal', params: { value } }`, with `value` in the contract form of the field's data type.
- This slice adds the id `literal` and the functions that read it, in `@internal/mongo-contract`; the Prisma 6 reader and contract-fields projects call them. The lane puts the stored form into the result shape, and the runtime decodes it, a fresh value for each read, because a caller may change a returned `Date`.
- It fills under the same condition as a list. A read needs only the entry of a required field that is not a list: Prisma 6 reads a missing list as `[]` and an optional field as `null`, whatever the default.

## 4. Vector length

- **Criteria:** 1, for `Vector(n)`: a list of another length is refused on read and on write.
- **Ticket:** TML-3793.
- **Note:** needs a way for the runtime to get a codec with its type parameters. ADR 331 says that a MongoDB client does not use them, so the slice starts with a short spec and an architect's review. It changes which writes are accepted, so it comes before GA.

## 5. Cutover checks

- **Criteria:** 15; TML-4514.
- **Supplied by contract-fields:** `deriveContractValidators(contract, lookups)`, published from `@prisma/orm-family-mongo/contract` (its slice A2, prisma/orm#31626), gives the validator each collection will get, also for a contract from a Prisma 6 schema. Its branches can be in another order than in a validator a stored contract holds, so compare the two without regard to order. The fields themselves are under `documentShapes` in each collection of `contract.json`. Another function takes a document and a validator and says what does not fit (its slice A3). The documents themselves are found with `{ $nor: [{ $jsonSchema }] }`, as the migration does.
- **The output says** that the validators are derived from the Prisma 6 schema, so they are right only while the Prisma 8 schema says the same. A run with the Prisma 8 contract before `db migrate` is exact.
- **Not a document, but stops the move:** a database not signed with the current contract. An `@ignore` field is reported as undeclared until contract-fields records those fields (its slice B5).
- **Note:** the contract-fields project (kurtz-37) supplies the checks and drops its own queries for the guide, so that a team has one script for the whole move. It is a slice of its own so that slice 1, which other projects wait for, does not grow. The upgrade guide needs both.
- **What to build on (from kurtz-37):** compare a document with a validator through `documentFitOf(document, parseValidator(jsonSchema))` from https://github.com/prisma/orm/pull/31652. The document has to keep its BSON types, so the script reads it with `promoteValues: false`. A helper that converts such a document is no longer in that pull request; it can be taken from commit `1182445a3b`, `packages/2-mongo-family/1-foundation/mongo-contract/src/stored-document.ts`.

## Merge order and what others change later

- **Transactions (prisma/orm#31627):** if they are on `main` first, slice 1 also ships `write: 'in-transaction'`. If slice 1 merges first, the transactions project adds the value.
- **The migration that writes missing lists:** slice A4 of the contract-fields project, not started on 2026-12-24. A release can be cut before it lands, so slice 5 has the commands that write the lists by hand, inside composite values too. A4 changes that text and ADR 356 when it lands. By its spec, it fills nothing below the point where a composite type contains itself.

## Tickets

Every slice has a ticket in the Linear project: Backlog until it is started, In Progress once it has code or a design of its own, also while its pull request is a draft in review, Done when it has merged. In Review means that the pull request waits for the operator's approval, and only the MongoDB GA coordinator sets it. When a pull request goes back to draft, set its tickets back to In Progress at once and tell that coordinator.

## Validation for every slice

The test files it touches, typecheck and lint of the packages it changes. CI runs the rest, with `integration.yml` started on the branch when the code is final.

The coordinator of this project writes each description with the `write-pr-description` skill, reread each time. It opens with what changes, who notices, why, and what approving means accepting, and leaves out long records of tests. Before the pull request is called finished, run the skill's `scripts/cold-read.sh <number> prisma/orm`, and rewrite the opening until the reader gets those points right.

The last step, while the pull request is still a draft: after both passes of `drive-review`, manual QA and the last code change, comment `@coderabbitai review` on it once, because the bot skips drafts by itself. Fix or answer what it finds and resolve its threads. Ask again only if its findings changed the code, because all pull requests share a small allowance. If it answers "Review limit reached", ask again at the time it names. If it still refuses, tell the coordinator that the pull request is finished and that the bot has not looked at it.

The bot reviews again by itself when a pull request is marked ready, also if it has seen the draft. So once the coordinator has had it marked ready, wait for that review and deal with what it finds, and only then say that it is ready for the operator. If the bot refuses because of its limit, say that instead of waiting.

The machine ran out of memory on 2026-12-24 with about 100 agents open, so all MongoDB projects share about ten working agents. This project runs one worker at a time, reviewers and QA included, and starts no new slice while a finished pull request of its own waits for approval or for another project's merge. A command that ends with exit code 143 or 137 was too large: make it smaller before running it again. Workers delete their own trial apps and test data when they finish.

New pull requests are allowed again since 2027-01-02. The open ones come first.
