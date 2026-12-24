---
changes:
  - id: mongo-index-filter-values
    summary: |
      The filter of a MongoDB index in a contract holds BSON values as MongoDB Extended JSON, and `{ "$oid": "…" }` in it now means an ObjectId. An extension that ships a MongoDB contract with such a filter emits it again and ships a migration that replaces the index, and code that reads a filter from a contract or from the schema IR may meet this form.
    detection:
      glob: "**/*.{prisma,ts,mts,cts}"
      matches:
        - 'partialFilterExpression'
        - '\bfilter\s*:\s*["''`]\{'
---

## `mongo-index-filter-values`

This applies only to an extension that ships a MongoDB contract with a partial index, or whose code reads the filters of indexes.

- **A contract you ship whose filter holds an object with a key such as `$oid` or `$date`.** `8.0.1` sent it to MongoDB as an ordinary object, so the index held no document. Follow the steps of `mongo-index-filter-values` in the application's upgrade guide in your extension: emit the contract, plan a migration that replaces the index, and ship both. An application needs this release or a later one to apply it.
- **Code that reads `partialFilterExpression` from a contract or a `MongoSchemaIndex`.** A date, an ObjectId and every other value JSON has no type for is Extended JSON there, also in a schema IR read from a database, where it used to be an instance of its class. `fromExtendedJson(value, bson)` from `@prisma/orm-family-mongo/value/extended-json` builds one value with the `bson` library you pass. In a schema IR, `{ $literal: { … } }` stands for an ordinary object that looks like Extended JSON.
- **Code that reads the filter from an `IndexNode`, a `MongoIndexAuthoringInput` or a `MongoIndexOptions`.** Its type is wider: it may hold a `Date`, an instance of a class of `bson`, or Extended JSON. Handle those values, or build the contract first and read its filter, which is plain JSON.
- **Code that builds a `MongoSchemaIndex` from what the server returns.** Pass the filter through `schemaIndexFilter(filter, { objects: 'literal' })` from `@prisma/orm-family-mongo/schema-ir` first.
- **An exhaustive `switch` over `BuildRefusal`.** It has the new kind `indexFilter`.
