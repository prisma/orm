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
      On MongoDB, an index without a collation in the contract now means the default collation its collection has in the database, as in MongoDB itself. `db verify` reports an index there that has the `simple` collation in the database but no collation in the contract.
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

Then run `contract emit`. If the database already has the index, because somebody created it by hand, `db update` leaves it as it is. `migration plan` compares two contracts and writes a `dropIndex` and a `createIndex` for it: remove both from `migration.ts` and run that file again.

## `mongo-default-collation-indexes`

This applies only when a collection in the database has a default collation and holds an index that somebody created by hand with `collation: { locale: 'simple' }`, while the contract names no collation for that index. The collection has a default collation when a TypeScript contract sets `collectionOptions: { collation }`, or when somebody created it by hand with one, which is possible with a Prisma schema too.

Until now `db verify` accepted only a `simple` index there. It now reports it, and accepts an index that has the collection's collation.

- To keep the index as it is, name the collation in the contract: `collation: { locale: 'simple' }` in the index options in TypeScript, `collationLocale: "simple"` on the index in a Prisma schema.
- To give the index the collection's collation, run `db update`, which replaces it. This works only when the contract sets the collection's default collation. Otherwise `db update` refuses, as before, because MongoDB cannot change the collation of an existing collection.

A migration that stopped with `MIGRATION.POSTCHECK_FAILED` after it created an index in such a collection needs no change: run the same command again.
