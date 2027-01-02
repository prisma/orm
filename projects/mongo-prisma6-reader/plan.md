# Plan

**Spec:** [spec.md](spec.md). Linear holds the state of each ticket.

## Merge policy

Each pull request stays a draft until both review passes are clean, manual QA is done and checks are green on the pushed commit. The MongoDB GA coordinator then judges it and takes it to Will, who approves it.

## Slices

| # | Slice | Ticket | Depends on | Outcome | State |
| --- | --- | --- | --- | --- | --- |
| 1 | `document-id-on-create` | TML-4389 | none | Every create method requires an id nothing fills, and upsert by id works with a generated id | Merged, prisma/orm#31623 |
| 2 | `reader-ids` | TML-4386 | 1, so that the reader never accepts an id that `create` lets you omit | The reader accepts ids of any type MongoDB allows, `now()` and `@updatedAt` on optional fields, `Unsupported`, and a relation with `@ignore` on one side only | Merged, prisma/orm#31629 |
| 3 | `referential-actions` | TML-3339 | 2 | The reader accepts `onDelete` and `onUpdate`, and one warning lists what Prisma 8 does not do | In review, prisma/orm#31631 |
| 4 | `id-lists` | TML-4387, TML-4458 | 2 (same reader code) | The reader and MongoDB PSL read a to-many relation from an id list, and `include` loads it. A relation whose two fields can never match is refused in PSL and TypeScript, and left out with a warning by the reader | In review, prisma/orm#31644 |
| 5 | `id-generators` | TML-4182 | 1, 2 | MongoDB generates `uuid`, `cuid`, `ulid`, `nanoid` and `ksuid` values, and the reader reads the Prisma 6 defaults | Not started |
| 6a | `nested-indexes`, paths | TML-4397 | 2; [its spec](specs/nested-indexes.spec.md) | PSL, TypeScript and the reader describe an index on a field inside an embedded document | In progress |
| 6b | `nested-indexes`, the filter | TML-4397 | 6a; slice 2b of the implied-indexes project | A unique index on a path with an optional part is accepted and gets the filter | Not started |
| 7 | `literal-defaults` | TML-4182, TML-4462 | 5; the read side (document-reads project) and slice A4 of the contract-fields project merge first | MongoDB fills a literal default on create, and the reader reads Prisma 6's | Not started |
| 8 | `upgrade-guide` | TML-4388 | 1 to 7 released | The prisma/web guide says what changed | Not started |

A slice that depends on an unmerged one is stacked on its branch.

Every slice updates the documents its own change makes untrue: the package README, "10. MongoDB Family", the error reference, the `prisma-8` skill, and the upgrade instructions.

### 1. `document-id-on-create`

- **Criteria:** spec 4.
- **Tests:** type tests for an ObjectId id, a generated id, a plain id and no declared id, on a base model and a variant; run-time tests of the refusal in `create`, `createAll`, `createAndCount` and `upsert`; upsert by id on a real server for an id nothing fills, a generated one (`@id DateTime @onCreate(now())`), each filter form named in the spec, and an id in `create` that differs from the filter's.
- **Notes:** an upgrade instruction. The client API project also changes `upsert`; tell the coordinator if the two meet.

### 2. `reader-ids`

- **Criteria:** spec 1, 2 and 6 for these constructs, and 6 for every refusal no other slice touches: the pass over their messages.
- **Tests:** a fixture for each id type (`String`, `Int`, `BigInt`, `DateTime`, `Bytes`, `Float`, `Boolean`, enum), `Json @id`, an `@id` without `@map("_id")`, optional generated fields, `@ignore` on an ObjectId id and on another id, and `Unsupported` on a model, in a composite type and as a list; an integration test that emits, signs, strictly verifies, reads and writes a database with documents Prisma 6 wrote.

### 3. `referential-actions`

- **Criteria:** spec 1, 2 and 6 for relations.
- **Tests:** fixtures for each action on a required, an optional and a self-relation, for relations with nothing written, and for a schema with no relations, which gives no warning; an emit through the command line that shows the warning once and exits 0.
- **Notes:** the project for `relationMode = "prisma"` on PostgreSQL sends the warning's wording. ADR 252 says nothing is dropped silently; add what this warning is.

### 4. `id-lists`

- **Criteria:** spec 1 to 3, 5 and 6 for id lists.
- **Also here,** two older refusals whose advice does not fit an id on a variant (found in slice 1's QA). A variant that copies its base's id with `@onCreate(now())` is told to declare the default on the base, where it already is: say to remove it from the variant. A variant whose own field is stored as `_id` beside the base's is told to give it another stored name, which an id can't have: say to remove the field.
- **Notes:** the warning that lists id lists. The new decision record, with links from ADR 174, 178 and 319. An upgrade instruction covers contracts the builder now refuses and PSL list relations whose `fields` was ignored until now.

### 5. `id-generators`

- **Criteria:** spec 1, 2, 4, 5 and 6 for generated ids. This is the generator half of TML-4182, so the pull request must not close the ticket while the literal half is open.
- **First,** stop counting `$all` as giving the id in an upsert's filter (`document-id.ts`), and keep it in the check for a null id. Its values are not encoded, unlike those of `$eq` and `$in`, so with `uuid()` on the `Uuid` type MongoDB would copy text into `_id` instead of the binary value. It can also hold a pattern: a `BSONRegExp`, or a pattern inside a parameter, is still taken for an id. Without it, MongoDB refuses a filter and a generated id that disagree, and two helper functions go. Test a pattern in `$in` with a text id as well (found by reading in slice 1's reviews).

### 6. `nested-indexes` and 7. `literal-defaults`

- **6a and prisma/orm#31625:** `add-relation-indexes.ts` calls `defaultIndexNameOf` with the old parameters, so the merge won't compile at first.
- **6b** also fills a new required list with `[]` when the filter of a unique index on a field inside it leaves an empty list out, as 6a does for `sparse: true`.
- **Before GA, `nullsDistinct: false` becomes writable in PSL and TypeScript, also for a unique index on a path.** 6a gives it only to the Prisma 6 reader, and without it a team can't carry its plain unique index into a Prisma 8 schema. The project on implied indexes adds the option with `@unique` on an optional field (its slice 2b, TML-4460). 6b follows that slice, and tests the option on a path.
- **Before GA, `contract emit` reports a filter that names a field by its schema name and not by its stored one,** such as `address.street` for `addr.street`. Today such an index enforces nothing, and nobody is told. The project on implied indexes has this in its slice 2a-2, which refuses a filter with a field name that no document of a managed collection has (TML-4560). It has to check paths too, and to say something for the other collections.
- **Before GA, a pull request of its own refuses four index shapes that MongoDB never creates or that refuse documents:** hashed on a list or through one, unique and hashed, `sparse: true` beside a filter (the condition of a variant included), and `expireAfterSeconds` on several fields (TML-4487, TML-4744). After GA an accepted index can't be refused. The work was taken out of 6a and is kept as a patch.
- `nested-indexes` has its [slice spec](specs/nested-indexes.spec.md), reviewed by an architect. `literal-defaults` starts with one, with an architect review of `@onCreate(false)`, a schema form that stays for all of Prisma 8. If `nested-indexes` needs more than two pull requests, the coordinator gives it a session of its own.

### After slice 7

Run the reader over the 180 public schemas (spec 9) and send the coordinator the count and the reasons.

### 8. `upgrade-guide`

- **Criteria:** the guide's part of spec 8. It must not describe a release that is not published, so it merges with the first MongoDB release that holds the slices it describes.
