# Plan: the MongoDB contract records each collection's fields

**Spec:** [spec.md](spec.md). **Linear:** [the project](https://linear.app/prisma-company/project/mongodb-ga-the-contract-records-each-collections-fields-6435286e24fd). Criteria are numbered as in the spec.

## How it reaches `main`

Every change that moves a MongoDB storage hash or a stored file ships in one release with those of the other MongoDB GA projects, so that Early Access users move once. This work ships with the migration-values project, and with the client API's change to `roots` if that is ready; it does not wait for projects that have not started. Until the coordinator of that work says so, such pull requests stay approved and unmerged. So the slices come in two groups:

- **Group A changes no hash and no stored file.** These slices start from `main` and merge as soon as they are approved. They also make group B smaller.
- **Group B moves hashes.** B1 starts from `main`; the others are stacked on it. They merge together, when the coordinator says so.

Will approves each pull request. It stays a draft until the coordinator has judged it.

## Slices

| # | Slice | Ticket | Builds on | State |
| --- | --- | --- | --- | --- |
| 0 | [Reproductions](spikes/2026-12-24-reproductions.md) and the riskiest assumption | | | Done |
| A1 | An embedded model belongs to the model that embeds it | TML-4391 | | Not started |
| A2 | Two validators are compared by shape, not by position | TML-4155 | | Not started |
| A3 | Moving from Prisma 6 fills missing lists and announces the first validator | TML-4392 | | Not started |
| A4 | A validator too large for MongoDB is refused at emit | TML-3597 | | Not started |
| A5 | A field whose data type changes is a retyped field | TML-4396 | | Not started |
| B1 | `storage` lists each collection's documents | TML-2961 | A1 | Not started |
| B2 | Contracts that mean the same have one validator | TML-4003 | B1, A2 | Not started |
| B3 | A field change on a collection Prisma does not manage is planned and announced | TML-3641 | B1, A2, A5 | Not started |
| B4 | `@ignore` fields are recorded | TML-4393 | B1, B3 | Not started |
| B5 | The upgrade, proved on 8.0.1-ea.0 | TML-4394 | all | Not started |

One implementer works at a time, because the machine is shared. Order: 0, A1, B1, A2, A3, A5, B2, B3, B4, A4, B5. B1 comes early because it carries the most risk and other projects wait for the format.

### 0. Reproductions and the riskiest assumption

No code changes. First, criterion 9: install the published 8.0.1-ea.0, give it a `contract.json` and a snapshot with `documents`, and record what each command and the client say. Then run on `main` and record in the project's notes: the two cases of the spec's Problem; an `@ignore` field stopping the migration (criterion 6); the self-embedding model; a pairing that plans a wrong cast; `DateTime` to `Date` on a model field and inside an embedded document, with and without `--convert`; `db update` with an `@@ignore` collection. Then the assumption the design rests on: change only something under an `external` policy, which moves the hash and plans nothing, and take that through `migration plan`, `db migrate`, `db verify`, `migration status` and `db update`. If a command fails, its fix becomes part of B1, or the design goes back for review.

### A1. An embedded model belongs to the model that embeds it

- **Outcome:** the builder refuses an embed relation whose target is not owned by the embedding model, whose target is a base or a variant, and a variant that embeds under a name its base uses. Each message says the way out.
- **Criteria:** 13, except the part about files stored by 8.0.1, which B1 proves.
- **Where:** `contract-ts` (`build-models.ts`, `build-refusals.ts`), `mongo-contract` (`contract-refusals.ts`). PSL has no embedded models. Existing tests with recursive embedded models change to value objects or go.
- **Notes:** it refuses contracts 8.0.1-ea.0 accepts, so it needs an upgrade instruction. `validateMongoStorage` stays as it is here.

### A2. Two validators are compared by shape, not by position

- **Outcome:** the spec's rules for comparing two validators without contracts hold in the planner, the runner's advice and `db verify`, and the order of branches never counts as a difference. `validateMongoStorage` names a model only when its shape says which it is.
- **Criteria:** 10, the parts about comparing without contracts.
- **Where:** `validator-shapes.ts`, `validate-storage.ts`, `mongo-type-changes.ts`, `mongo-collection-plan.ts`, `mongo-runner.ts`, `schema-diff.ts`.
- **Notes:** it has to come before B2, which reorders branches.

### A3. Moving from Prisma 6 fills missing lists and announces the first validator

- **Outcome:** a plan from a Prisma 6 contract writes `[]` where a list is missing, as an operation the user sees. Any plan that adds the first validator to an existing collection says so, in the output and in `migration.ts`.
- **Criteria:** 7.
- **Where:** `mongo-field-fills.ts`, `mongo-stored-key-fills.ts`, the renderer of `migration.ts`, `docs/reference/error-reference.md`, the skill.
- **Validation:** documents written by the real Prisma 6 client. The origin's lists come from its models, so this does not need `documents`.

### A4. A validator too large for MongoDB is refused at emit

- **Outcome:** `contract emit` names the collection and the cause instead of leaving it to the server.
- **Criteria:** 12.
- **Notes:** measure the real limit on a server first: which command fails, at what size, and with which error.

### A5. A field whose data type changes is a retyped field

- **Outcome:** the planner compares data types, so `DateTime` to `Date` is asked about and can be converted.
- **Criteria:** 14, except the `tolerated` case, which is B3's.
- **Where:** `mongo-type-changes.ts`, `mongo-data-transforms.ts`, `mongo-stored-key-planning.ts`, `mongo-documents-not-rewritten.ts`.
- **Notes:** slice 0 first runs what was only read: the plan is empty, `--convert` is refused, and an embedded field gets a warning that applying will fail. If the work is larger than one slice, tell the coordinator.

### B1. `storage` lists each collection's documents

- **Outcome:** every source writes `documents`; the hash covers it; `contract.d.ts` prints it; a reader checks it; a file without it still loads.
- **Criteria:** 3 (renames), 4, 5, 8 (stored files), 13 (stored files).
- **Where:** `mongo-contract` (derivation, schema, normal form, reader checks, `MongoCollection`), `contract-ts` (`build-contract.ts`), the emitter, every MongoDB fixture and example, the second migration of Prisma's own collections, the new decision record, and the amendments to ADRs 010, 172, 224 and 309.
- **Notes:** the validator does not change in this slice. The derivation is new code beside `derive-json-schema.ts`, and B2 makes the validator read from it. Hashes in the fixed-hash test must not move. Measure type-checking before and after, on the largest fixture and on the 500-model contract that section 3 of the inventory's `ga-bar.md` describes; over 10% slower means `documents` stays out of `contract.d.ts`. The diff will be mostly generated fixtures, so they go in a commit of their own.

### B2. Contracts that mean the same have one validator

- **Outcome:** the validator is derived from `documents`: branches in the normal form's order, `null` accepted for an embedded model, none on a time series. The keys Prisma writes as `kind` are required beside `documents`.
- **Criteria:** 3 (order of variants and models), 11.
- **Notes:** carries over from #31278 only that a time series has no validator and that an old contract's one is ignored. The rest of #31278 belongs to project 1.9.

### B3. A field change on a collection Prisma does not manage is planned and announced

- **Outcome:** the case that opens the spec: a new hash, a migration without operations, and a warning that says what the application will read.
- **Criteria:** 1, 2, 10 where contracts are known, and 14 on a `tolerated` collection. A changed field of a value object or an embedded model on such a collection warns too.
- **Where:** `mongo-planner.ts` and the planning files that return early on a policy other than `managed`; `mongo-suppressed-calls.ts`; pairing of `documents` entries.

### B4. `@ignore` fields are recorded

- **Outcome:** the Prisma 6 reader passes ignored fields through `ContractDefinition`, and a plan asks about one before it is lost.
- **Criteria:** 6.
- **Where:** `contract-prisma6`, `contract-definition.ts`, the planner's removals, ADR 267.
- **Notes:** the Prisma 6 reader project (2.1) changes the same file and leaves `@ignore` to this slice. It makes `Unsupported("...")` an ordinary `mongo/bson@1` field, which agrees with the rule here for a type without a codec. Whoever merges second merges `main` in.

### B5. The upgrade, proved on 8.0.1-ea.0

- **Outcome:** one set of upgrade instructions, in order, run on projects and databases that the published 8.0.1-ea.0 made. New samples of stored files. The Prisma 6 guide, the skill and the user promise page say what the spec asks for. In the guide, this project writes when to stop writing with Prisma 6, the closed validator, finding documents that will not fit, the `[]` writes, and when to emit and sign again; project 2.1 writes the list of refused schema features (TML-4388).
- **Criteria:** 8, 9, and a second run of 2 and 7.
- **Notes:** written together with the migration-values project, which changes `ops.json` in the same release.

## Validation in every slice

The test files the slice touches, `typecheck` with the `test` project, `lint` for each touched package, `lint:deps` when imports change. `fixtures:check` when a contract's content changes; it covers the whole repository, so CI runs it unless a slice regenerates fixtures. Whole suites run in CI only. Slices whose behaviour shows only on a server name the integration files they ran.

Each slice gets an in-loop reviewer, both passes of `drive-review`, manual QA against a real MongoDB, and a description read by someone without context.

## Close-out

Move what lasts to `docs/`, close the tickets, delete `projects/mongo-contract-fields/`.

## Revisions

- 2026-12-24: the format check against the published release moved to the front of slice 0, because the rest rests on it.
- 2026-12-24: slice 0 ran on the published packages. Every defect was confirmed, and commands handle a migration with no operations, so the design stands.
- 2026-12-24: slice A5 added. Two data types can share a BSON type and still refuse each other's values; the ORM wrong-data project found it.
