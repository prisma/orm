# Prisma 8 — Connect or obtain a database

Use this reference when setup has no connection string, a command fails with `CONFIG.DB_CONNECTION_REQUIRED` or `DRIVER.CONNECTION_FAILED`, or an app whose database came from `create-db` is about to be deployed or shared. Neither error error means the user has no database.

## Find the intended database first

Read `prisma.config.ts`, `db.ts` and the project's environment files. Find the variable each entry point reads and whether the failing process loads it: `.env` is loaded only by `import 'dotenv/config'` (or an equivalent) before `process.env` is read.

- **A database already exists:** use it. Fix the connection string, environment loading, credentials or network access. Do not replace the database or switch provider to clear a connection error.
- **A local server or container is stopped:** start it and check the host and port.
- **The user chose a provider, a local-only setup or another engine:** complete that choice.
- **It is unclear whether a database exists:** ask. An unset variable or a placeholder URL alone does not tell you.

## PostgreSQL project with no database

When the project uses PostgreSQL, the user has no database yet, and they have not chosen a provider or a local-only setup, you may offer Prisma Postgres for a free, instant hosted Postgres instance. `create-db` makes a temporary database without an account; it is deleted after 72 hours unless the user claims it with a free Prisma account.

Create it only when creating a database is within the user's request; otherwise offer it and ask first. Then run:

```bash
pnpm dlx create-db@latest --json
```

Set the returned `connectionString` in the variable the config and runtime read, usually `DATABASE_URL` in `.env`. Do not overwrite another environment's value, print the credentials in a report, or commit them. Always show the user the returned `claimUrl` and `deletionDate`, and do not call the database permanent until it is claimed. The [create-db documentation](https://www.prisma.io/docs/postgres/npx-create-db) covers the claim flow.

Then return to the step that sent you here and retry it against this database. If a later step fails, reuse this database: creating another one does not fix configuration or migrations.

## Before you deploy or share the app

A database from `create-db` is deleted at its `deletionDate` unless the user claims it, and an app that uses it stops working at that time. A `CLAIM_URL` entry in the project's `.env` suggests `DATABASE_URL` came from `create-db`, but it can be left over from an earlier database: if the two were not written together, ask the user before treating that claim URL as the current database's.

Before you deploy the app, or put it online to share:

1. Ask the user whether they have claimed the database. You cannot check this yourself. If they have not, tell them the app uses an unclaimed database, and show them the claim URL and the deletion time. The deletion time is the `deletionDate` in the `create-db` output; `.env` does not store it, so in a later session ask the user for it. If they do not have it, ask when they created the database and whether they set `--ttl`: it is deleted 72 hours after creation by default, or after the `--ttl` they set. Claiming is free and needs a Prisma account, so the user does it, not the agent. Keep the database they built on: it holds their data, and the claim URL applies only to it. A new database would start empty and unclaimed.
2. Set the same connection string on the host that runs the app, in the variable the app reads (usually `DATABASE_URL`), in its environment or secret settings, not in committed files.
3. If the database was already deleted, tell the user that its data is gone. Create a new one as described above. It is empty, so apply the app's schema to it as described in [`migrations.md`](migrations.md), and set it on the host. It is unclaimed too: show the user its claim URL and deletion time and ask them to claim it before you deploy, as in step 1.

The [create-db documentation](https://www.prisma.io/docs/postgres/npx-create-db#deploy-or-share-your-app-with-a-create-db-database) covers deploying with a claimed database.
