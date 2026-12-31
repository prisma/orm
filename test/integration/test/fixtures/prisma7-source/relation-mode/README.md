# Prisma 7 fixture with `relationMode = "prisma"`

A schema whose database has relations and no foreign keys. `../../../prisma7-source/relation-mode.integration.test.ts` applies `migration.sql`, checks the contract against that database, and runs queries over the relations.

`generated/` holds the contract `prisma contract emit` writes for `schema.prisma`, so that the test's queries are typed. `pnpm --filter integration-tests emit` rewrites it.

`migration.sql` is the SQL `prisma@7.10.0` generates for `schema.prisma`, unchanged. The `prisma.config.ts` in this folder is for Prisma 8. The command, and the different `prisma.config.ts` that Prisma 7 needs, are in [the reader's fixture README](../../../../../../packages/2-sql-family/2-authoring/contract-prisma7/test/fixtures/README.md).
