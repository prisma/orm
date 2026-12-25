# Prisma 7 interpreter fixtures

Each folder is one case: a Prisma 7 schema (`schema.prisma`, or a `schema/` folder for multi-file cases) and either `expected-contract.json` or `expected-diagnostics.json`. `../fixtures.test.ts` interprets every case through the Postgres binding and compares the result with the expected file. Set `UPDATE_PRISMA7_FIXTURES=1` to rewrite the expected files after an intentional change, then run `pnpm biome format --write` on this folder.

## Cases that interpret to a contract

Every case with an `expected-contract.json` is a schema `prisma@7.10.0 validate` accepts, and has a `migration.sql` beside it: the SQL Prisma 7.10.0 generates for that schema against an empty Postgres database. `test/integration/test/prisma7-source/interpreter-fixtures.integration.test.ts` applies each `migration.sql`, interprets the schema, and runs `db verify`. Lenient and strict verify must both report nothing: the contract keeps the tables, columns, keys, indexes and foreign keys of `@ignore` and `@@ignore` constructs as storage with no model. Because verify does not compare constraint names, the same test also checks that every primary key and foreign key in the database has the name the migration planner would use for it: the contract's name, or the one the planner derives. A case with no `migration.sql` fails that test.

Prisma 7 creates no views. In a case with a `view` that is not `@@ignore`, the statements that create the views follow the generated SQL, under a comment that says so. The generated part of these cases, and of `relation-mode-optional-over-required`, is from `prisma@7.10.1`.

## How `migration.sql` is produced

Run these from a scratch folder that holds a copy of the case's schema and this `prisma.config.ts` (use `schema: 'schema'` for a multi-file case). The URL is a placeholder: a diff from empty never connects to it, but the schema engine needs one.

```ts
export default {
  schema: 'schema.prisma',
  datasource: { url: 'postgresql://prisma:prisma@localhost:5432/fixture' },
};
```

Set `DATABASE_URL` to the same placeholder in the shell as well; without it the CLI prints nothing.

```bash
pnpm dlx prisma@7.10.0 validate --schema schema.prisma
pnpm dlx prisma@7.10.0 migrate diff --from-empty --to-schema schema.prisma --script -o migration.sql
```

Copy the resulting `migration.sql` into the case folder unchanged.

A case with a `composed-extensions.json`, a list of extension pack ids, is read with those packs composed. This package cannot depend on an extension pack, so its fixture test leaves such a case out; the integration package checks its expected contract (`composed-pack-fixtures.integration.test.ts`) and verifies it against the database (`interpreter-fixtures.integration.test.ts`).

`extensions-schema` and `extensions-pack-composed-in-schema` add `CREATE SCHEMA IF NOT EXISTS "extensions"` at the top of their `migration.sql`: Prisma 7.10.0 does not create a schema that only an extension uses, so its SQL fails on an empty database without it.

`extensions-schema` puts `pg_trgm` in a schema no model uses. Prisma 7.10.0 does not create that schema, so a database it manages must already have it; the case's `migration.sql` is the generated script with `CREATE SCHEMA IF NOT EXISTS "extensions";` added first.

`unsupported-type-ignored` has an `Unsupported` field marked `@ignore`, which `prisma@7.10.0 validate` refuses although the attribute changes no DDL. Its `migration.sql` is generated from the same schema without `@ignore`.
