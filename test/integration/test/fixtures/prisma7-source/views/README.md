# Prisma 7 fixture with views

The schema of [prisma/orm#31367](https://github.com/prisma/orm/issues/31367): a plain view with one row for each stock, and a materialized view with one for each stock and place. `../../../prisma7-source/views.integration.test.ts` applies `migration.sql`, checks the contract against that database, and reads both views.

`generated/` holds the contract `prisma contract emit` writes for `schema.prisma`, so that the test's queries are typed. `pnpm --filter integration-tests emit` rewrites it.

`migration.sql` starts with the SQL `prisma@7.10.1` generates for `schema.prisma`, unchanged. Prisma 7 creates no views, so the statements that create them follow it, as its users write them. The `prisma.config.ts` in this folder is for Prisma 8. The command, and the different `prisma.config.ts` that Prisma 7 needs, are in [the reader's fixture README](../../../../../../packages/2-sql-family/2-authoring/contract-prisma7/test/fixtures/README.md).
