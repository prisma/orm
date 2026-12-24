---
changes:
  - id: mongo-text-and-2d-index-collation
    summary: |
      On MongoDB, `contract emit` refuses a text or 2d index with a collation other than `simple`, whether the index names it or gets it from its collection's default collation. MongoDB never created such an index.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs,prisma}"
      matches:
        - '\bcollation(Locale)?\b'
  - id: mongo-equal-indexes-by-collation
    summary: |
      On MongoDB, `contract emit` refuses two indexes with different names that MongoDB takes for the same index, because one names no collation and the other names the one MongoDB uses then: the collection's default collation, or `simple` when it has none.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs,prisma}"
      matches:
        - '\bcollation(Locale)?\b'
  - id: mongo-default-collation-indexes
    summary: |
      On MongoDB, an index that names no collation in the contract now means one with the default collation that its collection has in the database, as in MongoDB itself. If a collection has a default collation and such an index has the `simple` collation in the database, `db verify` now fails, and so does a `db migrate` that applies a migration.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs,prisma}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*\b_id\b)[\s\S]*(?:@@?(?:index|unique|textIndex)\b|\bindex(?:es)?\b)'
---

## `mongo-text-and-2d-index-collation`

There is nothing to do unless a MongoDB contract has a text index (`@@textIndex`, key type `'text'`) or a 2d index (key type `2d`) to which one of these applies:

- It names a collation other than `simple`.
- It names none, and a TypeScript contract gives its collection a default collation other than `simple`, with `collectionOptions: { collation }` on any model stored in the collection.

Give the index the `simple` collation. In TypeScript:

```ts
// Before
index({ bio: 'text' }, { collation: { locale: 'fr' } })

// After
index({ bio: 'text' }, { collation: { locale: 'simple' } })
```

In a Prisma schema:

```prisma
// Before
@@textIndex([bio], collationLocale: "fr", collationStrength: 2)

// After
@@textIndex([bio], collationLocale: "simple")
```

Then run `contract emit`. In a project without migrations, run `db update`. If the index already exists with the `simple` collation, this only records the new contract. With migrations, it depends on the one that creates the index:

- **It has never applied,** because MongoDB refuses the index. Copy any code you wrote in its `migration.ts`, delete the migration's folder, and run `migration plan` again. Migrations that follow it have not applied either: delete them too, and `migration plan` writes one migration for all their changes. Changing only the collation in `migration.ts` is not enough, because the migration still leads to the old contract.
- **It is recorded as applied,** because somebody created the index by hand with the `simple` collation. Run `migration plan`, which writes a `dropIndex` and a `createIndex`, and leave both. Drop the index by hand in that database, and run `db migrate`. A new database still cannot run the old migration, as before the upgrade.

## `mongo-equal-indexes-by-collation`

There is nothing to do unless a collection has two indexes with the same keys and options and different names, one without a collation and one with. `contract emit` refuses these pairs:

| Default collation in the contract | First index | Second index |
| --- | --- | --- |
| None | No collation | `simple` |
| `{ locale: 'en', strength: 2 }` | No collation | `{ locale: 'en', strength: 2 }` |

For example, in a Prisma schema:

```prisma
@@index([email], map: "by_email")
@@index([email], map: "by_email_simple", collationLocale: "simple")
```

First find out whether the database has both indexes, with the command in the next section. That is possible only when somebody created the collection by hand with a default collation that the contract does not set.

- **The database does not have both.** Remove from the contract the index the database does not have, or either one if it has neither, and run `contract emit`. A migration that creates the second index has never applied: delete its folder, also when it creates both, and run `migration plan` again. Keep a migration that has applied.
- **The database has both.** Keep both, and write the collection's collation on the index that has it, such as `@@index([email], map: "by_email", collationLocale: "en", collationStrength: 2)`. Run `contract emit`. Without migrations, run `db sign`, which records the new contract; `db update` refuses such a collection, as before. With migrations, run `migration plan` and `db migrate`, which build that index again.

An index whose collation leaves out a field MongoDB fills in is another index, and stays accepted. But beside an index without a collation it has to write that field: with the default `{ locale: 'en', strength: 2 }`, write `{ locale: 'en', strength: 3 }` and not `{ locale: 'en' }`. Otherwise the command that creates the two can stop with `MIGRATION.PRECHECK_FAILED`, and `db sign`, which the message suggests, does not help.

## `mongo-default-collation-indexes`

Most projects have nothing to do. To find out, run this in `mongosh` on each of the application's databases. If you have no access to one, ask the user to run it.

```js
const show = (c) => (c === undefined ? 'simple' : `${c.locale}, strength ${c.strength}`);
db.getCollectionInfos()
  .filter(({ name, type }) => type !== 'view' && !name.startsWith('system.'))
  .forEach(({ name, options }) => {
    print(`${name}: ${show(options.collation)}`);
    db.getCollection(name).getIndexes().forEach((i) => print(`  ${i.name}: ${show(i.collation)}`));
  });
```

It prints each collection's default collation, and below it the collation of each index. This section applies to an index only when all of these hold:

- Its collection prints a collation other than `simple`.
- The index itself prints `simple`.
- The contract has the index and names no collation for it.

Somebody created such an index by hand with `collation: { locale: 'simple' }`, because until now `db verify` accepted no other index there. The exception is an index that MongoDB creates by itself, described at the end.

### Decide which collation the index should have

Ask the owner of the application. The collation decides which values a unique index takes for equal, and which queries can use the index. Until they answer, keep the index as it is.

| Choice | What changes |
| --- | --- |
| Keep `simple` | The contract. The database keeps comparing values as it does now. |
| Use the collection's collation | The database. With `{ locale: 'en', strength: 2 }`, a unique index then refuses `a@x.com` beside `A@x.com`. |

Settle this before the next `db migrate`: a migration that applies runs its operations, and then stops with `MIGRATION.SCHEMA_VERIFY_FAILED` because of this index.

Do not change a `migration.ts` to fit the index somebody made by hand. The same migration also runs on new databases, where the index has the collection's collation. Change the one database by hand instead, as described below.

### Keep `simple`

1. Name the collation on the index: `collation: { locale: 'simple' }` in the index options in TypeScript, `collationLocale: "simple"` in a Prisma schema.
2. Run `contract emit`. Without migrations, run `db update`, which records the new contract and changes no index, and stop here. If it refuses because the contract does not set the collection's default collation, run `db sign` instead.
3. With migrations, run `migration plan`. It writes a `dropIndex` and a `createIndex`. Leave both.
4. In each database where the index is `simple`, drop it by hand: `db.people.dropIndex('email_1')`. Otherwise the migration stops with `MIGRATION.PRECHECK_FAILED`.
5. Run `db migrate` right after that, which creates the index again. Until then nothing enforces a unique index.

### Use the collection's collation

For a unique index, first look for values that the collection's collation takes for equal. The build fails on them, after the old index is gone. List every key of the index in `_id`. If the index is sparse or has a filter, documents outside it do not count: leave them out with `$match`, with `{ $exists: true }` for a sparse index or the filter itself.

```js
// A unique index on email
db.people.aggregate([
  { $group: { _id: { email: '$email' }, count: { $sum: 1 } } },
  { $match: { count: { $gt: 1 } } },
]);

// A sparse unique index on email and team
db.people.aggregate([
  { $match: { $or: [{ email: { $exists: true } }, { team: { $exists: true } }] } },
  { $group: { _id: { email: '$email', team: '$team' }, count: { $sum: 1 } } },
  { $match: { count: { $gt: 1 } } },
]);
```

When the query finds nothing, replace the index by hand in each database where it is `simple`. Give it the same keys, name and options as before, and leave the collation out:

```js
db.people.dropIndex('email_1');
db.people.createIndex({ email: 1 }, { name: 'email_1', unique: true });
```

`db update` does the same, but only when the contract sets the collection's default collation and the collection's control policy is `managed`, the default. The migrations and the contract stay as they are.

### A migration that drops such an index

A migration written before the upgrade can hold a `dropIndex` for the index. In a database where the index is `simple`, it now stops with `MIGRATION.PRECHECK_FAILED`. Drop the index by hand there, and run `db migrate` again. A database that has applied the migration needs nothing.

### The index MongoDB creates on a time-series collection

MongoDB creates an index on the `metaField` and `timeField` of a time-series collection by itself, such as `team_1_at_1`. In a collection with a default collation, MongoDB 7.0 makes it `simple`, and MongoDB 8 gives it the collection's collation. This matters only when the contract lists that index. Remove it from the contract: MongoDB creates it anyway, and `db migrate` and `db update` leave it alone, because a time-series collection cannot have the control policy `managed`. Only `db verify --strict` reports it.

If the contract has to list it, name `simple` on it for MongoDB 7.0 and no collation for MongoDB 8. The other choice stops `db init` on a new database with `MIGRATION.PRECHECK_FAILED`.

### A run that stopped before the upgrade

A command that stopped with `MIGRATION.POSTCHECK_FAILED` after it created an index in a collection with a default collation needs no change. Run it again: the check now accepts the index, and the run goes on from there.
