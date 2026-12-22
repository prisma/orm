---
changes:
  - id: mysql-prisma-tables-renamed
    summary: |
      On MySQL and MariaDB, Prisma's own tables `_prisma_marker` and `_prisma_ledger` are replaced by `prisma_signatures` (one row per contract space: `space`, `core_hash`, `profile_hash`, `invariants`, `signed_at`), `prisma_config` (at most one row, the database's policies in `policies`) and `prisma_ledger`. The first `db migrate`, `db update`, `db init` or `db sign` of this release migrates the Prisma contract space from its earlier contract to this release's: it copies the rows and drops the old tables, unless something in the database depends on them, which stops it first. Queries, scripts and project docs that name `_prisma_marker` or `_prisma_ledger` name the new tables instead.
    detection:
      glob: "**/*"
      matches:
        - '\b_prisma_(?:marker|ledger)\b'
---

# Prisma's own tables on MySQL and MariaDB have new names

## `mysql-prisma-tables-renamed`

Every service and pipeline that changes a MySQL or MariaDB database must move to this release at the same time. Stop every command of a release candidate that could change a database, including a deploy still running, before the first command of this release runs against it: a record a release candidate's command writes while that migration runs can be lost with the table or collection it wrote to. Once this release has migrated a database's Prisma contract space, a release candidate's command-line tool no longer finds them, creates `_prisma_marker` and `_prisma_ledger` again, empty, concludes the database was never migrated, and applies every migration again from the beginning. This release ignores tables created again that way.

Search the project for `_prisma_marker` and `_prisma_ledger`, outside `node_modules`, build output and planned migrations. Search planned migrations too, but only to read: a migration's hash covers its SQL, so this upgrade does not edit them. If a planned migration that names one of these tables will still run on a database that has not applied it, stop and tell the user that from this release it fails there, because the table no longer exists; the user decides how to replace it. In each other match:

- Where it reads which contract a space was signed with, its hashes or its invariants, name `prisma_signatures`. Use `signed_at` where it used `updated_at`. The columns `contract_json`, `canonical_version`, `app_tag` and `meta` are gone.
- Where it reads the policies from `meta` on the application's row (`JSON_EXTRACT(meta, '$.policies')`), read the `policies` column of `prisma_config`.
- Where it reads the ledger, name `prisma_ledger`. Its columns `contract_json_before` and `contract_json_after` are gone; no release wrote them.

`prisma_signatures` and `prisma_ledger` also have rows for the space `_prisma`, the Prisma contract space. A query or a doc that lists every space should leave it out or say it is there. For example:

```sql
-- Before
SELECT space, core_hash FROM _prisma_marker ORDER BY space;

-- After
SELECT space, core_hash FROM prisma_signatures WHERE space <> '_prisma' ORDER BY space;
```

A database role that was granted `SELECT` on `_prisma_marker` and `_prisma_ledger` by name, such as an application's runtime role, has no grant on the new tables. Until it gets one, the application's check on first use warns, and `db verify`, `migration status` and `migration log` run as that role fail with `CONTRACT.SIGNATURE_READ_FAILED`, as for any space whose signature the role may not read, both before and after the first command. Tell the user to grant that role `SELECT` on `prisma_signatures`, `prisma_config` and `prisma_ledger`, and to revoke its grants on `_prisma_marker` and `_prisma_ledger` once the first command has dropped them: MySQL and MariaDB keep a grant on a dropped table, and it applies again if a release candidate's tool creates the table again.

While `_prisma_marker` or `_prisma_ledger` exists, the first command checks what depends on them before it drops them.

- **Stops the command, and is named in the message:** a view, trigger, stored routine or scheduled event of this database that names either table; a view of another database that the migrating role can see and that names either table; a trigger or check constraint on either table (a check constraint would be lost with the table); a table with a foreign key to either table. Nothing changes.
- **Not checked:** a view of another database that the migrating role cannot see; a trigger, stored routine or scheduled event of another database; a view or stored routine whose definition the migrating role cannot read, such as another account's routine. Before upgrading, look for these with a role that can read every definition.
- **To get past a stop:** drop the object, or drop the foreign key with `ALTER TABLE <table> DROP FOREIGN KEY <name>`, run the command, then create it again over the new tables. Once the old tables are gone, such an object stops nothing.

A column a project added to `_prisma_marker` or `_prisma_ledger`, generated or not, also stops the first command, and the message names it, because the command drops those tables. Copy its data to a table of the project's own, drop the column with ``ALTER TABLE `<table>` DROP COLUMN <column>``, then run the command again.

The first command also stops on an object that takes one of Prisma's table names, `prisma_signatures`, `prisma_config` or `prisma_ledger`:

- A view of one of these names always stops it, since MySQL gives tables and views names from one set. Rename it with ``RENAME TABLE `<view>` TO <other name>``.
- A project table of one of these names stops it, unless Prisma can take it as its own. Prisma takes a table whose columns are exactly Prisma's, with Prisma's types and nullability. It also takes a `prisma_signatures` with extra columns, a later release's form of it, once it has the four columns every release reads (`space`, `core_hash`, `profile_hash`, `invariants`) with Prisma's types. `prisma_config` and `prisma_ledger` must have exactly Prisma's columns: a stopped first command can leave `prisma_signatures` behind, so it does not vouch for them. To rename a project's table, follow the steps below.
- A project's check constraint named `prisma_config_single_row` on another table stops it, because Prisma gives `prisma_config` a check constraint of that name and MySQL keeps check constraint names for the whole database. MariaDB keeps them per table, but the name stops it there too. Drop it with `ALTER TABLE <table> DROP CHECK prisma_config_single_row` and add it again under another name.
- The planner refuses a contract that declares a table of one of these names, or of the release candidates' names, in any letter case.

**Renaming a project's own table of one of Prisma's names.** The first command usually stops on such a database before it changes anything there, so a database it stopped on is still as the release the project used before left it. It does not stop on a project's own `prisma_config` that has exactly the form Prisma creates: it takes that table as Prisma's and replaces the policies in it. So before the first command of this release that changes a database runs against it, ask the user whether the project has a table named `prisma_signatures`, `prisma_config` or `prisma_ledger`; if it has, rename it as below first.

- A table no model maps to, one the application creates and uses itself, is renamed by hand: ``RENAME TABLE `<table>` TO <other name>``, then change the code that names it. Do this only on a database the checks under "Before step 1" show has not started, and only once the user confirms the table is the project's.
- A table a model maps to is renamed with the release the project used before, through a migration, by the steps below. Renaming it by hand would leave the contract signature at a contract whose table no longer exists, and only `db update` or `db sign` could move it on, which a database whose change policy permits only migrations refuses.
- Two cases may still rename a mapped table by hand: a project that changes its databases with `db update` and has no migrations, as step 4 says, and a database that records no contract signature for the contract space whose model maps to it. The same two checks apply to these.

Before step 1, find out which databases this release has already started to change. The first command of this release that changes a database migrates the Prisma contract space from its earlier contract, the release candidates', to this release's, and a command that reaches several databases, such as a deploy, may migrate some of them, or part of one, before it stops on another. That migration creates `prisma_signatures` before it copies anything, so a database has not started only while it has no table `prisma_signatures` that Prisma created, one with the columns `space`, `core_hash` and `profile_hash` as `varchar` and `invariants` as `text`.

- **How to tell:** check directly whether the database has a `prisma_signatures` that Prisma created and whether `_prisma_marker` still exists, for example by asking the user to look. `prisma db verify` reports `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` both before the migration starts and after one that stopped part way, so it does not tell them apart. Act on the error code, never on the wording of `why`.
- **Ownership:** the form only shows that Prisma created `prisma_signatures` and `prisma_config` when the project has no table of those names of its own. The migration also takes a `prisma_config` whose only key is `id`, with the check constraint `prisma_config_single_row`, as Prisma's, and replaces the policies in it, so running it again needs `prisma_config` to be Prisma's too. If the project might have one, ask the user whose it is before running any command against that database again.
- **Never go back to a release candidate** against a database a command of this release has started to change, even if that command failed, or whose state or ownership is unknown: see the warning about rolling back above. Run this release's usual command against it again instead, once ownership is settled: it finishes the migration.
- **If any database has started,** stop before step 3 and tell the user which ones. The rename migration of step 3 would reach them with the next deploy, and there the table of that name may now hold Prisma's records, which it would rename. A started migration does not show who owns the table, so the user settles that for each of those databases and decides how they skip the rename.
- **Once every database is known not to have started,** run steps 1 to 6 against every database.

1. Keep, or put back, the Prisma release the project used before, and run steps 2 to 4 with it.
2. Map the model to another table name in the contract, change nothing else in it, and emit the contract.
3. The MySQL planner does not plan table renames, so write the rename as a migration of its own. Run `prisma migration plan --no-interactive`: it refuses with `CLI.CONSENT_REQUIRED`, since its plan would drop the table, and its advice prints the rename call for this table (a `rawSql` operation running ``RENAME TABLE `<table>` TO `<new name>` ``). Run `prisma migration status` and take from it the hash of the migration the database is at. Run `prisma migration new --name <name> --from <that hash>`, add the call the advice printed to the operations of the `migration.ts` it writes, and run `node` on that `migration.ts` so it writes `ops.json`.
4. Apply it to every database the project deploys to with `prisma db migrate`, which a database whose change policy permits only migrations accepts. A project that changes its databases with `db update` and has no migrations renames the table in each database by hand with ``RENAME TABLE `<table>` TO `<new name>` ``, then runs `prisma db update`.
5. Upgrade to this release. If the project has migrations and a database may ever be set up from empty, plan a baseline: `prisma migration plan --from @empty --name baseline`. This release creates `prisma_signatures`, `prisma_config` and `prisma_ledger` before the project's migrations run, so an older migration that creates a table of one of those names would stop on a new database; `db migrate` takes the shortest path from the empty contract, which is the baseline.
6. Run `prisma db migrate`, or `prisma db update`, as usual.

The baseline provides no invariants. If the ref a new database is migrated to requires invariants, `db migrate` keeps to the older path, which stops on the migration that creates the table; stop and tell the user, who decides how the project's history should provide those invariants without that migration.

MySQL commits each statement that changes a table as it runs, so a first command that is interrupted part way leaves the Prisma contract space's migration part done. Until it has finished, commands that only read report `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, as they do for any contract space that is behind. Run the command again: it finishes the migration and copies no row twice.
