# Prisma 7 fixture with a view whose types are wrong at first

`schema.prisma` declares the view the way its author would guess: `count` as `Int`, text without its length, and so on. `corrected.prisma` has the edits that `prisma db verify` names. `prisma@7.10.1 validate` accepts both, and its next migration after the edits is empty. `../../../views/prisma7-views.e2e.test.ts` makes the edits from the text of the errors and compares the result with `corrected.prisma`.

`migration.sql` starts with the SQL `prisma@7.10.1` generates for `schema.prisma`, unchanged. The statement that creates the view follows it.
