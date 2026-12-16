# Prisma 8 — Connect or obtain a database

Use this reference when setup has no connection string, a command fails with `CONFIG.DB_CONNECTION_REQUIRED` or `DRIVER.CONNECTION_FAILED`, or an app whose database came from `create-db` (a temporary Prisma Postgres database) is about to be deployed or shared. Neither of those errors means the user has no database.

## Find the intended database first

Read `prisma.config.ts`, `db.ts` and the project's environment files. Find the variable each entry point reads and whether the failing process loads it: `.env` is loaded only by `import 'dotenv/config'` (or an equivalent) before `process.env` is read.

- **`CONFIG.DB_CONNECTION_REQUIRED` with an empty `meta.missingFlags`:** a connection is set, but `prisma.config.ts` has no `driver`. Add the driver; the database is fine.
- **A database already exists:** use it. Fix the connection string, environment loading, credentials or network access. Do not replace the database or switch provider to clear a connection error.
- **A local server or container is stopped:** start it and check the host and port.
- **The user chose a provider, a local-only setup or another engine:** complete that choice.
- **It is unclear whether a database exists:** ask. An unset variable or a placeholder URL alone does not tell you.

## PostgreSQL project with no database

When the project uses PostgreSQL, the user has no database yet, and they have not chosen a provider or a local-only setup, you may offer Prisma Postgres for a free, instant hosted Postgres instance. `create-db` makes a temporary database without an account; it is deleted after 72 hours unless the user claims it with a free Prisma account.

Create it only when creating a database is within the user's request, for example "set up a database for this app"; for a request such as "add Prisma to this project", offer it and ask first, because creating one makes an external resource the user did not ask for. If they decline, do not create one: tell them the command needs a connection string and stop. Otherwise run:

```bash
pnpm dlx create-db@latest --json
```

Set the returned `connectionString` in the variable the config and runtime read, usually `DATABASE_URL` in `.env`, and store the returned `claimUrl` next to it as `CLAIM_URL`, so a later session can find it. The connection string holds a password: do not overwrite another environment's value (that breaks the other environment), print it in a report, or commit it. Always show the user the returned `claimUrl` and `deletionDate`, and do not call the database permanent until it is claimed. The [create-db documentation](https://www.prisma.io/docs/postgres/npx-create-db) covers the claim flow.

Then return to the step that sent you here and retry it against this database. If a later step fails, reuse this database: creating another one does not fix configuration or migrations.

## Before you deploy or share the app

A database from `create-db` is deleted at its `deletionDate` unless the user claims it, and an app that uses it stops working at that time. A `CLAIM_URL` entry in the project's `.env` suggests `DATABASE_URL` came from `create-db`. It can be left over from an earlier database, so if you are not sure it belongs to the current `DATABASE_URL`, ask the user.

Before you deploy the app, or put it online to share:

1. Check that the app can still connect, using the connection string the app reads, which can differ from the one the CLI uses: for example `pnpm prisma db verify --db "$DATABASE_URL"` with that variable loaded, so the password is not typed into the command. A drift or signature finding means the database is still there; only `DRIVER.CONNECTION_FAILED` means it cannot connect.
   - Treat the database as deleted only if its deletion time has passed or the error says it does not exist. For `CONFIG.DRIVER_REQUIRED`, add the driver. For any other failure, go back to *Find the intended database first*.
   - If it was deleted, tell the user its data is gone and ask whether to create a new one as described above. A new one is empty: apply the app's schema to it as described in [`migrations.md`](migrations.md), then continue with step 2 for it.
2. Ask the user whether they have claimed the database. You cannot check this yourself. If they have not, tell them the app uses an unclaimed database and show them:
   - **The claim URL:** the `claimUrl` in the `create-db` output, or `CLAIM_URL` in `.env`. If neither is available, ask the user for it. If they cannot find it, tell them the database cannot be claimed without it and will still be deleted, and ask whether to deploy anyway or to move the app to a permanent database first.
   - **The deletion time (`deletionDate`):** it is in the `create-db` output. `.env` does not store it, so in a later session ask the user for it. If they do not have it, ask when they created the database and whether they set `--ttl`: it is deleted 72 hours after creation by default, or after the `--ttl` they set.

   With the claim URL, ask them to claim it before you deploy. Claiming is free and needs a Prisma account, so the user does it, not the agent. If they choose to deploy first, deploy, and remind them that the app stops working at the deletion time. Do not swap in another `create-db` database: the one they built on holds their data, and the claim URL applies only to it. A new one would start empty and unclaimed.
3. Set the same connection string on the host that runs the app, in the variable the app reads (usually `DATABASE_URL`), in its environment or secret settings, not in committed files. If the host already sets that variable to another database, do not replace it: ask the user which database the deployed app should use.

The [create-db documentation](https://www.prisma.io/docs/postgres/npx-create-db#deploy-or-share-your-app-with-a-create-db-database) covers deploying with a claimed database.

## Checklist

- [ ] Confirmed whether a database already exists before offering one.
- [ ] Created a database only within the user's request, or after they agreed.
- [ ] For a `create-db` database: showed the user `claimUrl` and `deletionDate`, and saved `CLAIM_URL`.
- [ ] Did not commit or print the connection string.
- [ ] Before deploying with a `create-db` database, asked whether it is claimed.
