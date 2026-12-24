# Plan: MongoDB reads tell the truth

Spec: [spec.md](spec.md). Coordinator of this project: luthien-77. Pull requests stay drafts until the MongoDB GA coordinator says otherwise; Will approves; the owner turns on auto-merge.

| # | Slice | Outcome | Depends on | State |
| --- | --- | --- | --- | --- |
| 1 | Fields | A field reads as a value of its type or the read fails. A list Prisma 6 left out reads as `[]`. The decision record is in | — | Not started |
| 2 | Relations | Embedded models are decoded and may be absent; a missing related document fails or reads `null`, as the schema says; a value object that contains itself decodes at every depth | 1; Will's answer on the emitter line, for embedded models only | Not started |
| 3 | Literal defaults | A literal default Prisma 6 left out is filled on read | 1; the shape from the Prisma 6 reader project | Not started |

## 1. Fields

- **Criteria:** 1 to 4, 9, 10 and 11 as far as they concern fields, `Vector(n)`, the script that finds documents a read refuses, the measurement, and TML-3384.
- **Files:** codecs in `packages/3-targets/mongo/1-target/src/core/`, `7-runtime/src/codecs/decoding.ts`, `query-ast/src/result-shape.ts`, `query-builder/src/result-shape.ts` (all under `packages/2-mongo-family/` where not stated), the condition in `mongo-contract`.
- **Risk:** the ORM wrong-data project changes the `Binary` codec's `fromWire` at the same time. Leave binary subtypes to it.

## 2. Relations

- **Criteria:** 5, 6, 7 and the rest of 10 and 11; TML-3245 and TML-3243.
- **Files:** `orm/src/compile.ts`, `orm/src/types.ts`, `query-builder/src/result-shape.ts`, the three contract sources, `validate-storage.ts`.
- **Risk:** the ORM wrong-data project rewrites the include stages in `compile.ts`, and the contract-fields project the rules for embedded models. Merge `main` before starting and keep to the shape, not the stages.

## 3. Literal defaults

- **Criteria:** 8.
- **Note:** the reader project's slice that accepts literals must not merge before this one.
- **Proposed shape, not fixed yet:** `onCreate: { kind: 'generator', id: 'literal', params: { value } }`, with `value` in the form the field's codec writes to `contract.json` (`projects/mongo-prisma6-reader/specs/literal-defaults.spec.md` on `wmadden-electric/mongo-prisma6-reader`). A read needs only the entry of a required field that is not a list: Prisma 6 reads a missing list as `[]` and an optional field as `null`, whatever the default. Don't build on it until neville-65 says it is fixed.

## Validation for every slice

The test files it touches, typecheck and lint of the packages it changes. CI runs the rest, with `integration.yml` started on the branch when the code is final.
