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
      On MongoDB, an index that names no collation in the contract now means one with the default collation that its collection has in the database, as in MongoDB itself. If a collection has a default collation and such an index has the `simple` collation in the database, `db verify` now fails, and so does a `db migrate` that applies a migration. `db update` replaces the index: it drops it first, and a unique index is lost if two values are equal under the collection's collation.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs,prisma}"
      matches:
        - '@prisma/orm-(?:family-|target-)?mongo[''"/]'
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

Then run `contract emit`. Before you run `db update` or `db migrate`, follow [the rule for unique indexes](#before-anything-drops-or-rebuilds-a-unique-index) below.

**Without migrations,** run `db update`. It creates the index, or leaves one alone that somebody created by hand with the `simple` collation. If it refuses because the collection has a default collation that the contract does not set, create the index by hand as the contract has it, unless it exists, and run `db sign`, with `--no-advance-ref` unless this is your development database. `db sign` records the new contract, and only when the database matches it.

**With migrations,** first read [When `db migrate` has stopped](#when-db-migrate-has-stopped). Then run `migration status --db <url>` for every database of the application. The migration that creates the index is either pending in all of them, or at least one has passed it. A database has passed a migration if it is at the contract where the migration ends, or at a later one. Go by that and not by the mark `applied`, which a database that `db sign` or `db update` brought there doesn't have.

- **Pending in every database,** because MongoDB refuses the index. Replace that migration, and all migrations after it, which no database can have passed either. First copy any code you wrote in the `migration.ts` of each. A migration that stopped at the index may already have run the operations before it, although it is still pending. So check in every database whether your code's data changes were made. Code that is not safe to run again there needs a check that skips it, or has to stay out. Run `migration plan --from <value>` with the value of `from` in the `migration.json` of the migration that creates the index, or with `@empty` if that is `null`. It writes one migration for all their changes. Only then delete the folders of the old ones. Put your code back into the new one. Then run that file with `node migrations/app/<folder>/migration.ts`, because `db migrate` applies the `ops.json` beside it, which only that run writes. Changing only the collation in the old `migration.ts` is not enough, because that migration still leads to the old contract.
- **Passed by at least one,** usually because somebody created the index there by hand. Do not delete a migration. Run `migration plan` and then `db migrate`. Where that stops with `MIGRATION.PRECHECK_FAILED` at the drop of this index, first read [When `db migrate` has stopped](#when-db-migrate-has-stopped). Then drop the index by hand in that database and run `db migrate` again. A new database still stops at the old migration, as before the upgrade. To let it take another route, follow *Workflow — Go around a migration that a database has applied*: `references/deployed-migrations.md` of the Prisma 8 skill has every step, up to the dry run that shows which route the database takes.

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

First find out whether a database has both indexes, with the command in the next section. That is possible only when somebody created the collection by hand with a default collation that the contract does not set.

- **No database has both.** Remove one from the contract: the one that no database has, or either if none has any. If some databases have the first and others the second, keep the one that a migration creates which a database has passed, or else the one that most of them have. In each database that has the other one, replace that by hand, after [the rule for unique indexes](#before-anything-drops-or-rebuilds-a-unique-index): build the one you keep, then drop the other. If MongoDB refuses because the two are the same index, drop first. Run `contract emit`. Without migrations, run `db update`. If that refuses, create the remaining index by hand, unless it exists, and run `db sign`, with `--no-advance-ref` unless this is your development database. With migrations, first read [When `db migrate` has stopped](#when-db-migrate-has-stopped). Then run `migration status --db <url>` for every database. If the migration that creates the second index is pending in all of them, replace it as the first case of the section above describes. If any has passed it, do not delete it. That database held both indexes then, so go on as the next case describes.
- **A database has both.** Keep both, and write the collection's collation on the index that has it, with every field that the command prints except `version`: in TypeScript in `collation`, in a Prisma schema in arguments such as `collationLocale: "en", collationStrength: 2`. Run `contract emit`. Then follow [the rule for unique indexes](#before-anything-drops-or-rebuilds-a-unique-index), because the commands build that index again where it has another collation. Without migrations, run `db sign` where `db update` refuses, as before, with `--no-advance-ref` unless this is your development database. With migrations, first read [When `db migrate` has stopped](#when-db-migrate-has-stopped). Then run `migration plan` and `db migrate`.

`contract emit` compares collations as they are written. It accepts an index without a collation beside one that writes only part of a collation, such as `{ locale: 'en' }`, and creating the two can then fail. Look at what MongoDB fills in for the fields left out, such as `strength: 3`. If that gives the collection's default collation, the two are one index: remove one. If not, write the field in which they differ. Otherwise the command that creates them can stop with `MIGRATION.PRECHECK_FAILED`. If its message suggests `db sign`, that does not help here.

## `mongo-default-collation-indexes`

Most projects have nothing to do here: see [Find the indexes](#find-the-indexes). The rule comes first, because the sections above need it too.

### Before anything drops or rebuilds a unique index

This holds for every step of this note, by hand, with `db update` or with `db migrate`. The two commands drop the old index before they build the new one, without a warning. If two values are equal under the new index's collation, such as `A@x.com` and `a@x.com` with `{ locale: 'en', strength: 2 }`, the build fails and the collection is left without the index.

1. Go through all indexes of this note first, in every database, and decide for each one. Run no `db update` or `db migrate` until step 4, also when `db verify` suggests it.
2. Stop writes to the collection until the new index is there.
3. Look for equal values in every database where the index is rebuilt, under the collation the new index will have. The owner of the application has to decide what to do with those documents. Resolve them first.
4. Replace by hand the indexes that get the collection's collation, and change the contract for the others. Only then run the command.

The query for step 3:

```js
const collation = { locale: 'en', strength: 2 }; // the new index's

// A field with one value. For several keys, list each in _id. For a nested field such as
// 'address.email', group '$address.email' under a name without a dot.
db.people.aggregate(
  [
    { $group: { _id: { email: { $ifNull: ['$email', null] } }, ids: { $push: '$_id' }, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
  ],
  { collation, allowDiskUse: true },
);

// A field that holds a list
db.people.aggregate(
  [
    {
      $set: {
        tags: {
          $switch: {
            branches: [
              { case: { $eq: ['$tags', []] }, then: [[]] },
              { case: { $isArray: '$tags' }, then: { $setUnion: ['$tags'] } },
            ],
            default: '$tags',
          },
        },
      },
    },
    { $unwind: { path: '$tags', preserveNullAndEmptyArrays: true } },
    { $group: { _id: { tags: { $ifNull: ['$tags', null] } }, ids: { $push: '$_id' }, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
  ],
  { collation, allowDiskUse: true },
);

// A field inside a list of objects, such as 'items.sku'
db.people.aggregate(
  [
    {
      $set: {
        sku: {
          $cond: [
            { $and: [{ $isArray: '$items' }, { $ne: ['$items', []] }] },
            { $setUnion: [{ $map: { input: '$items', in: { $ifNull: ['$$this.sku', null] } } }] },
            '$items.sku',
          ],
        },
      },
    },
    { $unwind: { path: '$sku', preserveNullAndEmptyArrays: true } },
    { $group: { _id: { sku: { $ifNull: ['$sku', null] } }, ids: { $push: '$_id' }, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
  ],
  { collation, allowDiskUse: true },
);
```

Documents without the field count as holding `null`, so two of them have equal values. A sparse index leaves them out: put `{ $match: { email: { $exists: true } } }` first, or, for several keys, a `$match` for documents that have at least one of the fields. For an index with a filter, put `{ $match: <that filter> }` first. In a list, the stage before `$unwind` keeps an empty list apart from a missing field, and counts an element once that a document repeats, as the index does.

For an index on several fields of these objects, such as `items.sku` and `items.size`, unwind the list itself once, with `{ $unwind: { path: '$items', preserveNullAndEmptyArrays: true } }` as the only stage before `$group`, and group `'$items.sku'` and `'$items.size'` together, each with `$ifNull`. Only a group whose `ids` hold more than one different `_id` is then a repeat.

### When `db migrate` has stopped

Read this before every `db migrate` of this note, the first one too. It is for a database on which a run has stopped and none has finished since.

- **The run was one of 8.0.1 or a release candidate.** Follow `mongo-recorded-migrations` in this upgrade first, but only up to its last `db migrate`, which comes after the indexes of this note are settled.
- **The run was one of the new release.** The migration that stopped is not recorded, so the next run starts it from its first operation. Operations whose check shows they already ran are skipped. But a `dropCollection` whose name the migration uses again, and a data transform without a `check`, run a second time and can delete or change data. If the migration has one of these, stop the application, make a backup, and do what steps 2 and 8 of `mongo-recorded-migrations` say about them, before you drop an index by hand and before you run `db migrate` again.

### Find the indexes

Run this in `mongosh` on every database of the application. It only reads. If you have no access to one, ask the user to run it.

```js
const show = (collation) => (collation === undefined ? 'simple' : JSON.stringify(collation));
db.getCollectionInfos()
  .filter(({ name, type }) => type !== 'view' && !name.startsWith('system.'))
  .forEach(({ name, options }) => {
    print(`${name}: ${show(options.collation)}`);
    db.getCollection(name).getIndexes().forEach((i) => print(`  ${i.name}: ${show(i.collation)}`));
  });
```

It prints each collection's default collation, and below it the collation of each index. This section applies to an index only when, in at least one database, all of these hold:

- Its collection prints a collation other than `simple`.
- The index itself prints `simple`.
- The contract has the index and names no collation for it.

Somebody created such an index by hand, because until now `db verify` accepted no other index there. The exception is an index that MongoDB creates by itself, described at the end.

Until it is settled, `db update` replaces the index with one that has the collection's collation, and a `db migrate` that applies a migration runs its operations and then stops with `MIGRATION.SCHEMA_VERIFY_FAILED`.

Do not change a `migration.ts` to fit an index made by hand. The same migration also runs on databases where the index has the collection's collation, such as new ones.

### Keep `simple`, unless the owner decides otherwise

This is the safe choice, and the only one for a text or 2d index. It changes nothing in a database where the index is `simple`. In a database where the index has the collection's collation, it builds the index again as `simple`. With the default `{ locale: 'en', strength: 2 }`, a unique index there then accepts `a@x.com` beside `A@x.com`, and queries that ignore case no longer use the index.

So before you start, tell the owner of the application in which databases the index would change, and what that means for a unique index. If it would change in none, go on.

If Prisma does not manage the collection (its control policy is not `managed`), `migration plan` and `db update` write nothing for the index. Then, in a database where the index is not `simple` yet, replace it by hand before you run `db migrate` or `db update` there. Otherwise they can stop with `MIGRATION.SCHEMA_VERIFY_FAILED`.

1. Name the collation on the index: `collation: { locale: 'simple' }` in the index options in TypeScript, `collationLocale: "simple"` in a Prisma schema.
2. Run `contract emit`.
3. Without migrations, run `db update` on each database, and stop here. Where the index is `simple`, it leaves the index alone and records the new contract. If it refuses because the contract does not set the collection's default collation, first make sure that the index is `simple` in that database, replacing it by hand where it is not, and then run `db sign`, with `--no-advance-ref` unless this is your development database.
4. With migrations, first read [When `db migrate` has stopped](#when-db-migrate-has-stopped). Then run `migration status --db <url>` for every database. If the migration that creates the index is pending in a database where the index is `simple`, go on with [the next section](#the-migration-that-creates-the-index-is-still-pending). Otherwise run `migration plan`. Leave the `dropIndex` and `createIndex` it may write.
5. Run `db migrate` on each database. Where it stops with `MIGRATION.PRECHECK_FAILED` at the drop of this index, first read [When `db migrate` has stopped](#when-db-migrate-has-stopped). Then drop the index by hand, for example `db.people.dropIndex('email_1')`, and run `db migrate` again at once: it creates the index. Do not drop the index where `db migrate` does not stop at it, because then nothing creates it again.

### The migration that creates the index is still pending

8.0.1 stopped with `MIGRATION.POSTCHECK_FAILED` after it created an index without a collation in such a collection. If somebody then replaced the index by hand with a `simple` one of the same name, the migration is still pending, and `db migrate` now stops with `MIGRATION.PRECHECK_FAILED` at its `createIndex`, because an index of that name exists.

Do not simply drop the index and run `db migrate` again. That builds the index with the collection's collation first. If it is unique and the collection holds both `A@x.com` and `a@x.com`, the build fails, and the collection is left without the index.

To keep `simple`, name the collation and run `contract emit`, as steps 1 and 2 above say. Then:

- **The migration is pending in every database.** Replace it, and all migrations after it, as the case "Pending in every database" under [`mongo-text-and-2d-index-collation`](#mongo-text-and-2d-index-collation) describes. The new migration creates the index as `simple`. Run `db migrate` on each database: it leaves an index alone that already is `simple`.
- **At least one database has passed it.** Do not delete it. Run `migration plan`. Then do this in each database where the migration is pending and the index is `simple`:
  1. Look for equal values under the collection's collation, with the query of [the rule for unique indexes](#before-anything-drops-or-rebuilds-a-unique-index). `db migrate` has to build the index with that collation once, before the new migration replaces it. The owner of the application has to resolve equal values first, also those that the `simple` index allows.
  2. If `db migrate` has stopped on this database, first read [When `db migrate` has stopped](#when-db-migrate-has-stopped).
  3. Only then drop the index by hand and run `db migrate` at once.

### Use the collection's collation, if the owner wants it

Never do this for a text or 2d index: MongoDB does not create one with another collation than `simple`.

The contract and the migrations stay as they are. In each database where the index is `simple`, replace it by hand. Give the new index the same keys and options, such as `unique`, `sparse` or a filter, and no collation. Build it under another name first. If that fails, the old index is still there and nothing is lost. If the last build fails all the same, the collection has no index: resolve the equal values and run the last `createIndex` again.

```js
// 1. Build it beside the old one. If this fails, stop here.
db.people.createIndex({ email: 1 }, { name: 'email_1_new', unique: true });

// 2. Only when that worked, give it the old one's name.
db.people.dropIndex('email_1');
db.people.dropIndex('email_1_new');
db.people.createIndex({ email: 1 }, { name: 'email_1', unique: true });
```

### A migration that drops such an index

A migration written before the upgrade can hold a `dropIndex` for the index. In a database where the index is `simple`, it now stops with `MIGRATION.PRECHECK_FAILED`. Follow the rule for unique indexes, and first read [When `db migrate` has stopped](#when-db-migrate-has-stopped). Then drop the index by hand there, and run `db migrate` again. A database that has passed the migration needs nothing.

### The index MongoDB creates on a time-series collection

MongoDB creates an index on the `metaField` and `timeField` of a time-series collection by itself, such as `team_1_at_1`. In a collection with a default collation, MongoDB 7.0 makes it `simple`, and MongoDB 8 gives it the collection's collation. This matters only when the contract lists that index.

Do not drop it. Remove it from the contract and run `contract emit`. When the other indexes are settled, run `db update`, or, with migrations, read [When `db migrate` has stopped](#when-db-migrate-has-stopped) and run `migration plan` and `db migrate`. None of them drops the index: MongoDB allows no validator on a time-series collection, so its control policy is not `managed`, and Prisma leaves its indexes alone. Only `db verify --strict` reports it.

With migrations, an old migration that creates this index now stops with `MIGRATION.PRECHECK_FAILED` on a new MongoDB 7.0 database: first read [When `db migrate` has stopped](#when-db-migrate-has-stopped), then drop the index by hand in that new database, and run `db migrate` again.

### A run that stopped before the upgrade

A command that stopped with `MIGRATION.POSTCHECK_FAILED` after it created an index in a collection with a default collation needs no change to the migration or the contract. If it was a `db migrate`, first read [When `db migrate` has stopped](#when-db-migrate-has-stopped), because running the command again before that can delete documents. Then settle the indexes above. Run the command again last: the check now accepts the index that the command created, and the run goes on from there. If somebody has replaced that index with a `simple` one since, see [The migration that creates the index is still pending](#the-migration-that-creates-the-index-is-still-pending).
