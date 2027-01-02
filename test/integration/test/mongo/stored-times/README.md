# A project with times and durations that 8.0.1 wrote

The published packages `prisma` 8.0.1 and `@prisma/orm-mongo` 8.0.1-ea.0 wrote every JSON file under `8.0.1/` from `contract.prisma`, on 2027-01-02, with `contract emit` and `migration plan --name init`. The TypeScript files that they wrote are left out, because no test reads them.

The validators say only that a `Time` and a `Duration` are strings. `text-forms.mongo.e2e.test.ts` in `test/integration/test/cli-journeys/` upgrades a database that has them.

Never edit, format or write these files again: they would then show what the code writes today, and prove nothing.
