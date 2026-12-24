# Prisma 8 — Change Stored Data in an App People Use: Other Cases

> **The goal stays: every existing record is right, nobody using the app gets an error, and records or values are deleted only if the app's owner agreed.**

`references/migrations-live-app.md` has the route these cases change: four deploys, the conversion, and what to ask before a drop. Read it first.

- *Remove a field, or make one required or unique*
- *Remove a whole model*
- *SQLite and MySQL*
- *A deploy without a ref*
- *Use the old field's name again*

## Remove a field, or make one required or unique

- **Removing a field** is the clean-up, deploys 3 and 4, after one deploy that makes it optional if it is required and has no `@default`. What would be lost is every row where it isn't NULL.
- **Making a field required, or adding a required one,** is deploys 1 and 2 without the old field.
- **Making a field unique** takes two deploys: the running version can still write a duplicate, so first the app refuses them. Then list the duplicates that are left, and ask the owner which records to keep, merge or change: the unique index can't be built while one remains.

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
const text = `replace("duration", ' min', '')`;
const newValue = `CASE WHEN CAST(CAST(${text} AS INTEGER) AS TEXT) = ${text} THEN CAST(${text} AS INTEGER) END`; // NULL unless all of it is a number
const left = `EXISTS (SELECT 1 FROM "Event" WHERE "durationMinutes" IS NOT ${newValue})`;

rawSql({
  id: 'convert-event-duration',
  label: 'Convert Event.duration',
  operationClass: 'data',
  invariantId: 'event-duration-converted', // only when the migration changes no field
  target: { id: 'sqlite' }, // or 'mysql'
  precheck: [{ description: 'a row needs converting', sql: `SELECT ${left}` }],
  execute: [{ description: 'convert', sql: `UPDATE "Event" SET "durationMinutes" = ${newValue} WHERE "durationMinutes" IS NOT ${newValue}` }],
  postcheck: [{ description: 'no row needs converting', sql: `SELECT NOT ${left}` }],
}),
```

On MySQL, quote names with backticks, written `` \` `` inside the template: ``FROM \`Event\` ``. On MySQL and MariaDB, write four backslashes for one inside a quoted string (`'\\\\d+'`), because the database drops one too. `migration plan` can't make a column optional on MySQL, so write deploy 2 with `migration new`.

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
