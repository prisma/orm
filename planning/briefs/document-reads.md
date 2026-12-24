# MongoDB reads tell the truth when a document differs from the contract

Linear project: https://linear.app/prisma-company/project/mongodb-ga-reads-tell-the-truth-when-a-document-differs-from-the-b5d119db74fb (read it first; it lists the tickets)

## The problem

MongoDB doesn't enforce a schema, so a stored document can differ from the contract. Today the ORM's types then say something untrue, with no error:

- Prisma 6 stores nothing for a list that was left out on create, and reads it as `[]`. Prisma 8 reads `undefined` where the type says `string[]`, so `row.tags.map(...)` compiles and crashes.
- Prisma 6 probably also fills a required field's literal default when it reads a document without the field. Prisma 8 would read `undefined` where the type says `boolean`. The Prisma 6 reader session, neville-65, is running this against the real client.
- Including a required relation whose document is gone gives a row without it, while the type says it is there. We decided to accept Prisma 6 schemas with `onDelete`, and Prisma 8 never carries the action out, so this becomes more common.
- A value of another BSON type is returned as it is. An optional embedded document is typed as always present.

The fixes change types, or make reads fail that succeed today, so they come before GA. The first two come first: they hold up the slice of the Prisma 6 reader that accepts literal defaults. Evidence: `contract-and-upgrade.md`, W1 and C3; TML-3384, 3243, 3245.

## What Will knows

He agreed the MongoDB GA bar on 2026-12-24, which includes "no known defect silently returns wrong data", and knows this project exists. He hasn't seen a design. We agreed with him that a reader describes the database the old version built, and that MongoDB fills literal defaults in the client.

## What the design says

- "10. MongoDB Family", "No schema enforcement": "The contract describes intended structure, not database-enforced constraints", and a stored value may differ. It says what the validator does about writes, and nothing about what a read returns. Under "Execution defaults" it tells users who add a generated field to backfill it, because "a read returns the field as `undefined` although its type is `Date`". So for a field added in Prisma 8 the recorded answer is a backfill. A document that Prisma 6 wrote correctly is another case: nobody told that team that anything was missing.
- TML-3243 and TML-3384 say that the policy is undecided, and give three options: refuse, coerce where nothing is lost, or report. Settle that policy first, for every read path, and record it. The four cases follow from it.
- We agreed that accepting an old schema means its documents read as they did: the same value or a failure, never `undefined` against the type (`planning/decisions.md`).
- Our MongoDB types already refuse a stored value they can't hold: `Date` one that isn't at midnight (ADR 315), `Json` one that isn't JSON.
- ADR 121 and ADR 250: a required relation is typed as present. On SQL the foreign key guarantees it. For a missing related document, `compile.ts` now says that a to-one include "reads as `null`", so check what the ticket describes against `main`.
- ADR 252: the contract-fields spec (`projects/mongo-contract-fields/spec.md` on `wmadden-electric/mongo-contract-fields`) decides what the validator requires, and that the cutover migration writes `[]` into old documents. Until it has run, a read has to give the same answer. After it, a managed collection can't lack the field, and filling a gap in silence there would hide a defect. Say when a read may fill a value, and what happens on a collection Prisma doesn't manage and for `null` in a required field.
- Also read mutation defaults (158, 256, 275) and value objects (178, 309).
