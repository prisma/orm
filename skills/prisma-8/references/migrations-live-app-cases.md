# Prisma 8 — Change Stored Data in an App People Use: Other Cases

> **The goal stays: every existing record is right, nobody using the app gets an error, and records or values are deleted only if the app's owner agreed.**

`references/migrations-live-app.md` has the route these cases change: four deploys, the conversion, and what to ask before a drop. Read it first.

- *Remove a field*
- *A stricter field: required, unique, or a fixed list (enum)*
- *Merge duplicates, so that a field can be unique*
- *Remove a whole model*
- *SQLite and MySQL*
- *A deploy without a ref*
- *Use the old field's name again*

## Remove a field

This is the clean-up, deploys 3 and 4, after one deploy that makes the field optional if it is required and has no `@default`. What would be lost is every row where it isn't NULL.

## A stricter field: required, unique, or a fixed list (enum)

The field stays, and it takes two deploys, because the running version can still write what the new rule refuses. **Values change in place, so nothing is left to compare with afterwards:** list the records that don't fit and ask the owner what they should become before you write the migration.

1. The app writes only what the new rule allows. A new required field without `@default` goes in here, as optional. (With `@default` it is safe in one deploy.)
2. One migration corrects those records, and then adds the rule. Change the contract, emit and plan, put a data transform before the planned step, and run the file with `node`. While a record doesn't fit, the planned step fails.

- **Required:** plan with `--backfill`, which writes the place for the transform (`references/migrations.md` § *Workflow — Fill a placeholder*).
- **A fixed list:** a text field that becomes an enum with `@@type("pg/text@1")` keeps its column, and the plan only adds a check. The transform is like the one in `references/migrations-live-app.md`, with a `CASE` that maps the old values, and its `check` looks for values outside the list. End the `CASE` with `ELSE` and the field itself, so that a value nobody named stays and stops the migration; without it, it becomes NULL. Keep the values the app writes today in the list: if the stored values themselves have to change, take the four deploys.
- **Unique:** the duplicates have to be merged first, as in the next section.

## Merge duplicates, so that a field can be unique

Ask the owner for a rule, such as "keep the oldest", and not for each pair.

**Don't merge in a migration** when a database has `data-loss-forbidden` (it doesn't stop a transform that deletes, so look, as in *Clean up*), or on MySQL while people are writing, because the steps there don't share a transaction. Then the duplicates stay, the app goes on refusing new ones, and you tell the owner so.

Otherwise, for `Customer.email` with orders that point to a customer, put this before the planned `addUnique`, in deploy 2:

```typescript
const { raw } = postgres({ contract: contractFromJson<End>(endContract), extensions: [pgvector] });

    return [
      this.dataTransform(this.endContract, 'merge-duplicate-customers', {
        check: () => raw.sql`SELECT 1 AS found FROM "public"."Customer" WHERE "email" IS NOT NULL GROUP BY "email" HAVING count(*) > 1`.returnsRow({ found: 'pg/int4@1' }),
        run: [
          () => raw.sql`LOCK TABLE "public"."Customer", "public"."Order" IN ACCESS EXCLUSIVE MODE`.affectedCount(),
          () => raw.sql`UPDATE "public"."Order" o SET "customerId" = (SELECT min(k."id") FROM "public"."Customer" k WHERE k."email" = c."email") FROM "public"."Customer" c WHERE c."id" = o."customerId" AND c."email" IS NOT NULL`.affectedCount(),
          () => raw.sql`DELETE FROM "public"."Customer" c WHERE c."id" > (SELECT min(k."id") FROM "public"."Customer" k WHERE k."email" = c."email")`.affectedCount(),
        ],
      }),
      this.addUnique({ schema: 'public', table: 'Customer', constraint: 'Customer_email_key', columns: ['email'] }), // as planned
    ];
```

- **Move, then delete,** for every table that points to the duplicates: a relation with `onDelete: Cascade` would delete those records, and `SetNull` would cut the link.
- **Lock first,** the duplicates' own table and then each one that points to it. Without it, a record the app adds between the two steps goes with the duplicate, and nothing says so. A weaker lock deadlocks with ordinary requests.
- **Pick a quiet time:** every request that uses these tables waits until the migration ends, and one for a deleted duplicate fails with a foreign key error.

## Remove a whole model

This is the clean-up too, deploys 3 and 4. What would be lost is every row of its table (for a variant in its base's table, its own rows). Tell the owner how many records go.

The table is still there after deploy 3, so one deploy before it takes out what would make the new version fail:

- Take the model's own relations out of the contract, but keep their foreign key fields, if a foreign key would refuse to delete a row it points to. Until deploy 3 has finished, such a delete succeeds and leaves the model's rows behind. One with `onDelete: Cascade` or `SetNull` doesn't refuse, so leave that relation in.
- Make a required field of another model that references it optional, or that model's creates fail. The field then leaves the contract together with the model.
- A join model whose key holds the reference goes together with the model. Its relations to models that stay follow the first point.

## SQLite and MySQL

The condition that finds the rows to convert is `"durationMinutes" IS NOT <new value>` on SQLite and ``NOT (`durationMinutes` <=> <new value>)`` on MySQL. It treats NULL as a value.

- **SQLite, when the migration also changes a field:** `dataTransform` with the statement as its `run` (`references/migrations.md` § *What each target checks*). It has no `check`, so put the condition in the `WHERE`.
- **MySQL always, and SQLite when only rows change:** a `rawSql` step, because MySQL has no data transform and SQLite's takes no `invariantId`. Its precheck and postcheck ask whether any row still needs the change:

```typescript
const text = `CASE WHEN "duration" LIKE '% min' THEN substr("duration", 1, length("duration") - 4) END`;
const newValue = `CASE WHEN CAST(CAST(${text} AS INTEGER) AS TEXT) = ${text} THEN CAST(${text} AS INTEGER) END`; // NULL unless all of it is a number
const left = `EXISTS (SELECT 1 FROM "Event" WHERE "durationMinutes" IS NOT ${newValue})`;

rawSql({
  id: 'convert-event-duration',
  label: 'Convert Event.duration',
  operationClass: 'data',
  invariantId: 'event-duration-converted', // only when the migration changes no field
  target: { id: 'sqlite' }, // 'mysql' on MySQL
  precheck: [{ description: 'a row needs converting', sql: `SELECT ${left}` }],
  execute: [{ description: 'convert', sql: `UPDATE "Event" SET "durationMinutes" = ${newValue} WHERE "durationMinutes" IS NOT ${newValue}` }],
  postcheck: [{ description: 'no row needs converting', sql: `SELECT NOT ${left}` }],
}),
```

Run the file with `node`, as in `references/migrations-live-app.md`.

On MySQL, use the condition above, quote names with backticks, written `` \` `` inside the template, and write `newValue` anew, for example ``CASE WHEN \`duration\` REGEXP '^[0-9]+ min$' THEN CAST(REPLACE(\`duration\`, ' min', '') AS SIGNED) END``. On MySQL and MariaDB, write four backslashes for one inside a quoted string (`'\\\\d+'`), because the database drops one too. `migration plan` can't make a column optional on MySQL, so write deploy 2 with `migration new`.

## A deploy without a ref

A deploy that runs `db migrate` without `--to`, or a Composer database whose `targetRef` is `@contract`, goes to the contract emitted with the app. Deploys 1 and 2 stay the same, with no ref to move. A conversion that changes no field needs a deploy to a ref: without `--to`, `db migrate` skips it.

- **Deploy 3,** after the owner's yes, would run the drop if the old field left the contract. Keep it there, stop reading and writing it, and give every query that reads or returns an `Event` a `.select(...)` without it. Two calls read every column anyway, so leave them out: `.distinct(...)` on `Event`, and connecting or creating an `Event` through another model's relation callback (set the foreign key instead).
- **Deploy 4:** take the old field out of the contract and plan the drop.
- **Rolling back:** skip the deploy's migrate step.

## Use the old field's name again

As after a change of type: rename the new field with `@map`, but only after deploy 4.

## What Prisma 8 doesn't do yet

- **Replace a model by copying its rows into a new table while people use the app.** This skill has no tested route: the copy would also have to delete the rows the old version deleted, and new `autoincrement()` ids collide with the copied ones. Workaround: copy while nobody uses the app. A new name needs no copy. File a feature request via `references/feedback.md`.
- **Move a variant to or from a table of its own while people use the app.** This skill has no tested way for a version of the app to write both. Workaround: apply the move while nobody uses the app (`references/migrations.md` § *A variant that gains or loses a table of its own*). File a feature request via `references/feedback.md`.
