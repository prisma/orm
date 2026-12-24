---
changes:
  - id: mongo-text-and-2d-index-collation
    summary: |
      On MongoDB, `contract emit` refuses a text or 2d index with a collation other than `simple`, whether the index names it or gets it from its collection's default collation. MongoDB never created such an index.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs,prisma}"
      matches:
        - '\bcollation(Locale)?\b'
  - id: mongo-default-collation-indexes
    summary: |
      On MongoDB, an index of a collection with a default collation (`collectionOptions: { collation }`) now means that collation unless it names one, as in MongoDB itself. `db verify` reports an index that has the `simple` collation in the database but no collation in the contract.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bcollectionOptions\b[\s\S]*?\bcollation\b'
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

Then run `contract emit`. If the database already has the index, because somebody created it by hand, `db update` leaves it as it is. `migration plan` compares two contracts and writes a `dropIndex` and a `createIndex` for it: remove both from `migration.ts` and run that file again.

## `mongo-default-collation-indexes`

This applies only to a TypeScript contract that gives a MongoDB collection a default collation other than `simple`. Look for an index of such a collection that names no collation in the contract, and that somebody created by hand with `collation: { locale: 'simple' }`. Until now `db verify` accepted only such an index there. It now reports it, and `db update` replaces it with an index that has the collection's collation. To keep the index as it is, add `collation: { locale: 'simple' }` to it in the contract.

A migration that stopped with `MIGRATION.POSTCHECK_FAILED` after it created an index in such a collection needs no change: run the same command again.
