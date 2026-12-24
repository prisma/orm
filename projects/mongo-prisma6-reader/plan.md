# Plan

**Spec:** [spec.md](spec.md). Linear holds the state of each ticket.

## Merge policy

Each pull request stays a draft until both review passes are clean, manual QA is done and checks are green on the pushed commit. The MongoDB GA coordinator then judges it and takes it to Will, who approves it.

## Slices

| # | Slice | Depends on | Outcome |
| --- | --- | --- | --- |
| 1 | `ids-and-optional-now` | none | The reader accepts ids of any type MongoDB allows, `now()` and `@updatedAt` on optional fields, and `Unsupported` model fields. `create` requires an id nothing fills |
| 2 | `id-lists` | 1 (same reader code) | The reader and MongoDB PSL read a to-many relation from an id list, and `include` loads it |
| 3 | `id-generators` | 1 | MongoDB generates `uuid`, `cuid`, `ulid`, `nanoid` and `ksuid` values, and the reader reads the Prisma 6 defaults |
| 4 | `nested-indexes` | 1; its own design first | PSL, TypeScript and the reader describe an index on a field inside a value object |
| 5 | `upgrade-guide` | 1 to 4 released | The prisma/web guide says what changed. In prisma/web |

Slices 2 and 3 both edit the reader, so they run one after the other unless the machine and the diff allow otherwise. At most one implementer runs at a time.

### 1. `ids-and-optional-now`

- **Criteria:** spec 1 to 4 and 6 for these constructs.
- **Tests:** reader fixtures; an integration test that signs, strictly verifies, reads and writes a database for `String`, `Int`, `BigInt`, `DateTime` and `Bytes` ids; type tests of `create` for an ObjectId id, a generated id and a plain id, on a base model and a variant; a run-time test of the refusal.
- **Notes:** an upgrade instruction for the narrowed `create` type.

### 2. `id-lists`

- **Criteria:** spec 1 to 3, 5 and 6 for id lists.
- **Starts with** the riskiest assumption: `include` over documents the real Prisma 6 client wrote.
- **Notes:** ADR 174's open item gets its answer. `pairMongoBackRelations` must not see these relations as foreign keys.

### 3. `id-generators`

- **Criteria:** spec 1, 2, 5 and 6 for generated ids. Closes the generator half of TML-4182; the literal half is recorded as decided against.
- **Notes:** a generated `_id` in `create`, `createAll` and `upsert`.

### 4. `nested-indexes`

- **Criteria:** spec 1, 2, 5 and 6 for nested indexes.
- **Notes:** starts with a slice spec and an architect review.

### 5. `upgrade-guide`

- **Criteria:** spec 8. It must not describe a release that is not published, so it merges with the first MongoDB release that holds slices 1 to 4.
