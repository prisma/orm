# Non-ported — relation-mode-gh-m-to-n-mongodb (MongoDB m:n)

Source: `packages/client/tests/functional/relationMode-in-separate-gh-action/tests_m-to-n-MongoDB.ts`
(prisma/prisma@a6d0155; MongoDB matrix entry, `isSchemaUsingMap=false` branch).

**The schema can be written; the seeding cannot.** On both models the suite has a list of ids and a list relation over it (`categoryIDs String[]` + `categories CategoryManyToMany[] @relation(fields: [categoryIDs], references: [id])`, and the mirror on the category side). MongoDB PSL reads that shape, one relation for each side. But the mongo ORM `create` accepts only a flat document: there is no nested-relation `create` (`categories: { create: [...] }`), which the suite's seeding needs, and Prisma 8 does not keep the two lists in step, which its assertions on `postIDs` and `categoryIDs` test.

No test files or fixtures were created for this suite (non-ported = ledger-only). One line per source test.

- `packages/client/tests/functional/relationMode-in-separate-gh-action/tests_m-to-n-MongoDB.ts` › `m:n mandatory (explicit) - MongoDB > [create] > [create] category alone should succeed` — creates a category, asserts findMany shape with empty `postIDs` — seeded through a nested relation create, which the mongo ORM does not have.
- `packages/client/tests/functional/relationMode-in-separate-gh-action/tests_m-to-n-MongoDB.ts` › `m:n mandatory (explicit) - MongoDB > [create] > [create] post alone should succeed` — creates a post, asserts findMany shape with empty `categoryIDs` — same seeding gap.
- `packages/client/tests/functional/relationMode-in-separate-gh-action/tests_m-to-n-MongoDB.ts` › `m:n mandatory (explicit) - MongoDB > [create] > [create] create post [nested] [create] categories [nested] [create] category should succeed` — nested relation create populating both implicit m2m ID arrays — mongo ORM create has no nested-relation create.
- `packages/client/tests/functional/relationMode-in-separate-gh-action/tests_m-to-n-MongoDB.ts` › `m:n mandatory (explicit) - MongoDB > [update] > [update] id (_id) should throw at runtime because id field is read-only/immutable` — asserts updating `_id` throws — same seeding gap.
- `packages/client/tests/functional/relationMode-in-separate-gh-action/tests_m-to-n-MongoDB.ts` › `m:n mandatory (explicit) - MongoDB > [update] > [update] (post) optional boolean field should succeed` — sets `published` on post, asserts m2m ID arrays preserved — same seeding gap.
- `packages/client/tests/functional/relationMode-in-separate-gh-action/tests_m-to-n-MongoDB.ts` › `m:n mandatory (explicit) - MongoDB > [update] > [update] (category): optional boolean field should succeed` — sets `published` on category, asserts m2m ID arrays preserved — same seeding gap.
- `packages/client/tests/functional/relationMode-in-separate-gh-action/tests_m-to-n-MongoDB.ts` › `m:n mandatory (explicit) - MongoDB > [delete] > onDelete: > [delete] post should succeed` — deletes a post, asserts remaining categories keep their `postIDs` — same seeding gap.
- `packages/client/tests/functional/relationMode-in-separate-gh-action/tests_m-to-n-MongoDB.ts` › `m:n mandatory (explicit) - MongoDB > [delete] > onDelete: > [delete] category should succeed` — deletes a category, asserts remaining posts keep their `categoryIDs` — same seeding gap.
