# Plan: MongoDB migration files hold every BSON value

Spec: [spec.md](spec.md). Each slice is one pull request, and each starts with a test that shows the defect against a real server.

Merge policy: the MongoDB GA coordinator checks each pull request after its reviews and manual QA, and brings it to Will for approval.

| # | Slice | Ticket | Depends on | State |
| --- | --- | --- | --- | --- |
| 1 | BSON values in `ops.json` | TML-4140 | – | Not started |
| 2 | Transforms from the typed builder | TML-2506 | 1 | Not started |
| 3 | Indexes on a collection with a default collation | TML-3612 | – | Not started |
| 4 | The whole validator | TML-4138 | – | Not started |

## 1. BSON values in `ops.json`

**Outcome:** a migration that names any BSON value applies with that value, and an earlier release refuses it.

- Start with the riskiest assumption: make the factories return their documents in stored form, and find every reader of an operation that runs before the deserializer.
- Covers criteria 1, 2, 3, 8, 9, 10 and 11, ADR 188, 192 and 331, the previews, the skill, the upgrade instructions and the stored samples' `mongo` project. Criterion 9 runs the published packages in a scratch project.
- Files: `1-target/src/core/migrations/{mongo-ops-serializer,migration-factories,filter-evaluator,op-factory-call}.ts`, `1-target/src/core/bson-codec-helpers.ts`, `9-family/src/core/operation-preview.ts`.

## 2. Transforms from the typed builder

**Outcome:** every query the builder makes can be the check or the run of a transform.

- Move the lowering that needs no codec from `2-adapter/src/lowering.ts` to `mongo-lowering`, then lower in `dataTransform`.
- Covers criterion 4. Change `examples/retail-store` from its raw workaround only if its applied migration keeps its hash; otherwise leave it.
- Stacked on slice 1, because both change what `dataTransform` returns.

## 3. Indexes on a collection with a default collation

**Outcome:** such a collection migrates and verifies, also from a migration 8.0.1 wrote.

- Covers criteria 5 and 6. The runner's part is in how it evaluates a check whose source is `listIndexes`; the verifier's and the planner's part is one shared step in `canonicalize-introspection.ts`.

## 4. The whole validator

**Outcome:** no condition in a validator goes unseen.

- Covers criterion 7. Files: `introspect-schema.ts`, `mongo-schema-ir/src/schema-validator.ts`, `schema-diff.ts`, `schema-to-view.ts`, `validatorBodyFilter` in `migration-factories.ts`, and the planner's readers of `validator.jsonSchema`.

Slices 3 and 4 are independent of 1 and 2. At most one implementer runs at a time on this machine, so the order is 1, 2, 3, 4, and a slice waiting for approval does not hold up the next.

## Close-out

Manual QA of the whole as a user, the lasting parts of the spec in the decision records and the MongoDB Family doc, and this folder deleted by the last pull request.
