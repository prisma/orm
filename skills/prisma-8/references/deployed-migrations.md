# Prisma 8 — Deployed Migrations

> **A deploy compares contracts, not files. Change a deployed migration only in ways that leave every database that ran it where it is.**

This reference covers what to do once a migration has reached a deployed database: a deploy that refuses because someone changed the database by hand, and a migration on `main` whose result has to change. Authoring migrations is `references/migrations.md`; what a deploy will run, and merging `main` into a branch, is `references/migration-review.md`.

With `prisma6Schema` as the contract source, run only `contract emit` and `db sign`, never `db init` or `db update`: Prisma 6 owns the database, so change it with that one.

## When to Use

- `db migrate` on a deployed database fails with `MIGRATION.PRECHECK_FAILED` because a column or index the migration creates is already there in another form, or with `MIGRATION.SCHEMA_VERIFY_FAILED` because a table it creates was already there.
- Someone changed a deployed database by hand, or another tool did, and the next deploy refuses.
- A column, table or stored value that a migration on `main` created has to be different.
- Someone proposes editing a migration that is already on `main`.
- A database has applied a migration that must not run, or stops, on another database that still has to run it. An error or the upgrade instructions of a release can send you here.

## When Not to Use

- The database's signature names a contract outside the migration graph (`MIGRATION.SIGNATURE_NOT_IN_GRAPH`) → `references/migrations.md` § *Workflow — A database whose contract signature is not in the migration graph*.
- A migration failed part way on MySQL or MongoDB → `references/migrations.md` § *Workflow — Recover from a partially-applied migration* first, then come back here.
- A database with no contract signature that is already ahead of the migrations → `references/migrations.md` § *Common Pitfalls*, "Replaying migrations onto a database that is already ahead".
- `main` moved while your branch has a migration → `references/migration-review.md` § *Workflow — bring `main` into your branch*.

## Key Concepts

- **A deploy compares contracts, not files.** `db migrate` reads the contract the database's signature records and follows the migration graph (contract hashes joined by migrations) from there to the target. It does not run again a migration the database has passed, and for your app's migrations it does not compare the ledger (the database's record of the migrations it ran) with the files on disk: the ledger is read only to explain `MIGRATION.SIGNATURE_NOT_IN_GRAPH` and to mark migrations `applied` in `migration status`. So an edit to a migration never reaches a database that has passed it.
- **The change policy decides whether a database needs a new migration** ([ADR 307](https://github.com/prisma/orm/blob/main/docs/architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)). A database whose change policy is `migrate` only, as production's should be, changes only through migrations, so to change what a migration it passed did, add a new migration. A database whose policy includes `reconcile`, shared or not, can be changed without one: `db update` moves it to any contract the graph has, so its having run a migration does not stop you changing the migration. This holds for the schema only: `db update` runs no data transform of a migration, so rows that need another value need a new migration. `prisma migration status --db <url>` shows a database's change policy (`change policy`; `policies` in `--json`). Without a connection, `prisma migration ref policy show <ref>` shows what the team declared for the databases that ref's deploys reach; when the ref declares nothing, treat those databases as `migrate` only.
- **Whether a database has passed a migration.** `prisma migration status --db <url>` shows the contract the database is at. A database at the migration's end contract, or at a contract after it, has passed it. `prisma migration log --db <url>` lists the migrations the database ran, but a database that `db sign` or `db update` moved has passed migrations its ledger does not name, so go by the contract. Without a connection, treat every migration on `main` as passed by every database a deploy reaches, and say so to the user.
- **Two kinds of edit.**
  - **A repair** keeps the migration's end contract, and leaves a database that ran the old version with the same schema, and needs no data change that such a database would also need. It changes only how a database at the migration's start reaches its end, so it is safe whichever databases ran the old version: they are already at that end, with that schema. `migration status` on such a database then shows the edited migration as neither applied nor pending, because the ledger names the old version's hash; that is expected.
  - **Any other edit** changes what a database that ran the migration ends with, and that database never gets it. If the end contract changes and no later migration starts at the old one, a database at the old end contract drops out of the graph (`MIGRATION.SIGNATURE_NOT_IN_GRAPH`). If later migrations start at the old end contract, a new database can no longer reach them. Make such an edit only when no `migrate`-only database has passed the migration, and bring the `reconcile` databases that passed it along with `prisma db update`. That changes only their schema, so if the edit is to a data transform, their rows keep the old values. Otherwise add a new migration.

## Workflow — A deploy refused because the database already has part of a migration

This is a one-safe-path case, so the steps are fixed: done in another order, they record a migration that never ran or lose the data made by hand.

The runner skips an operation whose result already holds. So when what was made by hand matches the migration, or only adds objects the contract does not declare, the deploy skips those operations and succeeds, and nothing needs repair. Otherwise the refusal comes in one of two forms:

- `MIGRATION.PRECHECK_FAILED`: a column or index the migration creates is already there with another definition, such as another type. The `why` names it, for example `the database already has index "Item_state_idx"`.
- `MIGRATION.SCHEMA_VERIFY_FAILED`: a table the migration creates was already there. Creating a table checks only that the table exists, so the runner skipped it, and the check after the run found columns missing or different. On Postgres and SQLite the run rolled back, so if `prisma db schema --db <url>` still shows the table, it was there before the run.

On Postgres and SQLite the failed run rolled back, so the database is still at the contract it records and has not run the migration. Below, `<ref>` is the ref your deploy goes to, and `<url>` is the connection string of the database that refused.

1. **Find out what the database really has, without changing it.** Check out the commit the deploy ran, then:
   - `prisma db schema --db <url>` prints the live schema.
   - `prisma db verify --schema-only --strict --db <url>` lists what differs from the emitted contract, extras included. Without `--strict`, extra tables, columns and indexes don't count. `--schema-only` leaves out the signature check, which would only report that the database records an older contract. The emitted contract is where the deploy ends: when the deploy runs several migrations, it includes what the ones after the refused migration do.
   - `prisma migration show <migration dir>` lists what the refused migration's operations do.

   Compare the live schema with what `migration show` lists, object by object.
2. **Don't make the database fit by hand, and don't record the migration as run without running it.**
   - A change by hand is what caused the refusal. It is in no migration, so no other database gets it, and dropping what is there so the migration can create it can lose data.
   - `db sign` records a contract without running the migrations that lead there. It refuses when the schema does not satisfy the contract. When the schema does satisfy it, `db sign` succeeds and the migration's data transforms never run.
   - `contract infer` writes the contract from this database, which throws away what the migration was meant to do.
3. **Decide whether a repair can fix it.** The change in step 4 is a repair (*Key Concepts*, "Two kinds of edit"), so it is safe even when staging or production ran the old version. Stop here and tell the user when it cannot be a repair: when fitting this database would need a data change that a database which ran the old version would also need, or a change to objects the contract does not declare. A data change only this database needs, such as filling rows before `setNotNull` in step 4.4, is part of a repair: a database that ran the old version has no such rows. Say what this database has that the migration does not expect; the decision belongs to whoever owns the database.
4. **Change the refused migration so that it runs both on this database and on a new one.**
   1. Switch to a new branch from `main`; the commit you checked out in step 1 was only for looking.
   2. Keep the contract it ends at. Don't change the contract source for this repair, so the ref and any later migration that starts there stay valid.
   3. Keep it working on a new database: it must still build one from its starting contract. Don't write it for this database alone.
   4. Where the database has an object in another form, start with an operation whose result is what the database has, then add operations that change it to what the contract wants. The first is skipped on this database and runs on a new one; the others run on both. The column methods below are Postgres's; on SQLite, which has none of them, change a column in another form with `this.recreateTable`.
      - A column: the migration adds `email` of type `text`, and production already has `email varchar(255)`. Change the migration's `this.addColumn` to create `email` with production's type, as a column that takes NULL, and with the default the original `addColumn` gave it: on another database that has rows and lacks the column, that default is what fills them, and a later `setDefault` does not fill rows already added. If that default does not fit production's type, stop and tell the user. Its check compares the type, and NOT NULL only when the column you write is required, so a nullable `addColumn` is skipped on production whatever its null setting; written as required without a default, it would fail on any other database that has rows and lacks the column. Its check does not compare the default either, so production keeps its own until the operations after it. Then add `this.alterColumnType` to `text`, with `operationClass: 'widening'`, since every `varchar` value fits in `text`; `this.setNotNull` if the contract's column is required (after a `dataTransform` that fills the rows holding NULL), or `this.dropNotNull` if the contract's takes NULL (it is skipped where the column already does); and `this.setDefault` or `this.dropDefault` for the contract's default.
      - A table: production already has the table with other columns. Keep `this.createTable`, with the columns production has that the contract declares, in production's form; it is skipped on production. Then add `this.addColumn` for each column the contract declares that production lacks, and `this.alterColumnType`, `this.setNotNull`, `this.dropNotNull`, `this.setDefault` or `this.dropDefault` for each column whose type, null setting or default differs. Leave alone columns the contract does not declare: they hold data, and the check after the run accepts them.
      - A required column the table lacks, when the table has rows: adding it as required fails on those rows. Add it as nullable, fill it with a `dataTransform`, then `this.setNotNull` (`references/migrations.md` § *Data changes go in a data transform*).
      - An index in another form: this skill has no tested repair for it (*What Prisma 8 doesn't do yet*). Stop and tell the user.
   5. Where no operation expresses a step, use a `rawSql` step with its own precheck and postcheck (`references/migrations.md` § *Workflow — Author a migration by hand*).
   6. Keep the data already there. Changes to rows go in a `dataTransform`. If anything holding data would have to be dropped, ask the user first.
   7. Run `node <migration dir>/migration.ts`.
5. **Check before pushing.**
   - `prisma db migrate --dry-run --to <ref> --db <url>` shows the route the deploy will take on that database, and changes nothing. It does not run the migration's checks, so it cannot show that the changed migration runs there.
   - Rehearse on an empty scratch database you create for this, for example with `createdb <name>` on your local Postgres server. Bring it to the refused migration's start, make there by hand the objects `db schema` showed on the refused database (allowed on a scratch database), then run the changed migration:

     ```bash
     prisma db migrate --db <scratch url> --to <migration dir>^
     # recreate the hand-made objects on the scratch database
     prisma db migrate --db <scratch url> --to <migration dir>
     ```

     `<migration dir>^` names the contract the migration starts from. Then, on a second empty scratch database, `prisma db migrate --db <scratch url>` checks that a new database still builds. If a scratch database is refused because no migration starts at the empty contract (a project adopted with `db sign` and no baseline migration), skip these checks. Drop the scratch databases when you are done.
   - The rehearsal does not have the refused database's data. The deploy's check after the run, the one that raises `MIGRATION.SCHEMA_VERIFY_FAILED`, is what confirms the migration fits it, apart from extra objects, which that check accepts.
6. Databases that ran the old version need nothing: they are already at the contract the migration ends at, which step 4.2 kept.
7. Commit on the branch from step 4.1, and open a pull request, as the team ships changes to `main`. When it merges, the deploy runs the changed migration, then checks the database's schema against the contract.

## Workflow — Change what a deployed migration did

This is a one-safe-path case, so the steps are fixed: a change made any other way never reaches the databases that ran the migration.

Use it when a column, table or stored value that a migration on `main` created has to be different, and a `migrate`-only database has passed that migration, or you cannot tell (*Key Concepts*). Leave its files as they are and add a new migration.

1. Change the contract source and run `prisma contract emit`. If only rows change, the contract stays as it is.
2. Plan from the contract the deploy's ref names: `prisma migration plan --from <ref> --name <name>`. When several refs deploy the migration (`staging` and `production`, say) and name different contracts, plan from the one furthest along, the ref the team deploys first; the others reach the new migration later through the migrations already between them, when the team promotes them with `prisma migration ref set <next> <ref>`, which also carries the ids that ref requires. That is the contract the deployed database is at, if its last deploy succeeded; `prisma migration status --to <ref> --db <url>` shows whether it is. The plan holds only this change. When only rows change, `migration plan` finds no changes: run `prisma migration new --from <ref> --name <name>` instead. That migration starts and ends at the same contract, so it must have a data step (step 3).
3. To give existing rows new values, add a data transform to the new migration (`references/migrations.md` § *Data changes go in a data transform*).
   - On SQLite the `dataTransform` takes no `invariantId`. With a contract change, write it without one and skip `migration ref invariant add` below, but still do step 4: the transform runs because the deploy's route goes through the new migration.
   - MySQL has no `dataTransform`: tell the user. With a contract change, if they choose a `rawSql` step instead, record that choice beside the step; it runs because the deploy's route goes through the new migration.
   - When only rows change on SQLite or MySQL, write a `rawSql` step instead. Such a migration runs only when it provides an invariant the ref requires, and there only a `rawSql` step can carry the `invariantId`. Add `rawSql` to the import from `@prisma/orm-sqlite/migration` (or `orm-mysql`, `orm-mariadb`), declare `left` above the class and put the step in `operations`. Then run the file and add the id to the refs, as the next item says for PostgreSQL:

     ```ts
     const left = `EXISTS (SELECT 1 FROM "User" WHERE "plan" IS NULL)`;

     rawSql({
       id: 'backfill-user-plan',
       label: 'Fill User.plan',
       operationClass: 'data',
       invariantId: 'user-plan-filled',
       target: { id: 'sqlite' }, // or 'mysql', 'mariadb'
       precheck: [{ description: 'a row needs a plan', sql: `SELECT ${left}` }],
       execute: [{ description: 'fill it', sql: `UPDATE "User" SET "plan" = 'free' WHERE "plan" IS NULL` }],
       postcheck: [{ description: 'no row needs a plan', sql: `SELECT NOT ${left}` }],
     }),
     ```

     On MySQL and MariaDB, the two lines with names are:

     ```ts
     const left = `EXISTS (SELECT 1 FROM \`User\` WHERE \`plan\` IS NULL)`;
       execute: [{ description: 'fill it', sql: `UPDATE \`User\` SET \`plan\` = 'free' WHERE \`plan\` IS NULL` }],
     ```

     Quote every table and column name with backticks. MySQL reads `"plan"` as a text and not as the column, so the check would find no row, and the deploy would skip the step, record its `invariantId` and never run it again.
   - On Postgres and MongoDB, give the transform an `invariantId`: a name you choose for this data change. A ref lists in its `invariants` the data changes its database must have had, and a deploy to the ref takes a route that runs each one the database has not had. On Postgres, with `db` built at the top of `migration.ts` as `const { sql: db } = postgres({ contract: contractFromJson<End>(endContract) });` (`references/migrations.md` § *Workflow — Fill a placeholder* shows the imports):

     ```ts
     this.dataTransform(this.endContract, 'backfill-user-plan', {
       invariantId: 'user-plan-filled',
       check: () => db.public.user.select('id').where((f, fns) => fns.eq(f.plan, null)).limit(1),
       run: () => db.public.user.update({ plan: 'free' }).where((f, fns) => fns.eq(f.plan, null)),
     }),
     ```

     Run `node <migration dir>/migration.ts`, then add the id to each ref you will point at the new migration in step 4 (each ref that names the contract you planned from): `prisma migration ref invariant add <ref> <invariantId>` for each. Don't add it to a ref you leave where it is: when the contract changes, the migration that provides the id leads away from that ref's contract, and a deploy to the ref refuses with `MIGRATION.NO_INVARIANT_PATH` (`references/migration-model.md`). A team that promotes one ref to the next later, with `prisma migration ref set <next> <ref>`, gets the contract and the id together. `references/migrations.md` § *Workflow — Author a migration by hand* puts such an id on a new ref without policies, for a change you apply yourself; here the deploys must run it, so the id goes on their refs.
4. Point each ref that names the contract you planned from at the new migration: `prisma migration ref set <ref> <migration dir>` for each. Do this whether or not the change has a data transform; a ref you don't move keeps deploying the old contract. Don't point a ref that names another contract at it: its database may have no route to it, or a route that skips a data change it requires. Promote such a ref as step 2 says.
5. Check the route: `prisma db migrate --dry-run --to <ref> --db <url>` on a database the deploy reaches, if you may connect to it, shows that the deploy runs the new migration, and changes nothing.
6. Bring your development database along with `prisma db migrate`. If it refuses, because `db update` moved it to a contract no migration ends at, use `prisma db update`.
7. Make the change on a new branch from `main`, commit, and open a pull request.

## Workflow — Go around a migration that a database has applied

Use it when a database has applied a migration, and another database still has to run it, where it does harm or stops. Leave the files of the old migration as they are: they are the record of what ran, and an edit never reaches the database that ran it. If no database has applied the migration, correct its `migration.ts` and run the file instead.

Don't run `db migrate` on the other database before step 4 shows the new route: a migration that writes wrong values does so without an error. Below, `<old>` is the folder of the old migration, `<url>` the connection string of the other database, and `<ref>` the ref your deploy goes to. If your deploy uses no ref, leave out `--to <ref>`.

1. **Decide whether an ordinary new migration is enough.** If it can correct afterwards what the old one does, let the old one run, and follow *Workflow — Change what a deployed migration did* instead of the steps below. It isn't enough if the old migration stops on the other database, does harm there that can't be undone, such as changing or deleting documents that nobody can tell apart afterwards, or a migration between the two depends on what the old one did wrongly.
2. **Plan a new migration from the contract where the old one starts to the newest one:** `prisma migration plan --from <old>^ --name <name>`. If the old migration is the first one, use `--from @empty`. If `<ref>` names an earlier contract than the newest one, add `--to <ref>`. A database that is at an earlier contract gets there through the migrations before the old one. If the plan finds no changes, because the old migration changes only data, run `prisma migration new --from <old>^ --name <name>`. `migration new` has no `--to`: it always ends at the newest contract. So if `<ref>` names an earlier contract, and this step or step 5 needs `migration new`, stop there and ask the user, for example whether the ref can move to the newest contract first. The questions that the plan asks about data are those of the skipped migrations, so answer them the same way.
3. **Copy the data steps by hand** into the `migration.ts` of the new migration. The new migration skips the old one and every migration after it, up to the contract where the new one ends, and `migration plan` writes only schema changes and doesn't warn about a missing data step. Read the `migration.ts` of each skipped migration. Copy each data step, and each other operation that somebody wrote by hand, that the other database still needs: the wrong one in its right form, the others as they are, each with its `invariantId`. If one of them needs a collection, field or index that the skipped migrations create and drop again, copy those operations, too, because the plan has neither. Add what they use to the imports. Keep their place before or after the schema changes as it was in the old files. Give each data step a `check`, and let the filter of its `run` leave out documents that are changed already, so that both are safe on a database where the old migration stopped part way (the form is in `references/migrations.md` § *Workflow — Fill a placeholder*). If the old migration stopped on the other database after it dropped `a` and renamed `b` to `a`, a `dropCollection('a')` in the new one, copied or written by `migration plan`, would delete the documents of `b`. So the collection first has to be renamed back in each database where the old migration stopped like that, but never in one that has finished it, with `db.a.renameCollection('b')` in `mongosh`: ask the user before you do it. Before that, stop the application's writes to both, and keep them stopped until the run has finished and the documents that you set aside are copied back, because MongoDB makes a collection again for a write to its old name. If the old migration has made further renames since, such as `c` to `b`, undo those first, the last one first. If `b` exists again for another reason, as when the application has written to it, don't drop it: first rename it to an unused name, and ask the user which of its documents to copy into `a`, or the name that a later migration of that run gave it, once the run has finished. Before you copy them, make the changes in them that this migration and the later ones of that run made to documents, because no run makes them again. The renamed collection stays until you drop it, but `prisma db update` would drop it, so don't run that before the user has what they need of it. Keep the drop in the new migration, because databases that never ran the old one still need it; where `a` is missing, it does nothing. If the old migration created `a` anew, there is nothing to rename back: stop and ask the user. Then run `node <new migration>/migration.ts`.
4. **Look at the route before anybody runs it:** `prisma db migrate --dry-run --to <ref> --db <url>`, with the same `--to` as the real run. It has to list the new migration, and not the old one. If it lists neither, and the new migration starts and ends at the same contract, it runs only for a ref that requires an invariant it provides. The id of a data step you copied isn't enough, because the old migration provides it, too, and would run. So let the ref require a new `invariantId`, as the second point of step 5 says, and do the dry run again before you go on. `prisma migration check` can't tell you this. If the route is right, commit the new migration, and run `db migrate` with this `--to` on each database, also on those that have applied the old migration. These run only what comes after it, as their own dry run shows, and they keep the wrong data that the old one left. Tell the user. A correction goes in another new migration, which the other database runs, too: first query that database with the filter of the correction's `run`, and if it finds documents there, ask the user before you write it.
5. **Only if the dry run still lists the old migration,** find out why. `db migrate` takes a route that provides each invariant which the ref requires and the database lacks. Among these it takes the one with the fewest migrations, and if two have equally many, the older one.
   - The ref requires an invariant that a skipped migration provides and the new one doesn't. `migrations/app/refs/<ref>.json` lists the ids that the ref requires, and `prisma migration status` shows behind each migration the ids that it provides. Go back to step 3, and copy that data step with its `invariantId`.
   - Otherwise both routes are equally long, for example because the old migration is the last one. Then the ref has to require something that only the new route provides:
     1. If your deploy uses no ref, first make one that declares no policies (`prisma migration ref set <ref> <new migration>`), and add the ids of the skipped migrations' data steps to it (`prisma migration ref invariant add <ref> <invariantId>`).
     2. Add a second data step to the new migration, with a name of its own and a new `invariantId`. The new id is what decides the route. The step only repeats the right change of step 3, so it finds nothing left to do. Don't correct the old migration's wrong data here: the other database runs this step, too, and a correction could change values that are right there. The dry run doesn't show that.
     3. If the new migration starts and ends at different contracts, a database that has applied the old one can't run it, and lacks the new invariant. So write a second migration for it, `prisma migration new --from <ref> --name <name>`, with one data step that has the same new `invariantId`, and run its `migration.ts`. The step corrects the old migration's wrong data. If nobody can tell that data apart, it repeats the right change instead. Every database that is at this contract and lacks the new id runs it, also one that `prisma db update` brought there without the old migration. So first query each such database with the filter of the correction's `run`. If that finds documents where the old migration never ran, leave the correction out, and ask the user.

        If the new migration starts and ends at the same contract, all databases run it, and you need no second one. A correction then has to stand in the new migration itself. First query the other database in the same way. If that finds documents, leave the correction out, and ask the user.
     4. Run the new migration's `migration.ts` again, and then `prisma migration ref invariant add <ref> <invariantId>` with the new id.
     5. **From now on, run each `db migrate` with `--to <ref>`,** on a new database, too, and point the ref at each later migration before you deploy it (`prisma migration ref set <ref> <migration dir>`, which keeps the ids that it requires). Without `--to <ref>`, or with the hash of a contract, as some messages of Prisma suggest, a database that has not passed the old migration still runs it. If the old migration changes only data, such a database runs neither of the two, and lacks the right change. Tell the user this.
     6. Do step 4 again, on the other database and on one that has applied the old migration. Commit all new migrations and the ref together.
6. **If the dry run still lists the old migration, stop.** Tell the user what it would do on that database, and don't run `db migrate` there.

**A migration of an extension,** in `migrations/<extension id>/`, can't be changed or gone around in your project. Don't run `db migrate`, `db update` or `db init` on the other database: all three run the extensions' migrations, too. Ask the extension's author for a release with a migration that goes around the old one. Install that release, run `prisma contract emit`, which adds the new migration to your project, and do the dry run of step 4. If it still lists the old migration, stop, and tell the author.

## Common Pitfalls

1. **Editing a migration on `main` to change its result.** A database that passed it never gets the edit. Add a new migration.
2. **Deciding from `migration log` alone.** A database that `db sign` or `db update` moved has passed migrations its ledger does not name. Go by the contract `migration status` shows.
3. **Getting a refused deploy through with `db sign`.** It records the migration as run, and its data transforms never run.
4. **Treating staging like production.** A database whose change policy includes `reconcile` needs no new migration for a change of the schema; `db update` brings it to a contract of the new graph. `db update` runs no data transforms, so add a new migration when existing rows need new values.

## What Prisma 8 doesn't do yet

- **Running a changed migration's checks against the database that refused it.** `db migrate --dry-run` plans the route and runs no checks, so only the deploy tests a repair against that database's real state. Workaround: the rehearsal in step 5 on a scratch database with the hand-made objects recreated. If you need a check that runs against the real database, file a feature request via `references/feedback.md`.
- **Repairing an index made by hand in another form.** No tested sequence of operations creates the index in production's form and then in the contract's form inside one migration. Workaround: tell the user; whoever owns the database decides, with the user's agreement when the index backs a constraint. File a feature request via `references/feedback.md`.
- **Data transforms on MySQL.** MySQL has no `dataTransform`. Workaround: a `rawSql` step, if the user chooses it, with that choice recorded beside the step. File a feature request via `references/feedback.md`.

## Checklist

- [ ] Read the change policy and the contract of each database the deploy reaches, or treated every migration on `main` as passed and said so.
- [ ] For a refused deploy: kept the migration's end contract, made no change by hand on the refused database, did not `db sign` it, rehearsed on a scratch database, and branched from `main`.
- [ ] For a migration that must not run on another database: left its files as they are, copied each data step that is still needed, and saw the new route in `db migrate --dry-run` with the `--to` of the real run.
- [ ] For a change to a deployed migration: added a new migration from the deploy's ref, put each `invariantId` on the refs pointed at the new migration, and pointed each of them there.
