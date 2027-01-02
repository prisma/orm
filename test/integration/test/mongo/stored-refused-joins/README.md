# A contract 8.0.1 wrote with joins that `defineContract` now refuses

The published packages `prisma` 8.0.1 and `@prisma/orm-mongo` 8.0.1-ea.0 wrote `8.0.1/contract.json` on 2026-12-27. It holds two relations the builder no longer accepts ([`CONTRACT.RELATION_INVALID`](../../../../../docs/reference/error-reference.md#contractrelation_invalid)). A later release refuses the source, but must still read this file and run on it.

| Relation | What it joins |
| --- | --- |
| `Owner.listedPet` | One `Pet`, over the list `petIds` |
| `Owner.sittingForEmails` | A list of `Pet`, over the list `emails` and the list `Pet.sitterEmails` |

It has no relation between text and an ObjectId, the most common join that is now refused. [`join-type-mismatch.test.ts`](../../../../../packages/2-mongo-family/1-foundation/mongo-contract/test/join-type-mismatch.test.ts) covers the rule, which, like the others, runs only when a contract is built.

Never edit, format or write this file again: it would then show what the code writes today, and prove nothing.
