# Prisma 8 — Deployed Migrations

> **A deploy migrates while the previous version still serves people, and it compares contracts, not files. Keep every migration safe for the running version, and change a deployed one only in ways that leave every database that ran it where it is.**

This reference covers databases that are already deployed: a schema change in an app people are using, a deploy that refuses because someone changed the database by hand, and a migration on `main` whose result has to change. Authoring migrations is `references/migrations.md`; what a deploy will run, and merging `main` into a branch, is `references/migration-review.md`.

## When to Use

- Renaming, removing, replacing or retyping a field or model, changing what its values mean, or making a field required, in an app people are using.
- `db migrate` on a deployed database fails with `MIGRATION.PRECHECK_FAILED` because a column or index the migration creates is already there in another form, or with `MIGRATION.SCHEMA_VERIFY_FAILED` because a table it creates was already there.
- Someone changed a deployed database by hand, or another tool did, and the next deploy refuses.
- A column, table or stored value that a migration on `main` created has to be different.
- Someone proposes editing a migration that is already on `main`.

## When Not to Use

- The database's signature names a contract outside the migration graph (`MIGRATION.SIGNATURE_NOT_IN_GRAPH`) → `references/migrations.md` § *Workflow — A database whose contract signature is not in the migration graph*.
- A migration failed part way on MySQL or MongoDB → `references/migrations.md` § *Workflow — Recover from a partially-applied migration* first, then come back here.
- A database with no contract signature that is already ahead of the migrations → `references/migrations.md` § *Common Pitfalls*, "Replaying migrations onto a database that is already ahead".
- `main` moved while your branch has a migration → `references/migration-review.md` § *Workflow — bring `main` into your branch*.

## Key Concepts

- **A deploy compares contracts, not files.** `db migrate` reads the contract the database's signature records and follows the migration graph (contract hashes joined by migrations) from there to the target. It does not run again a migration the database has passed, and for your app's migrations it does not compare the ledger (the database's record of the migrations it ran) with the files on disk: the ledger is read only to explain `MIGRATION.SIGNATURE_NOT_IN_GRAPH` and to mark migrations `applied` in `migration status`. So an edit to a migration never reaches a database that has passed it.
- **The change policy decides whose history must be kept** ([ADR 307](https://github.com/prisma/orm/blob/main/docs/architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)). A database whose change policy is `migrate` only, as production's should be, changes only through migrations, so what a migration it passed did stays part of its history: change it with a new migration. A database whose policy includes `reconcile` (a local, development, staging or preview database, shared or not) does not need its history kept: `db update` moves it to any contract the graph has, so its having run a migration does not stop you changing the migration. `prisma migration status --db <url>` shows a database's change policy (`change policy`; `policies` in `--json`). Without a connection, `prisma migration ref policy show <ref>` shows what the team declared for the databases that ref's deploys reach; when the ref declares nothing, treat those databases as `migrate` only.
- **Whether a database has passed a migration.** `prisma migration status --db <url>` shows the contract the database is at. A database at the migration's end contract, or at a contract after it, has passed it. `prisma migration log --db <url>` lists the migrations the database ran, but a database that `db sign` or `db update` moved has passed migrations its ledger does not name, so go by the contract. Without a connection, treat every migration on `main` as passed by every database a deploy reaches, and say so to the user.
- **Two kinds of edit.**
  - **A repair** keeps the migration's end contract, and leaves a database that ran the old version with the same schema, and needs no data change that such a database would also need. It changes only how a database at the migration's start reaches its end, so it is safe whichever databases ran the old version: they are already at that end, with that schema. `migration status` on such a database then shows the edited migration as neither applied nor pending, because the ledger names the old version's hash; that is expected.
  - **Any other edit** changes what a database that ran the migration ends with, and that database never gets it. If the end contract changes and no later migration starts at the old one, a database at the old end contract drops out of the graph (`MIGRATION.SIGNATURE_NOT_IN_GRAPH`). If later migrations start at the old end contract, a new database can no longer reach them. Make such an edit only when no `migrate`-only database has passed the migration, and bring the `reconcile` databases that passed it along with `prisma db update`. Otherwise add a new migration.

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
   - On SQLite the `dataTransform` takes no `invariantId`, and MySQL has no `dataTransform`. With a contract change, use a `dataTransform` without an id on SQLite, or a `rawSql` step on MySQL, and skip `migration ref invariant add` below, but still do step 4: the step runs because the deploy's route goes through the new migration. When only rows change, use a `rawSql` step with an `invariantId` on both, and add the id as below (`references/migrations.md` § *Rows in a `rawSql` step (SQLite and MySQL)*).
   - On Postgres and MongoDB, give the transform an `invariantId`: a name you choose for this data change. A ref lists in its `invariants` the data changes its database must have had, and a deploy to the ref takes a route that runs each one the database has not had. On Postgres, with `db` built as `references/migrations.md` § *Workflow — Fill a placeholder* shows:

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

## Workflow — Change the schema of an app people are using

This is a one-safe-path case: another order breaks the running app or loses values.

**Does anyone use the app?** If you can't tell, assume they do. If nobody does, one deploy is enough, and copying values is simplest as two migrations: one that fills, and a later one that drops.

**Where does the deploy go?** Read its `db migrate` command, or Composer's `targetRef`.

- `--to <ref>`, or a ref's name: follow the table.
- No `--to`, or `@contract`: it goes to the emitted contract. Read *A deploy to the emitted contract* below before the table.
- There is no `migrations/` folder: set up migrations first (`references/migration-model.md`).

A deploy runs its migrations while the previous version of the app still serves people, before it starts the new one, so each migration has to work for both. Tell the user how many deploys the change needs.

- **Safe in one deploy:** a new table, a new optional field, a new field with `@default`, unless it is unique and the default would give every existing row the same value. A required field with only `@onCreate` is not: the client fills it, and the running version's client doesn't know it.
- **A new name for a model or field:** change it in the contract and the code, and keep the stored name with `@@map` or `@map`. No migration.
- **Several deploys:** removing a field, since the running version's SQL names every field of its contract; making one required; changing its type; or changing what its values mean, such as an amount from whole units to cents, or a renamed enum value.

To replace a field, or change its type or meaning, add a new field beside it. **One of the two is the source of truth, and the app computes the other from it.** Until deploy 2 that is the old field: nobody can enter or correct the new one yet, and the app writes it only when the old one changes. From deploy 2 on it is the new field. In deploys 1 and 2, point the deploy's ref at the new migration in the same commit as the code (`prisma migration ref set <ref> <migration dir>`), or the new version starts without its column. For `Order.address` becoming `Order.shippingAddress`:

| Deploy | Migration | App code |
| --- | --- | --- |
| 1 | Adds `shippingAddress` as optional | Reads `address`. On every create, and whenever `address` changes, computes `shippingAddress` from it by the same rules as deploy 2's fill, never as NULL if deploy 2 makes it required |
| 2 | Fills `shippingAddress` from `address`, makes it required if it should be, and makes `address` optional, so that deploy 3's version can create rows without it | Reads `shippingAddress`, and people can edit it. Still writes `address` for deploy 1's version: the closest value it can hold, and never NULL if it was required |
| 3 | None. Take `address` out of the contract: only then does no query name the column, `create` and `update` included. Plan the migration that drops it and commit it, but leave the deploy's ref where it is | Neither writes nor reads `address` |
| 4 | **First count the values the drop would lose.** Then point the ref at the migration from deploy 3 | No change |

Each deploy starts when the one before has replaced every instance of the old version, in each environment separately. Bring a deploy to production before the next one reaches staging: after all four on staging, `migration ref set production staging` would run them on production at once.

**Before deploy 3, check that every environment's database may drop a column:** `prisma migration status --db <url>`, or `prisma migration ref policy show <ref>`. One with `data-loss-forbidden` refuses the drop, and every later migration with it. Then stop after deploy 2: keep `address` in the contract as optional, stop writing it in the next deploy, and tell the user that the column stays. Don't suggest changing the policy.

### Deploy 2: the fill

| Deploy 2 | How to write the migration |
| --- | --- |
| Changes a field, as it always does when the old one is required | `migration plan --from <ref> --name <name>`. If the new field becomes required, add `--backfill Order.shippingAddress` and replace only the two placeholders. If not, add the data transform yourself, before `dropNotNull`, which locks the table until the migration ends |
| Changes no field, because the old one was already optional and the new one stays optional | `migration plan` finds nothing. Use `migration new`, with an `invariantId` that the ref of every environment requires when it deploys the fill (`references/migrations.md` § *Workflow — Author a migration by hand*). Without the id the deploy succeeds, the fill never runs, and deploy 4 deletes the values |

Fill every row where the two differ, not only the empty ones, because while deploy 1 rolled out the old version still changed and cleared `address` alone. On Postgres, with `db` from `references/migrations.md` § *Workflow — Fill a placeholder*, write the new value and the condition once, above the class. The condition treats NULL as a value:

```ts
type Args = Parameters<Parameters<ReturnType<typeof db.public.Order.update>['where']>[0]>;
const newValue = (...[f, fns]: Args) => f.address;
const differs = (...[f, fns]: Args) => fns.raw`${f.shippingAddress} IS DISTINCT FROM ${newValue(f, fns)}`.returns({ codecId: 'pg/bool@1', nullable: false });

// in the data transform
check: () => db.public.Order.select('id').where(differs).limit(1),
run: () => db.public.Order.update((f, fns) => ({ shippingAddress: newValue(f, fns) })).where(differs),
```

If the new value is computed, only `newValue` changes: it returns an `fns.raw` expression, as `width` does in `references/migrations.md` § *Which tool to write a step with*. Use this `check` even where that section shows a stricter one. When several fields replace one, compare each of them and join the conditions with `fns.or`. Before deploy 2, list the values that don't convert, and ask the user what to do with them: they become empty without a warning if the new field is optional, and stop the migration if it is required.

If people could already edit the new field, fill only the empty rows, and tell the user that rows the old version changed need checking.

Run deploy 2 when few people are writing to the table. A request that updates a row being filled can deadlock with the migration, and Postgres then stops one of the two. A stopped migration changes nothing: deploy again.

### Before deploy 4: count

Run this on the live database, or give it to the user to run: `SELECT count(*) FROM "Order" WHERE "address" IS NOT NULL AND "shippingAddress" IS NULL`. When several fields replace one, count the rows where any of them is empty. Such a row was missed by the fill, didn't convert, or was cleared since. Look at the rows, and show the user any you can't explain: the drop can't be undone.

### Rolling back

Go back one version only, and after deploy 4 not to a version that has the old field. Put back the app's code and contract, but keep `migrations/` as it is, refs included: the database doesn't go back, and with the old ref `db migrate` refuses (`MIGRATION.PATH_UNREACHABLE`). Don't follow its advice to plan a reverse migration, which would drop data.

### Other cases

- **To keep the old field's name**, as after a type change, rename the new field with `@map`, but only after deploy 4.
- **Between deploys 3 and 4**, one `CONTRACT.SIGNATURE_MISMATCH` warning per client is expected. Don't `db sign`, and don't run `db migrate` without `--to <ref>`: it would run the drop. Plan the next change with `--from` the migration that drops the column. Its deploy runs the drop too, so count first.
- **Fewer steps for less.** Removing a field is deploys 3 and 4, after one that makes it optional if it is required and has no `@default`. Making a field required, or adding a required one, is deploys 1 and 2 without the old field.
- **SQLite and MySQL:** the condition is `"shippingAddress" IS NOT "address"` on SQLite and ``NOT (`shippingAddress` <=> `address`)`` on MySQL. On MySQL, and on SQLite when deploy 2 changes no field, the fill is a `rawSql` step (`references/migrations.md` § *Rows in a `rawSql` step (SQLite and MySQL)*). On MySQL `migration plan` can't make a column optional, so write deploy 2 with `migration new`.

### A deploy to the emitted contract

Deploys 1 and 2 are as in the table, with no ref to move. A fill that changes no field needs a deploy to a ref: without `--to`, `db migrate` skips it.

- **Deploy 3** would run the drop if `address` left the contract. Keep it there, stop reading and writing it, and give every query that reads or returns an `Order` a `.select(...)` without it. Two calls read every column anyway, so leave them out: `.distinct(...)` on `Order`, and connecting or creating an `Order` through another model's relation callback (set the foreign key instead).
- **Deploy 4:** count, then take `address` out of the contract and plan the drop.
- **Rolling back:** skip the deploy's migrate step.

## Common Pitfalls

1. **Editing a migration on `main` to change its result.** A database that passed it never gets the edit. Add a new migration.
2. **Deciding from `migration log` alone.** A database that `db sign` or `db update` moved has passed migrations its ledger does not name. Go by the contract `migration status` shows.
3. **Getting a refused deploy through with `db sign`.** It records the migration as run, and its data transforms never run.
4. **Treating staging like production.** A database whose change policy includes `reconcile` does not keep its history; `db update` brings it to the new graph.

## What Prisma 8 doesn't do yet

- **Running a changed migration's checks against the database that refused it.** `db migrate --dry-run` plans the route and runs no checks, so only the deploy tests a repair against that database's real state. Workaround: the rehearsal in step 5 on a scratch database with the hand-made objects recreated. If you need a check that runs against the real database, file a feature request via `references/feedback.md`.
- **Repairing an index made by hand in another form.** No tested sequence of operations creates the index in production's form and then in the contract's form inside one migration. Workaround: tell the user; whoever owns the database decides, with the user's agreement when the index backs a constraint. File a feature request via `references/feedback.md`.
- **Data transforms on MySQL.** MySQL has no `dataTransform`. Workaround: a `rawSql` step (`references/migrations.md` § *Rows in a `rawSql` step (SQLite and MySQL)*). File a feature request via `references/feedback.md`.

## Checklist

- [ ] For a schema change in an app people are using: each migration works for the version that is running, and each deploy waits for the one before.
- [ ] Before a migration drops a replaced field: every database allows data loss, the fill ran, and the count of old values without a new one is explained.
- [ ] Read the change policy and the contract of each database the deploy reaches, or treated every migration on `main` as passed and said so.
- [ ] For a refused deploy: kept the migration's end contract, made no change by hand on the refused database, did not `db sign` it, rehearsed on a scratch database, and branched from `main`.
- [ ] For a change to a deployed migration: added a new migration from the deploy's ref, put each `invariantId` on the refs pointed at the new migration, and pointed each of them there.
