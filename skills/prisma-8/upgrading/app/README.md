# Upgrade instructions for applications

Each folder in [`upgrades/`](upgrades/) covers one step between two releases, named `<from>-to-<to>`, and its `instructions.md` says what to change. To upgrade a project, follow [Upgrade Prisma 8 (user app)](../../references/upgrade-app.md), which says which steps to take and in what order.

## An error says that a project's own table, collection or schema has one of Prisma's names

The command stopped before it changed the database. Do not rename anything by hand before you have read the section for the project's database:

| Database | Name | Section |
| --- | --- | --- |
| PostgreSQL | the schema `prisma` | "A schema named `prisma` already exists", under "When the command stops" in [`8.0.0-rc.25-to-8.0.0-rc.26`](upgrades/8.0.0-rc.25-to-8.0.0-rc.26/instructions.md#when-the-command-stops) |
| PostgreSQL | a namespace of the contract: the error starts with `Namespace "prisma"` or `Namespace "prisma_contract"` | `rename-a-namespace-named-prisma` in [`8.0.0-rc.25-to-8.0.0-rc.26`](upgrades/8.0.0-rc.25-to-8.0.0-rc.26/instructions.md#rename-a-namespace-named-prisma) |
| SQLite | the table `prisma_signatures`, `prisma_config` or `prisma_ledger` | "Renaming a project's own table of one of Prisma's names", under `sqlite-prisma-tables-renamed` in [`8.0.0-rc.25-to-8.0.0-rc.26`](upgrades/8.0.0-rc.25-to-8.0.0-rc.26/instructions.md#sqlite-prisma-tables-renamed) |
| MySQL, MariaDB | the table `prisma_signatures`, `prisma_config` or `prisma_ledger` | `mysql-prisma-tables-renamed` in [`8.0.0-rc.28-to-8.0.0-rc.29`](upgrades/8.0.0-rc.28-to-8.0.0-rc.29/instructions.md#mysql-prisma-tables-renamed) |
| MongoDB | the collection `prisma_signatures`, `prisma_config` or `prisma_ledger` | `mongo-prisma-collections-renamed` in [`8.0.0-rc.28-to-8.0.0-rc.29`](upgrades/8.0.0-rc.28-to-8.0.0-rc.29/instructions.md#mongo-prisma-collections-renamed) |

## Before `db migrate` runs again on a MySQL, MariaDB or MongoDB database where `db migrate` of 8.0.1 stopped

Ask the user whether a `db migrate` of `8.0.1` (`8.0.1-ea.0` for the packages of these databases) or a release candidate ever stopped on one of the project's MySQL, MariaDB or MongoDB databases. It didn't record the migrations that had finished, so the next `db migrate`, also of a later release, starts at them again. That can delete the rows of a table or the documents of a collection, and no message says so, or change data twice. So before you run `db migrate`, `db sign` or `db update` there, or follow the advice of an error, follow the section `mysql-recorded-migrations` or `mongo-recorded-migrations` in the instructions of the step from `8.0.1` to the next release.
