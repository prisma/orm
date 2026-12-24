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

## Where the design is written

"No schema enforcement" in "10. MongoDB Family"; value objects (178, 309); mutation defaults (158, 256, 275); an earlier Prisma version's schema as a contract source (252). The spec of the contract-fields project, `projects/mongo-contract-fields/spec.md` on `wmadden-electric/mongo-contract-fields`, decides what the validator requires and that the cutover migration writes `[]` into old documents; until it has run, the read has to give the same answer. Decide carefully when a read may fill a value. After cutover a managed collection can't lack the field, and filling in silence there would hide a defect. On a collection Prisma doesn't manage, and for `null` in a required field, say what happens and why. How SQL reads a missing related row is the reference for `include`.
