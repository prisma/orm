# Prisma 8 — Change Stored Data in an App People Use: Other Cases

> **The goal stays: every existing record is right, nobody using the app gets an error, and records or values are deleted only if the app's owner agreed.**

`references/migrations-live-app.md` has the route these cases change: four deploys, the conversion, and what to ask before a drop. Read it first.

- *Look at the live database*
- *Correct single records*
- *Go back a version*
- *People can already edit the new field*
- *Remove a field*
- *A stricter field: required, unique, or a fixed list (enum)*
- *Remove a whole model*
- *SQLite and MySQL*
- *A deploy without a ref*
- *Use the old field's name again*
- *Rename a variant*

## Look at the live database

Only after the owner's yes. Tell them that such a connection could also change records, and that you will only read. On Prisma Postgres:

1. `prisma postgres connection create <database> --name temporary-check --json` makes one (`prisma postgres list` shows the databases). It prints the connection string once, and it is a secret: send the output to a file that git ignores, and keep it out of the chat and the report. Don't print the file: let the command that opens the database read it.
2. The connection can write, and there is no option for one that only reads. So put every query between `BEGIN TRANSACTION READ ONLY;` and `ROLLBACK;`: Postgres then refuses a change made by mistake.
3. Delete it after the checks in *Is it done?*, and whenever you pause. The same yes covers a new one until those checks are made; the clean-up needs a new yes. `prisma postgres connection list <database>` shows the id and never the string. Then `prisma postgres connection delete <connection id> --confirm <connection id>`, delete the file, and tell the owner that the connection is gone.

With another provider, use what it offers for a temporary login, limited to reading if it can be.

## Correct single records

For records the owner confirmed, when nobody corrects them in the app: a migration that changes only rows, made like the one for deploy 2, with its own `invariantId`. Its `check` and `run` name each row by its id and by both values you saw, old and new. The migration also runs on the other databases, where the same id is another record, and a row that somebody has corrected since must stay as it is.

## Go back a version

Go back one version only, because each migration is safe only for the version just before it, and after deploy 4 not to a version that has the old field. Put back the app's code and contract, but keep `migrations/` as it is, refs included: the database doesn't go back, and with the old ref `db migrate` refuses (`MIGRATION.PATH_UNREACHABLE`). Don't follow its advice to plan a reverse migration, which would drop data. If deploy 1's version comes back, do *Is it done?* in `references/migrations-live-app.md` again: it can store an old value that doesn't convert.

## People can already edit the new field

Deploy 2 must not overwrite what they entered, so it fills only what is empty. With several new fields, that takes one update for each, because one update sets every field of the rows it finds. For `Box.size` (`30x40`) that becomes `width` and `height`:

```typescript
const newWidth = (...[f, fns]: Args) => fns.raw`substring(${f.size} from '^(\\d+)x\\d+$')::int4`.returns({ codecId: 'pg/int4@1', nullable: true });
const newHeight = (...[f, fns]: Args) => fns.raw`substring(${f.size} from '^\\d+x(\\d+)$')::int4`.returns({ codecId: 'pg/int4@1', nullable: true });
const noWidth = (...[f, fns]: Args) => fns.raw`${f.width} IS NULL AND ${newWidth(f, fns)} IS NOT NULL`.returns({ codecId: 'pg/bool@1', nullable: false });
const noHeight = (...[f, fns]: Args) => fns.raw`${f.height} IS NULL AND ${newHeight(f, fns)} IS NOT NULL`.returns({ codecId: 'pg/bool@1', nullable: false });

        check: () => db.public.Box.select('id').where((f, fns) => fns.or(noWidth(f, fns), noHeight(f, fns))).limit(1),
        run: [
          () => db.public.Box.update((f, fns) => ({ width: newWidth(f, fns) })).where(noWidth),
          () => db.public.Box.update((f, fns) => ({ height: newHeight(f, fns) })).where(noHeight),
        ],
```

Then give the owner the rows this can leave outdated: those where the old and the new value differ, and those where only the old one is empty. The old version may have changed or cleared them. Say too that a new field somebody cleared on purpose is filled again.

## Remove a field

This is the clean-up, deploys 3 and 4, after one deploy that makes the field optional if it is required and has no `@default`. What would be lost is every row where it isn't NULL.

## A stricter field: required, unique, or a fixed list (enum)

The field stays, and it takes two deploys, because the running version can still write what the new rule refuses. **Values change in place, so nothing is left to compare with afterwards:** list the records that don't fit and ask the owner what they should become before you write the migration.

1. The app writes only what the new rule allows. A new required field without `@default` goes in here, as optional. (With `@default` it is safe in one deploy.)
2. One migration corrects those records, and then adds the rule. Change the contract, emit and plan, put a data transform before the planned step, and run the file with `node`. While a record doesn't fit, the planned step fails.

- **Required:** plan with `--backfill`, which writes the place for the transform (`references/migrations.md` § *Workflow — Fill a placeholder*).
- **A fixed list:** a text field that becomes an enum with `@@type("pg/text@1")` keeps its column, and the plan only adds a check. The transform is like the one in `references/migrations-live-app.md`, with a `CASE` that maps the old values, and its `check` looks for values outside the list. End the `CASE` with `ELSE` and the field itself, so that a value nobody named stays and stops the migration; without it, it becomes NULL. Keep the values the app writes today in the list: if the stored values themselves have to change, take the four deploys.
- **Unique:** the plan fails and changes nothing while duplicates exist, so list them for the owner. Empty texts are not duplicates of each other: turn them into NULL in the transform if the field is optional, and ask the owner what they should become if it is required.
  - If no other model references this one, the transform can delete the duplicates, after the owner's yes. A database with `data-loss-forbidden` doesn't stop it, so look at the policy yourself, as in *Clean up*, and don't delete there.
  - If another model references it, the duplicates have to be merged, and this skill has no tested route for that while people use the app: a record added between the move and the delete goes with the duplicate, and nothing says so. Merge while nobody uses the app, or leave the duplicates and tell the owner that the app goes on refusing new ones.

## Remove a whole model

This is the clean-up too, deploys 3 and 4. What would be lost is every row of its table (for a variant in its base's table, its own rows). Tell the owner how many records go.

The table is still there after deploy 3, so one deploy before it takes out what would make the new version fail:

- Take the model's own relations out of the contract, but keep their foreign key fields, if a foreign key would refuse to delete a row it points to. Until deploy 3 has finished, such a delete succeeds and leaves the model's rows behind. One with `onDelete: Cascade` or `SetNull` doesn't refuse, so leave that relation in.
- Make a required field of another model that references it optional, or that model's creates fail. The field then leaves the contract together with the model.
- A join model whose key holds the reference goes together with the model. Its relations to models that stay follow the first point.

## SQLite and MySQL

The condition that finds the rows to convert is `"durationMinutes" IS NOT <new value>` on SQLite and ``NOT (`durationMinutes` <=> <new value>)`` on MySQL and MariaDB. It treats NULL as a value. That is for a value computed from another field. To fill only empty values, use `"durationMinutes" IS NULL` in all three places, or you overwrite the values that are there.

- **SQLite, when the migration also changes a field:** `dataTransform` with the statement as its `run` (`references/migrations.md` § *What each target checks*). It has no `check`, so put the condition in the `WHERE`.
- **MySQL and MariaDB always, and SQLite when only rows change:** a `rawSql` step, because MySQL and MariaDB have no data transform and SQLite's takes no `invariantId`. Its precheck and postcheck ask whether any row still needs the change:

```typescript
const text = `CASE WHEN "duration" LIKE '% min' THEN substr("duration", 1, length("duration") - 4) END`;
const newValue = `CASE WHEN CAST(CAST(${text} AS INTEGER) AS TEXT) = ${text} THEN CAST(${text} AS INTEGER) END`; // NULL unless all of it is a number
const left = `EXISTS (SELECT 1 FROM "Event" WHERE "durationMinutes" IS NOT ${newValue})`;

rawSql({
  id: 'convert-event-duration',
  label: 'Convert Event.duration',
  operationClass: 'data',
  invariantId: 'event-duration-converted', // only when the migration changes no field
  target: { id: 'sqlite' }, // or 'mysql', 'mariadb'
  precheck: [{ description: 'a row needs converting', sql: `SELECT ${left}` }],
  execute: [{ description: 'convert', sql: `UPDATE "Event" SET "durationMinutes" = ${newValue} WHERE "durationMinutes" IS NOT ${newValue}` }],
  postcheck: [{ description: 'no row needs converting', sql: `SELECT NOT ${left}` }],
}),
```

Run the file with `node`, as in `references/migrations-live-app.md`.

Add `rawSql` to the import in the file that `migration new` wrote, and put the definitions above the class and the step in `operations`. On MySQL and MariaDB, write the two definitions anew, and the names and the condition in the `UPDATE` the same way:

```typescript
const newValue = `CASE WHEN \`duration\` REGEXP '^[0-9]+ min$' THEN CAST(REPLACE(\`duration\`, ' min', '') AS SIGNED) END`;
const left = `EXISTS (SELECT 1 FROM \`Event\` WHERE NOT (\`durationMinutes\` <=> ${newValue}))`;
```

Every name needs its backticks. MySQL reads a name in double quotes as a text, so one that is left over can make `left` find no row: the conversion is skipped and recorded as done, with no error. This SQL is an ordinary JavaScript string, which drops a single backslash with no error: write two for one on SQLite, and four on MySQL and MariaDB (`'\\\\d+'`), which drop one inside a quoted string too. The one before a backtick stays single. `migration plan` can't make a column optional on MySQL, so write deploy 2 with `migration new`.

## A deploy without a ref

A deploy that runs `db migrate` without `--to`, or a Composer database whose `targetRef` is `@contract`, goes to the contract emitted with the app. Deploys 1 and 2 stay the same, with no ref to move. A conversion that changes no field needs a deploy to a ref: without `--to`, `db migrate` skips it.

- **Deploy 3,** after the owner's yes, would run the drop if the old field left the contract. Keep it there, stop reading and writing it, and give every query that reads or returns an `Event` a `.select(...)` without it. Two calls read every column anyway, so leave them out: `.distinct(...)` on `Event`, and connecting or creating an `Event` through another model's relation callback (set the foreign key instead).
- **Deploy 4:** take the old field out of the contract and plan the drop.
- **Rolling back:** skip the deploy's migrate step.

## Use the old field's name again

As after a change of type: rename the new field with `@map`, but only after deploy 4.

## Rename a variant

A variant that shares its base model's table has no stored name: rename it, keep its value in `@@base`, and don't add `@@map`, which would move its rows.

## What Prisma 8 doesn't do yet

- **Replace a model by copying its rows into a new table while people use the app.** This skill has no tested route: the copy would also have to delete the rows the old version deleted, and new `autoincrement()` ids collide with the copied ones. Workaround: copy while nobody uses the app. A new name needs no copy. File a feature request via `references/feedback.md`.
- **Merge duplicate records that others point to while people use the app.** No tested route, as above. Workaround: merge while nobody uses the app. File a feature request via `references/feedback.md`.
- **Move a variant to or from a table of its own while people use the app.** This skill has no tested way for a version of the app to write both. Workaround: apply the move while nobody uses the app (`references/migrations.md` § *A variant that gains or loses a table of its own*). File a feature request via `references/feedback.md`.
