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
      On MongoDB, an index without a collation in the contract now means the default collation its collection has in the database, as in MongoDB itself. An index there that has the `simple` collation in the database but no collation in the contract now fails `db verify`, `db migrate` and, for a collection Prisma does not manage, `db update`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs,prisma}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*\b_id\b)[\s\S]*(?:@@?(?:index|unique)\b|\bindex(?:es)?\b)'
---

## `mongo-text-and-2d-index-collation`

Look at each text and 2d index in a MongoDB contract. Change it when it names a collation other than `simple`, or when it names none and its collection has another default collation. Only a TypeScript contract can set that default, with `collectionOptions: { collation }`, on any model stored in the collection.

In TypeScript:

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

Then run `contract emit`. What else to do depends on the index:

- **A migration creates it and has never applied.** MongoDB refuses the index, so `db migrate` stops at that migration. Copy any code you wrote in its `migration.ts`, delete the migration's folder, and run `migration plan` again. Changing the collation in `migration.ts` is not enough: the migration still leads to the old contract, and `db migrate` stops with `MIGRATION.SCHEMA_VERIFY_FAILED`.
- **The database has it, because somebody created it by hand.** `db update` leaves it as it is. `migration plan` compares two contracts and writes a `dropIndex` and a `createIndex` for it: remove both from `migration.ts` and run that file again.

## `mongo-equal-indexes-by-collation`

For example, in a Prisma schema:

```prisma
@@index([email], map: "by_email")
@@index([email], map: "by_email_simple", collationLocale: "simple")
```

Unless the collection has a default collation that the contract does not set, MongoDB refused the second index. Remove one of the two, and run `contract emit`. If the database has one of them, remove the other. A migration that creates the second one has never applied: delete its folder and run `migration plan` again. Keep a migration that created the first one and has applied.

If somebody created the collection by hand with a default collation that the contract does not set, the two are different indexes there. Keep both, and write the collection's collation on the index that has it, such as `@@index([email], map: "by_email", collationLocale: "en", collationStrength: 2)`.

## `mongo-default-collation-indexes`

This applies only when a collection in the database has a default collation and holds an index with the `simple` collation, while the contract names no collation for that index. Somebody created such an index by hand with `collation: { locale: 'simple' }`, or MongoDB 7.0 created it by itself on a time-series collection (see the end of this section). The collection has a default collation when a TypeScript contract sets `collectionOptions: { collation }`, or when somebody created it by hand with one, which is possible with a Prisma schema too.

Until now `db verify` accepted only a `simple` index there. It now reports it, and accepts an index that has the collection's collation. Decide what to do with the index before you next run `db migrate`: the next migration, whatever it changes, runs its operations and then stops with `MIGRATION.SCHEMA_VERIFY_FAILED`.

**To keep the index as it is,** name the collation in the contract: `collation: { locale: 'simple' }` in the index options in TypeScript, `collationLocale: "simple"` on the index in a Prisma schema. Run `contract emit`. If you use migrations, run `migration plan`. It writes a `dropIndex` and a `createIndex` for the index, and the drop would stop with `MIGRATION.PRECHECK_FAILED`. Remove both from `migration.ts`, run that file, and run `db migrate`.

**To give the index the collection's collation,** first look for values of a unique index that differ only in a way the collation ignores, such as `A@x.com` and `a@x.com` with `strength: 2`. This query uses the collection's collation and lists them:

```js
db.people.aggregate([{ $group: { _id: '$email', count: { $sum: 1 } } }, { $match: { count: { $gt: 1 } } }])
```

Change them until it finds none. Then run `db update`, which drops the index and builds it again. With equal values left, the build fails after the drop, and the collection stays without the index until they are gone and `db update` runs again.

`db update` can do this only when the contract sets the collection's default collation and Prisma manages the collection. If the contract does not set it, `db update` refuses, as before, because MongoDB cannot change the collation of an existing collection. If the collection's control policy is `tolerated`, `db update` does not change it and stops with `MIGRATION.SCHEMA_VERIFY_FAILED`. In both cases replace the index by hand.

**A migration written before the upgrade that drops such an index** stops with `MIGRATION.PRECHECK_FAILED`, because its `dropIndex` names no collation. If no database has applied it, add `collation: { locale: 'simple' }` to the options of that `dropIndex` in `migration.ts`, run the file, and run `db migrate`.

**The index MongoDB creates by itself on a time-series collection** is on its `metaField` and `timeField`, such as `team_1_at_1`. MongoDB 7.0 gives it the `simple` collation, and MongoDB 8 the collection's default. This matters only when the contract lists that index. On 7.0, without a collation in the contract, `db init` on a new database now stops with `MIGRATION.PRECHECK_FAILED`, and `db verify` reports the index. Name `simple` on it, as described above for keeping an index. On MongoDB 8 leave the collation out, because `simple` fails there in the same way. If the contract has to work on both, remove the index from it: MongoDB creates it anyway, and `db verify` only warns about it, though `db verify --strict` fails.

A migration that stopped with `MIGRATION.POSTCHECK_FAILED` after it created an index in such a collection needs no change: run the same command again.
