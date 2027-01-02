---
changes:
  - id: mongo-number-fields
    summary: |
      A MongoDB data type can declare in `accepts` which values a field may hold beside the BSON types in `bsonTypes`, and `Int`, `BigInt` and `Float` now do. An extension that ships a MongoDB contract space with number fields gets a new storage hash and a validator update for each such collection. Code that reads a field's BSON type from a validator must read the first branch of `anyOf`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs,json}"
      matches:
        - '"targetFamily"\s*:\s*"mongo"'
        - '\bmongoDataType\s*\('
        - '(?<![\s\S])(?=[\s\S]*jsonSchema\b)(?=[\s\S]*\bbsonType\b)'
---

## `mongo-number-fields`

**An extension that ships a contract space for MongoDB.** Emit the contract and add the migration as `mongo-document-shapes` says. One thing is different if a managed collection stores an `Int`, a `BigInt` or a `Float`: the migration then has one "Update validator" for it. Publish the migration with this operation in it. No other operation belongs to this change.

**A data type of your own.** `bsonTypes` names the BSON types that Prisma writes, and only those. If it also names a type that your codec reads but never writes, move that type to `accepts`. Otherwise you need to change nothing. To accept equal values that another program stores as another BSON type, add `accepts`:

```ts
import { mongoDataType } from '@prisma/orm-family-mongo/contract/data-type';

export const mileage = mongoDataType('acme/mileage', {
  read: readMileage,
  bsonTypes: ['long'],
  accepts: [
    { bsonType: 'int' },
    { bsonType: 'double', whole: true, minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
  ],
});
```

The data type must hold each of these values exactly, and `fromWire` of its codecs must read them. `mongoDataType` refuses a declaration that contradicts itself with `CONTRACT.DATA_TYPE_ACCEPTS_INVALID`, and the message says what to write. Both lists are in the storage hash of your users' managed collections, so a change to either gives them a validator update.

**Code that reads a validator.** A field of one of these types is now `{ bsonType: [...], anyOf: [...] }`. The outer `bsonType` lists everything that the field accepts. The `bsonType` of the first branch names what Prisma writes, and `null` if the field may be null.
