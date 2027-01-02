# A project with variants and embedded models that 8.0.1 wrote

The published packages `prisma` 8.0.1 and `@prisma/orm-mongo` 8.0.1-ea.0 wrote every file under `8.0.1/`, on 2027-01-02, with `contract emit` and `migration plan --name init`. The contract source is the function `source` in `embedded-models.mongo.e2e.test.ts` in `test/integration/test/cli-journeys/`, called without arguments, with its import taken from `@prisma/orm-mongo/contract-builder` and the contract as its default export. The TypeScript files that the release wrote are left out, because no test reads them.

`Post` lists its variant `tutorial` before `article`, and so does the validator. The validator also accepts no `null` for the embedded models `author` and `comments`, or for the `place` in a comment. The test upgrades a database that has it.

Never edit, format or write these files again: they would then show what the code writes today, and prove nothing.
