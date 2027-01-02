---
changes:
  - id: mongo-time-patterns
    summary: |
      A MongoDB data type that is stored as a string can declare in `textForm` which texts a field may hold, and `Time` and `Duration` now do. The validator of a managed collection then has a `pattern` beside `bsonType`. An extension that ships a MongoDB contract space with a `Time` or a `Duration` gets a new storage hash and a validator update for each such collection.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs,json}"
      matches:
        - '"codecId"\s*:\s*"mongo/(?:time-string|time-temporal|duration-string)@1"'
        - '\bmongoDataType\s*\('
---

## `mongo-time-patterns`

**An extension that ships a contract space for MongoDB.** Emit the contract and add the migration as `mongo-document-shapes` says. If a managed collection stores a `Time` or a `Duration`, the migration has one "Update validator" for it, which also covers its number fields. Publish the migration with this operation in it. Code of the extension that writes a `Time` with the query builder, in an embedded model or with raw commands has to write `09:30:00.000`, because MongoDB now refuses `09:30`. A read of a stored `09:30` fails, too, except for the few reads that check no values yet. The `app` instruction of the same name says how your users find and rewrite such values in the extension's collections.

**A data type of your own.** You need to change nothing. If the type is stored as a string and its codecs don't read every string, you can declare which texts fit, and MongoDB then refuses any other when it is written:

```ts
import { mongoDataType } from '@prisma/orm-family-mongo/contract/data-type';

export const airportCode = mongoDataType('acme/airport-code', {
  read: readAirportCode,
  bsonTypes: ['string'],
  textForm: { pattern: '^[A-Z]{3}$(?!\\n)', example: 'FRA' },
});
```

- Every text that `toWire` of a codec writes must match the pattern, and `fromWire` must read every text that matches. Compare the two in a test.
- In MongoDB, `$` also matches before a final line break, so end the pattern in `$(?!\n)`. Begin it with `^`, or it also accepts text before the value. Try it on a MongoDB server, because its engine for regular expressions isn't JavaScript's.
- The text of the pattern is in the storage hash of your users' managed collections. A change to it, and adding one to a type that you have released, gives them a validator update, which stops if a stored text doesn't fit.
- `mongoDataType` refuses a wrong declaration with `CONTRACT.DATA_TYPE_TEXT_FORM_INVALID`, and the message says what to write. A type can't have both `textForm` and `accepts`.

**Code that reads a validator.** The type of such a field is still its `bsonType`. Only `pattern` is new beside it.
