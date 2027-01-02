---
changes:
  - id: mongo-number-fields
    summary: |
      The validator of a MongoDB collection now accepts a number stored as an `int`, a `long` or a `double` in an `Int`, `BigInt` or `Float` field, if the field's type holds the value exactly. The contract gets a new storage hash, and each managed collection with such a field one validator update. Emit the contract and bring each database to it once, together with `mongo-document-shapes`.
    detection:
      glob: "**/contract.json"
      matches:
        - '(?<![\s\S])(?=[\s\S]*"targetFamily"\s*:\s*"mongo")(?=[\s\S]*"validator"\s*:)(?=[\s\S]*"codecId"\s*:\s*"mongo/(?:int32|int64|int64Number|double)@1")'
---

## `mongo-number-fields`

Until now the database refused a number that another program stored in another BSON type than Prisma does, such as the 5 of a script in a `Float` field, which the JavaScript driver stores as an `int`. Now it accepts the number if the field's type holds it exactly. Prisma still writes an `Int` as `int`, a `BigInt` as `long` and a `Float` as `double`. `Decimal` still accepts only a `decimal`.

This is one upgrade with `mongo-document-shapes`: you emit once, and bring each database to the new contract once. Follow the steps there, with a migration or with `prisma db update`. This is what the number fields add:

1. **Expect validator updates in the plan.** It has one "Update validator" for each managed collection that stores an `Int`, a `BigInt` or a `Float`, also inside a value object or a list. This is no sign of an unnoticed change to the schema. If nothing else has changed, the plan asks no question and has no other operation than the validator updates of `mongo-time-patterns`. If it casts a number field or asks about one, the schema has changed since the last migration: stop, and read the plan as `mongo-document-shapes` says.
2. **Expect the migration to read every document of these collections.** Before each validator update, it checks that the documents fit. They do if they fitted the old validator, because the new one accepts more numbers. Only a `Time` or a `Duration` can newly stop it, as `mongo-time-patterns` says. No document is changed. On a large collection the check takes time, so tell the user which collections it concerns before the migration is deployed.
3. **If you sign the database, because another program changes it, its validators have to change first.** `prisma db sign` refuses until each collection with number fields has the `validator` of the new `contract.json`, so have that program set it.

A project whose contract is still read from a Prisma 6 schema, and a collection that Prisma does not manage, have no validator, so nothing changes for them here.

**If a program reads these collections without Prisma,** tell the user that it can now meet an `int`, a `long` or a `double` in the same field, when another program writes them. Prisma reads all three. A filter by type, such as `{ price: { $type: 'double' } }`, misses the others. `{ $type: 'number' }` finds them all.
