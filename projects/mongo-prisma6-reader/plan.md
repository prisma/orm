# Plan

**Spec:** [spec.md](spec.md). Linear holds the state of each ticket.

## Merge policy

Each pull request stays a draft until both review passes are clean, manual QA is done and checks are green on the pushed commit. The MongoDB GA coordinator then judges it and takes it to Will, who approves it.

## Slices

| # | Slice | Ticket | Depends on | Outcome |
| --- | --- | --- | --- | --- |
| 1 | `document-id-on-create` | TML-4386 | none | Every create method requires an id nothing fills, and upsert by id works with a generated id |
| 2 | `reader-ids` | TML-4386 | 1, so that the reader never accepts an id that `create` lets you omit | The reader accepts ids of any type MongoDB allows, `now()` and `@updatedAt` on optional fields, and `Unsupported` |
| 3 | `id-lists` | TML-4387 | 2 (same reader code) | The reader and MongoDB PSL read a to-many relation from an id list, and `include` loads it |
| 4 | `id-generators` | TML-4182 | 1, 2 | MongoDB generates `uuid`, `cuid`, `ulid`, `nanoid` and `ksuid` values, and the reader reads the Prisma 6 defaults |
| 5 | `upgrade-guide` | TML-4388 | 1 to 4 released | The prisma/web guide says what changed |

At most one implementer runs at a time. A slice that depends on an unmerged one is stacked on its branch.

Every slice updates the documents its own change makes untrue: the package README, "10. MongoDB Family", the error reference, the `prisma-8` skill, and the upgrade instructions.

**First of all**, before slice 1 is reviewed: check the riskiest assumption with a TypeScript contract, `rel.hasMany('Tag', { from: 'tagIDs', to: 'id' })`, and `include` over the documents in `prisma6-probe/output.txt`.

### 1. `document-id-on-create`

- **Criteria:** spec 4.
- **Tests:** type tests for an ObjectId id, a generated id, a plain id and no declared id, on a base model and a variant; run-time tests of the refusal in `create`, `createAll`, `createAndCount` and `upsert`; upsert by id on a real server for an id nothing fills, a generated one (`@id DateTime @onCreate(now())`), each filter form named in the spec, and an id in `create` that differs from the filter's.
- **Notes:** an upgrade instruction. The client API project also changes `upsert`; tell the coordinator if the two meet.

### 2. `reader-ids`

- **Criteria:** spec 1, 2 and 6 for these constructs, and 6 for every refusal no other slice touches: the pass over their messages, and the one-to-many self-relation message.
- **Tests:** a fixture for each id type (`String`, `Int`, `BigInt`, `DateTime`, `Bytes`, `Float`, `Boolean`, enum), `Json @id`, an `@id` without `@map("_id")`, optional generated fields, and `Unsupported` on a model, in a composite type and as a list; an integration test that emits, signs, strictly verifies, reads and writes a database with documents Prisma 6 wrote.

### 3. `id-lists`

- **Criteria:** spec 1 to 3, 5 and 6 for id lists.
- **Notes:** the new decision record, with links from ADR 174, 178 and 319. An upgrade instruction covers contracts the builder now refuses and PSL list relations whose `fields` was ignored until now.

### 4. `id-generators`

- **Criteria:** spec 1, 2, 4, 5 and 6 for generated ids. This is the generator half of TML-4182, so the pull request must not close the ticket while the literal half is open.

### 5. `upgrade-guide`

- **Criteria:** the guide's part of spec 8. It must not describe a release that is not published, so it merges with the first MongoDB release that holds slices 1 to 4.

## If the open questions are agreed

Literal values on create would be a slice after 4, with its own spec and architect review.
