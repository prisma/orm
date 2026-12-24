---
changes:
  - id: mongo-default-collation-indexes
    summary: |
      On MongoDB, an index of a collection with a default collation (`collectionOptions: { collation }`) now has that collation unless it names one, as in MongoDB itself. `contract emit` refuses a text or 2d index there that does not say `collation: { locale: 'simple' }`, and `db verify` reports an index that has the `simple` collation in the database but no collation in the contract.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bcollectionOptions\b[\s\S]*?\bcollation\b'
---

## `mongo-default-collation-indexes`

This applies only to a TypeScript contract that gives a MongoDB collection a default collation other than `simple`. Look at every index of such a collection, on each model stored in it.

- **A text or 2d index.** MongoDB creates these only with the `simple` collation. Add it to the index, or `contract emit` refuses the contract:

  ```ts
  // Before
  index({ bio: 'text' })

  // After
  index({ bio: 'text' }, { collation: { locale: 'simple' } })
  ```

  Then run `contract emit`. If the database already has the index, because somebody created it by hand, `db update` leaves it as it is. `migration plan` compares two contracts and writes a `dropIndex` and a `createIndex` for it: remove both from `migration.ts` and run that file again.

- **Any other index without a collation that somebody created by hand with `collation: { locale: 'simple' }`.** Until now `db verify` accepted only such an index there. It now reports it, and `db update` replaces it with an index that has the collection's collation. To keep the index as it is, add `collation: { locale: 'simple' }` to it in the contract.

A migration that stopped with `MIGRATION.POSTCHECK_FAILED` after it created an index in such a collection needs no change: run the same command again.
