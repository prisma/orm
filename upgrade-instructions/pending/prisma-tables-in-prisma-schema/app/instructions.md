---
changes:
  - id: prisma-tables-move-to-prisma-schema
    summary: |
      On PostgreSQL, Prisma's own tables move from the schema `prisma_contract` to the schema `prisma`, and the `marker` table is replaced by two tables: `prisma.signatures`, which records which contract each contract space was signed with, and `prisma.config`, which holds the database's change policy and data protection policy. The first command that changes the database (`prisma db init`, `db update`, `db migrate` or `db sign`) renames the schema, moves the rows of `marker` into the two new tables, drops `marker`, and keeps everything Prisma recorded. Run one of them against each database once, with the new release, before the application on the new release reads it. After that, only the new release may change the database: a release candidate's command applies every migration again. The command stops without changing anything when the role that runs it does not own the schema and its tables or may not create in the database, when a schema named `prisma` already exists and holds anything but Prisma's own tables, such as a schema of the project's own named `prisma`, when `prisma_contract` holds anything but the release candidates' tables, when the role may not create tables in an empty `prisma`, when `prisma` holds Prisma's tables while `prisma_contract` exists too, when one of Prisma's tables is in a form this release does not bring up to date, or when another object, such as a view, depends on `marker`.
    detection:
      glob: "**/package.json"
      matches:
        - '"@prisma/orm-postgres"\s*:'
  - id: name-the-prisma-schema
    summary: |
      Anything in the project that names the schema `prisma_contract` in its own SQL or scripts must name `prisma` instead: grants in infrastructure code, scripts that drop or reset the database, monitoring queries, row-level-security setup, and tests that reset the database. Anything that names the `marker` table must name `prisma.signatures`, or `prisma.config` for the policies. A grant on `marker` is dropped with the table. Once the database is brought up to date, a role that runs a command that reads the database's policies (`prisma db migrate`, `db migrate --show`, `db update` and `db sign`) needs `SELECT` on both `prisma.signatures` and `prisma.config`; `prisma db verify` and the application's client need `SELECT` on `prisma.signatures` alone, and `prisma migration status` without access to `prisma.config` reports that it cannot read the policies and still gives its report. Migrations that have been planned are not edited.
    detection:
      glob: "**/*"
      contains:
        - "prisma_contract"
  - id: rename-a-namespace-named-prisma
    summary: |
      On PostgreSQL, the schemas `prisma` and `prisma_contract` are reserved for Prisma's own tables, so a project's contract may no longer declare a namespace with either name. `prisma migration plan`, `prisma db init` and `prisma db update` refuse such a contract with `MIGRATION.PLANNING_FAILED`, and `prisma db migrate` with `MIGRATION.CONTRACT_SPACE_VIOLATION`. The namespace, and the schema in every database, need another name.
    detection:
      glob: "**/*.prisma"
      matches:
        - 'namespace\s+prisma(_contract)?\s*\{'
---

# Prisma's own tables are in the `prisma` schema

Prisma 8 keeps a few tables of its own in your PostgreSQL database. The release candidates kept three, in a schema named `prisma_contract`:

- `marker` recorded which contract (the description of your data model that Prisma emits as `contract.json`) the database was last brought to, once for each contract space. A contract space is a set of tables with its own contract and migrations: the application's own, and one for each extension that brings tables, such as pgvector. From `8.0.0-rc.25` on, the application's row could also hold the database's policies, under its `meta` column.
- `ledger` records each migration applied.
- `contract` holds the contract of each migration.

They are now in a schema named `prisma`, and `marker` is replaced by two tables:

- `prisma.signatures` has one row for each contract space, with the columns `space`, `core_hash`, `profile_hash`, `invariants` and `signed_at`. `signed_at` is the release candidates' `updated_at`. The columns `contract_json`, `canonical_version`, `app_tag` and `meta` are gone.
- `prisma.config` has at most one row, for the whole database. Its `policies` column holds the change policy and the data protection policy, in the form a ref's `policies` declares them, with every setting filled in. No row means the default policies.

`prisma.ledger` and `prisma.contract` are unchanged.

Prisma now creates and updates these tables with migrations of its own, which it applies before anything else. You run no extra command for this, and these migrations are not listed with your own.

## `prisma-tables-move-to-prisma-schema`

### What the database needs

The first command that changes the database, `prisma db init`, `prisma db update`, `prisma db migrate` or `prisma db sign`, run with the new release, brings Prisma's tables up to date before it reads anything else. On a database a release candidate set up, it renames the schema `prisma_contract` to `prisma`. Then it copies each row of `marker` into `signatures`, copies the policies on the application's row, when it has them, into `config`, and drops `marker`. Everything Prisma recorded is kept; any other key a project wrote into `meta` is not. Renaming a schema changes only PostgreSQL's catalogue, so it is instant however large the tables are, and `marker` has only one row for each contract space.

For each database the project deploys to (development, staging, production), run the command the project already uses to change it, `prisma db migrate`, `prisma db update` or `prisma db sign`, once with the new release. Do this before the application on the new release is deployed against that database.

### Move every tool that changes the database to this release at once

Once a database has been brought up to date, a release candidate's `prisma db migrate`, or any other of its commands that change a database, does not see the records Prisma keeps in `prisma`. It creates a new, empty `prisma_contract` schema, concludes that no migration was ever applied, and applies every migration again from the beginning. Operations whose result already holds are skipped. A data migration, or raw SQL with no check that its result already holds, runs again on live data.

So every service, deploy script and continuous-integration pipeline that changes the database must move to this release together, and from then on only the new release runs migrations against it. Tell the user this before the first database is brought up to date, and list every place in the project that runs a `prisma` command against a database.

The command renames the schema first, before its own checks. So a command that the database's change policy then refuses, such as `prisma db update` on a database whose policy permits only `db migrate`, or a command the user cancels at a prompt, has still renamed the schema. This is harmless: the rename and the move change only Prisma's own tables, keep every record, and are what the next command would do anyway. The command reads the policies it checks from `prisma.config`, after the move.

Commands that only read the database do not rename anything: `prisma db verify`, `prisma migration status`, `prisma migration log`, `prisma db migrate --show` and a dry run of a command. Pointed at a database that still has `prisma_contract`, they stop with `CONTRACT.PRISMA_SPACE_BEHIND`, which says that the records Prisma keeps for itself are not up to date with the installed release of Prisma. It tells the user to run the command the project already uses to change its database: `prisma db migrate` in a project that applies migrations, `prisma db update` in one that changes its database with `db update`, or `prisma db sign` in one that only signs it. Each brings the records up to date before it does its usual work, so `prisma db migrate` also applies the pending migrations. This includes `prisma db verify --schema-only`. Run that command, then run the read again.

The application's check when the client is first used does not stop queries. On such a database it logs a warning with the same code, summary and advice, and runs the query. It logs the warning only when the application gives the client a `log`; by default the client says nothing.

### When the command stops

The command checks the following before it renames, and stops without changing anything if one of them fails.

**The role that runs it does not own the schema and its tables.** PostgreSQL lets a role rename a schema only if it has the privileges of the schema's owner and the CREATE privilege on the database. Later releases of Prisma change these tables with migrations of their own, such as one that adds a column, and this release drops `marker` after moving its rows; PostgreSQL lets a role alter or drop a table only if it has the privileges of the table's owner. So the command checks these privileges before it renames, though creating tables never needed either. If an administrator role created `prisma_contract` or its tables and the role that runs migrations only has grants on them, the command stops with `MIGRATION.PRECHECK_FAILED` and says that the role that runs it must have the privileges of the role that owns `prisma_contract`, or of the role that owns one of its tables. These queries name the owners:

```sql
SELECT nspowner::regrole FROM pg_namespace WHERE nspname = 'prisma_contract';
SELECT relname, relowner::regrole FROM pg_class WHERE relnamespace = to_regnamespace('prisma_contract') AND relkind = 'r';
```

Give the schema and its three tables to the role that runs migrations, then run the command as usual. This needs a person with the administrator role, so ask the user first:

```sql
ALTER SCHEMA "prisma_contract" OWNER TO <migrating role>;
ALTER TABLE "prisma_contract"."marker" OWNER TO <migrating role>;
ALTER TABLE "prisma_contract"."ledger" OWNER TO <migrating role>;
ALTER TABLE "prisma_contract"."contract" OWNER TO <migrating role>;
```

Running the command once as the role that owns them also works, but the schema and tables then stay owned by that role, so every later release whose migrations change Prisma's tables needs that role again. Prefer giving them to the role that runs migrations.

**The role that runs it does not have the CREATE privilege on the database.** The command stops with `MIGRATION.PRECHECK_FAILED` and says that the role that runs it must have the CREATE privilege on the database. This can happen even when the role owns `prisma_contract`. Ask the user whether to grant it, or to run the command once as a role that has it and also owns the schema and its tables. Only the rename needs it:

```sql
GRANT CREATE ON DATABASE <database> TO <migrating role>;
```

**Another object depends on `prisma_contract.marker`.** The command drops `marker` once its rows are moved, and PostgreSQL does not drop a table that a view, a function, a foreign key or another object depends on. The command stops with `MIGRATION.PRECHECK_FAILED` and changes nothing. Its message says that no object outside `prisma_contract.marker` may depend on it, then names each object with its schema, for example "In this database, those objects are view public.marker_view." A function that takes or returns `marker` rows, including an array of them, counts too. Show them to the user and ask whether to drop them; once the command has run, create each again over `prisma.signatures`, or `prisma.config` for the policies.

**Row-level security is forced on `prisma_contract.marker`.** Row-level security hides rows from a read without an error, so the copy would move only the rows the role may see and the drop would lose the rest. When it applies to the role that runs the command, which for the table's owner means it is forced, the command stops with `MIGRATION.PRECHECK_FAILED` and changes nothing. The role reaches this check only once it owns the schema and its tables, because the ownership checks run first, so it can turn forced row-level security off itself. Ask the user whether to turn it off with `ALTER TABLE "prisma_contract"."marker" NO FORCE ROW LEVEL SECURITY`, or to run the command once as a role that bypasses row-level security and also owns the schema and its tables. A role that bypasses row-level security but owns neither is stopped by the ownership checks instead.

**A schema named `prisma` already exists and holds something other than Prisma's own tables.** The project may have a schema of its own named `prisma`, for example because its contract declares a namespace `prisma`. This release keeps Prisma's own tables in `prisma` and never mixes them with a project's own objects, so the command checks, whether `prisma_contract` exists or not, that `prisma` is Prisma's. It is when its table `signatures` has the columns every release of Prisma 8 reads, `space`, `core_hash`, `profile_hash` and `invariants`, so a database a later release of Prisma 8 has already changed passes. Otherwise `prisma` may hold only Prisma's own tables, each with exactly the columns this release gives it: `signatures`, `config`, `ledger` and `contract`, and a release candidate's `marker` while its rows wait to be moved. Their indexes, constraints and the sequence behind `ledger.id` belong to them. Anything else, of any kind, counts: a table, view, sequence, function or type of the project's own, or a table with one of those names in another form. The check reads PostgreSQL's catalogue, so it finds every object whatever the role's privileges on it. When it fails, the command stops with `MIGRATION.PRECHECK_FAILED` and changes nothing, on a new database as on one a release candidate set up. Its summary names what it found, for example `Schema "prisma" holds table prisma.users and view prisma.emails, which Prisma did not create.` The explanation starts with `Schema "prisma" must hold nothing but Prisma's own tables` and ends by naming each object again, for example `In this database, those objects are table prisma.users and view prisma.emails.`

This is the project's own schema, not Prisma's records. Stop and tell the user that this release keeps Prisma's own tables in a schema named `prisma`, so the project's schema needs another name. With the user's approval, rename it:

```sql
ALTER SCHEMA "prisma" RENAME TO <other schema>;
```

Then change the project's code, grants and scripts that name it. If the project's contract declares the namespace `prisma`, follow `rename-a-namespace-named-prisma` below as well, before anything else runs against the database. Then run the command again: no schema named `prisma` exists any more, so it creates `prisma`, or renames `prisma_contract` to it on a database a release candidate set up. If the user would rather keep only some of the objects in place, move each of them to another schema instead (for example `ALTER TABLE "prisma"."<table>" SET SCHEMA <other schema>`, `ALTER FUNCTION "prisma"."<function>"(<argument types>) SET SCHEMA <other schema>` or `ALTER TYPE "prisma"."<type>" SET SCHEMA <other schema>`) and drop the rest, with the user's approval.

If the objects it names include a table named `signatures`, `config`, `marker`, `ledger` or `contract`, do not drop or change it before you know what it holds: it is in a form Prisma does not give it, so it is either the project's own table or Prisma's records from something other than this release. List the tables in each schema, as described below, and stop and ask the user.

**The role that runs it may not create tables in an empty `prisma`.** The project or its provisioning code may have created an empty `prisma` ahead of the upgrade, for example an administrator who creates every schema and grants the role that runs migrations `USAGE` and `CREATE` on it. On a new database, the command keeps Prisma's tables in such a `prisma`, and the role need not own the schema: the tables it creates are its own, which is what later releases need to change them. Without `USAGE` and `CREATE` on `prisma`, the command stops with `MIGRATION.PRECHECK_FAILED`, changes nothing, and says so. Ask the user whether to grant them, or to drop the empty schema:

```sql
GRANT USAGE, CREATE ON SCHEMA "prisma" TO <migrating role>;
-- or
DROP SCHEMA "prisma";
```

On a database a release candidate set up, the command instead drops the empty `prisma` and renames `prisma_contract` to it. Dropping a schema needs the privileges of its owner, so there the command stops, changes nothing, and says that the role must have the privileges of the role that owns `prisma`. Ask the user whether to give the empty schema to the role that runs migrations with `ALTER SCHEMA "prisma" OWNER TO <migrating role>`, or to drop it.

On a database a release candidate set up, the command drops an empty `prisma` before the rename, with a plain `DROP SCHEMA "prisma"`. Any grants and default privileges set on that empty `prisma` go with it; the renamed schema keeps the grants of `prisma_contract`. So apply changes to provisioning code that name `prisma` after the first command has run against the database, or apply them again then.

**`prisma_contract` exists and `prisma` holds Prisma's own tables too.** Prisma does not choose between the two schemas. The command stops with `MIGRATION.PRECHECK_FAILED`, changes nothing, and its explanation starts with `Schema "prisma" must be empty while schema "prisma_contract" exists.` Do not drop either schema before you know which holds the records. First list the tables in each:

```sql
SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('prisma_contract', 'prisma') AND c.relkind IN ('r', 'p', 'f', 'v', 'm') ORDER BY 1, 2;
```

This reads the catalogue, so it lists every table, partitioned table, foreign table and view whatever the role's privileges on it. Then count the rows of `marker`, `signatures` and `ledger` in each schema that has them. If the role may not read one of them, ask the user to run the count as a role that may. Stop and ask the user, because a schema that is dropped loses its rows.

**`prisma_contract` holds something other than the release candidates' tables.** The command renames `prisma_contract` to `prisma`, which holds only Prisma's own tables, so it first checks that `prisma_contract` holds nothing but the tables `marker`, `ledger` and `contract`, with their sequences (such as the one behind `ledger.id`), indexes and constraints. These three are Prisma's tables whatever columns the project added to them, such as an audit column on `ledger`: the checks of their columns accept extra columns, and the command renames `ledger` and `contract` and keeps them with those columns. `marker` is different, as the next paragraph says. A view, table, function or other object the project put there, such as a report over `prisma_contract.ledger`, stops the command with `MIGRATION.PRECHECK_FAILED` before anything changes. Its summary names each object, for example `Schema "prisma_contract" holds view prisma_contract.migrations_by_space, which Prisma did not create.` Show them to the user and ask whether to move each to a schema of the project's own, for example `ALTER VIEW "prisma_contract"."migrations_by_space" SET SCHEMA <other schema>`, or to drop it. A view moved that way still reads Prisma's tables after the rename, since PostgreSQL follows the table, not its name. Never drop or move `marker`, `ledger` or `contract` to get past this check: they hold Prisma's records, and the check never names them.

**The project added a column to `prisma_contract.marker`.** The command copies the rows of `marker` into `signatures` and `config`, which keep only some of its columns, and then drops it, so the data in a column the project added would be lost. So before anything changes, the command checks that `marker` has no columns but the release candidates' (`space`, `core_hash`, `profile_hash`, `contract_json`, `canonical_version`, `updated_at`, `app_tag`, `meta` and `invariants`), and stops with `MIGRATION.PRECHECK_FAILED` otherwise. Its summary names each added column, for example `Table "prisma_contract"."marker" has column note, which Prisma did not create and does not keep.` Show it to the user and ask where its data should go. Copy it to a table of the project's own, for example `CREATE TABLE <table> AS SELECT "space", <column> FROM "prisma_contract"."marker"`, then drop the column with `ALTER TABLE "prisma_contract"."marker" DROP COLUMN <column>`, and run the command again. Drop the column only once the user has agreed, since dropping it loses its data.

For the checks that name objects they found, the command's summary names them, as above. Every check points to these instructions. For every other check, the command's summary is `The records Prisma keeps for itself in this database could not be brought up to date`, and its explanation is the check that failed.

**A table in `prisma_contract` is in a form from before the release candidates.** Prisma checks the columns of each of its tables. A database set up by a `0.x` release can have tables in an older form, and those forms are not migrated. The command stops with an error that names the table and the column it expected. Stop and tell the user. Prisma's tables in such a database cannot be kept, but the application's own tables can. First list everything in `prisma_contract` and show it to the user:

```sql
SELECT pg_describe_object(classid, objid, objsubid) FROM pg_depend
WHERE refclassid = 'pg_namespace'::regclass AND refobjid = to_regnamespace('prisma_contract') AND deptype = 'n';
```

The list also shows `sequence prisma_contract.ledger_id_seq`, which belongs to the `ledger` table and is dropped with it. If it holds anything other than Prisma's tables `marker`, `ledger` and `contract` and that sequence, ask the user whether to move each such object to another schema or drop it, and do neither without their approval. Then, after a backup and with the user's approval, drop Prisma's tables and the schema without `CASCADE`:

```sql
DROP TABLE IF EXISTS "prisma_contract"."marker", "prisma_contract"."ledger", "prisma_contract"."contract";
DROP SCHEMA "prisma_contract";
```

Without `CASCADE`, PostgreSQL refuses and names the object when something outside the schema, such as a view, a foreign key or a function, depends on one of these tables, or when the schema still holds something else. Show that error to the user and ask what to do; do not add `CASCADE`, which drops those objects too. Then run `prisma db sign`, which checks that the database matches the contract and records it in a new `prisma.signatures`. The history of applied migrations in the old `ledger` is lost. No release before the release candidates recorded policies, so the database keeps the default policies it had.

**A table in `prisma` is not in the form this release creates.** Prisma reads and writes its tables only in the form it creates. A table of one of its names in `prisma` in another form is named by the check that `prisma` holds only Prisma's own tables, described above: for example the project keeps a table of its own named `signatures`, `config`, `marker`, `ledger` or `contract` in a schema of its own named `prisma`. Stop and tell the user. Do not drop or change the table without asking. If it is the project's own table, it can be moved to another schema with `ALTER TABLE "prisma"."<table>" SET SCHEMA <other schema>`, after which the command can run again; the project's code that names it must then name the other schema.

### After the database is brought up to date

A release candidate's application pointed at the database finds no contract signature in `prisma_contract` and keeps running, so instances of the old application that run during a deploy keep working. It logs a warning about the missing signature only when the application gives its client a `log`.

A release candidate's command-line tool must not be used against the database again. As the section on moving every tool at once says, it creates a new `prisma_contract` schema beside `prisma`, writes its records there, and applies every migration again; the new release neither reads those records nor reports them. Its `prisma db verify` reports that the database is not signed and suggests `prisma db sign`, which would also write into a new `prisma_contract`.

If a release candidate's tool may have run against the database after it was brought up to date, check whether a `prisma_contract` schema exists again:

```sql
SELECT count(*) FROM pg_namespace WHERE nspname = 'prisma_contract';
```

If it does, the older tool ran migrations against the database from the beginning. List what it recorded:

```sql
SELECT space, migration_name, destination_core_hash FROM prisma_contract.ledger ORDER BY id;
```

Compare each row with `prisma.ledger` by space and `destination_core_hash`, not by migration name. A database first set up by `prisma db init` has a ledger row with an empty `migration_name` for the contract `db init` reached, so a migration that leads to the same contract has a name only in `prisma_contract`.

- A row whose destination is also a destination in `prisma.ledger` for the same space is a migration the older tool ran again. Its operations whose result already held were skipped, but its data migrations, and raw SQL with no such check, ran a second time.
- A row whose destination is not in `prisma.ledger` is a migration only the older tool applied, and it is not in the new release's history.

Stop and tell the user what you found before dropping anything.

## `name-the-prisma-schema`

PostgreSQL keeps grants when a schema is renamed, so roles that were granted privileges on the schema `prisma_contract` or on its `ledger` and `contract` tables keep them. Grants on `prisma_contract.marker` do not carry over: the table is dropped once its rows are moved, and `prisma.signatures` and `prisma.config` are new tables, which only their owner and superusers may read, unless default privileges for the role that runs the command (`ALTER DEFAULT PRIVILEGES`) grant more. Anything that names the schema or the `marker` table in its own text still names the old one.

Search the project for `prisma_contract`, outside `node_modules` and build output. Look in particular at:

- SQL files the project runs itself.
- Migrations: do not edit a migration that has been planned. Its hash covers its SQL, so an edited migration fails to load with `MIGRATION.HASH_MISMATCH`. A migration that names `prisma_contract` and has already been applied to every database needs no change. If one will still run on a database that has not applied it, stop and tell the user: from this release it fails there, because the schema it names no longer exists, and the user decides how to replace it.
- Scripts that drop or reset the database, such as a `drop-db` or `reset` script, and test helpers that reset the database between tests.
- Infrastructure code that grants privileges, such as Terraform, Pulumi, Helm charts or SQL run by a provisioning step.
- Monitoring and alerting queries.
- Row-level-security setup.

Replace `prisma_contract` with `prisma` in each of these, except planned migrations, which stay as they are. `prisma` needs no quotes in SQL. Where one of them names the `marker` table, name the table that now holds what it uses:

- The contract a space was signed with, its hashes and its invariants: `prisma.signatures`, which has the columns `space`, `core_hash`, `profile_hash`, `invariants` and `signed_at`. Use `signed_at` where it used `updated_at`. The columns `contract_json`, `canonical_version`, `app_tag` and `meta` are gone, and nothing replaces the first three.
- The change policy and the data protection policy, which it read from `meta` on the application's row (`meta -> 'policies'`): the `policies` column of `prisma.config`, which has at most one row. No row means the default policies.

The application's role reads `prisma.signatures` when the client is first used, to check which contract the database was signed with. It does not read `prisma.config`. Without `SELECT` on `prisma.signatures`, that check cannot read which contract the database was signed with, and queries still run. When the application gives its client a `log`, it logs a warning: `CONTRACT.SIGNATURE_MISSING` ("Contract signature not found in database"), because Prisma looks for the table in `information_schema.tables`, which lists only tables the role has a privilege on. A client created with `verifyContractSignature: false` makes no such check.

A role that runs Prisma's commands may read more. `prisma db migrate`, `db migrate --show`, `db update` and `db sign` read the policies from `prisma.config`, so a role that runs them needs `SELECT` on `prisma.signatures` and on `prisma.config`. Without `SELECT` on `prisma.config`, the command stops with `CONTRACT.DATABASE_POLICIES_READ_FAILED` and names `prisma.config`; it never reads the default policies in their place. It stops the same way when row-level security applies to the role on `prisma.config`, because a row that row-level security hides cannot be told apart from no row. `prisma migration status` reports the same code as a warning and still gives its report. `prisma db verify` does not read the policies, so it needs `SELECT` on `prisma.signatures` only.

A role that owns these tables needs no grant. The role that ran the first command of this release against the database owns `prisma.signatures` and `prisma.config`, so an application that connects as that role, as a default Supabase project does with `postgres`, needs nothing. Only an application that connects as another role needs the grant.

For example, for the application's role, `app`:

```sql
-- Before
GRANT USAGE ON SCHEMA prisma_contract TO app;
GRANT SELECT ON prisma_contract.marker TO app;

-- After
GRANT USAGE ON SCHEMA prisma TO app;
GRANT SELECT ON prisma.signatures TO app;
```

Apply a change like this to each database after the first command of the new release has run against it: before that, `prisma` and its new tables do not exist, and the grants on the schema `prisma_contract` carry over in the rename anyway. The grant on `signatures` is needed from the moment that command has run, so apply it right after it, before the application on the new release is deployed. Do not make provisioning code create `prisma` ahead of the upgrade to make such a grant succeed; the command drops an empty `prisma` before the rename, with its grants.

A script that drops Prisma's tables to reset a database should drop `prisma`. If it also runs against databases that have not been brought up to date yet, keep a second statement that drops `prisma_contract`:

```ts
await client.query('DROP SCHEMA IF EXISTS prisma CASCADE');
await client.query('DROP SCHEMA IF EXISTS prisma_contract CASCADE');
```

A test that creates Prisma's tables by hand must create them in `prisma`.

Prisma Studio reads the `ledger` and `contract` tables for its Migrations view. Studio 0.37.0 is the first version that reads them from `prisma`: versions before 0.36.0 read them from `prisma_contract`, and 0.36.0 reads them from `_prisma`, a schema no release of Prisma uses. So once the database has been brought up to date, the Migrations view of an earlier Studio is empty. Where the project depends on `@prisma/studio-core`, upgrade it to 0.37.0 or later. If the user runs Studio some other way, tell them an empty Migrations view means their Studio is older than 0.37.0, and that the records are still in `prisma.ledger` and `prisma.contract`.

## `rename-a-namespace-named-prisma`

On PostgreSQL, each namespace of the project's contract is a schema in the database. The schemas `prisma` and `prisma_contract` are reserved for Prisma's own tables: this release keeps them in `prisma`, and the release candidates kept them in `prisma_contract`. So the project's contract may not declare a namespace whose schema has either name. `prisma migration plan`, `prisma db init` and `prisma db update` refuse such a contract with `MIGRATION.PLANNING_FAILED`, and `prisma db migrate` refuses a migration that leads to one with `MIGRATION.CONTRACT_SPACE_VIOLATION`. Both say, for example, `Namespace "prisma" of this contract is the schema "prisma", which is reserved for Prisma's own tables.` Neither changes the database. `prisma contract emit` does not refuse the contract.

Look in the contract source for a namespace named `prisma` or `prisma_contract`: `namespace prisma {` in a `.prisma` file, or, for a TypeScript contract, a namespace with either id in the emitted `contract.json` under `storage.namespaces`. If there is none, nothing needs to change.

If there is one, stop and tell the user that the namespace and the schema need another name, and ask which. Then, with the user's approval:

1. In each database that has the schema, rename it, before the first command of this release runs against that database: that command brings Prisma's own tables up to date first and stops while the project's schema is named `prisma`.

   ```sql
   ALTER SCHEMA "prisma" RENAME TO <new name>;
   ```

2. Rename the namespace in the contract source, change every place in the project that names the schema, and run `prisma contract emit`.
3. A project that changes its databases with `prisma db update` then runs it as usual: it reads each database as it is.

A project that applies migrations needs the user's decision before step 1. Its planned migrations create the schema `prisma` and the project's tables in it, and a planned migration is not edited. On a new database, this release creates Prisma's own tables in `prisma` before it applies the project's migrations, so those migrations cannot run there as they are. On an existing database, the records of applied migrations name the old contract, whose namespace is `prisma`. Tell the user both, and do not edit, delete or plan migrations until they decide how to proceed.

