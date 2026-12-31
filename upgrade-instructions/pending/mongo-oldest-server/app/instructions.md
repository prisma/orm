---
changes:
  - id: mongo-server-older-than-7-refused
    summary: |
      Commands that sign, verify or change a MongoDB database refuse a server older than MongoDB 7.0.3, or one whose version they can't read. Check the server of every environment before you upgrade. An application on an older server keeps running.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs,json}"
      matches:
        - '@prisma/orm-mongo\b'
  - id: mongo-get-field-takes-a-name
    summary: |
      `fn.getField` of the MongoDB query builder takes the field's name as a string, and no longer as an expression: `fn.getField({ field: fn.literal('a.b') })` becomes `fn.getField({ field: 'a.b' })`. An `input` stays as it is.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bgetField\s*\('
  - id: mongo-ttl-on-capped-collection-refused
    summary: |
      `defineContract` refuses a MongoDB index with `expireAfterSeconds` on a capped collection, with `CONTRACT.INDEX_INVALID`, because not every supported version of MongoDB allows it.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bexpireAfterSeconds\b'
---

## `mongo-server-older-than-7-refused`

Before the upgrade, ask the user to run this against the MongoDB server of each environment, production included, with the user that Prisma connects as:

```js
db.runCommand({ buildInfo: 1 }).version
```

- **7.0.3 or later:** the commands accept the server. If it was upgraded from MongoDB 6.0, read the last paragraph too.
- **Older than 7.0.3:** upgrade the server first, or stay on the Prisma release you have. No setting turns the check off.
- **No version:** Prisma refuses this server too. Find out why it doesn't give its version before you upgrade.
- **An error:** Prisma stops with that error. Fix its cause before you upgrade.

On a server that is refused, `prisma db init`, `prisma db update` and `prisma db sign` fail, and so does `prisma db migrate` when it has something to write. `prisma db verify` fails when it reads the schema, which it doesn't with `--signature-only` or when the contract signature is missing or different. The dry runs don't check the version, so one that passes doesn't show that the server is supported. The application keeps running, because its client doesn't check either.

A server upgraded from MongoDB 6.0 keeps the feature compatibility version 6.0, and behaves like 6.0, until an administrator raises it (Atlas does so by itself, unless somebody pinned it). Prisma needs 7.0, but doesn't check it, because most users may not read it. Ask an administrator to run `db.adminCommand({ getParameter: 1, featureCompatibilityVersion: 1 })`. If it is 6.0, the [error reference](https://www.prisma.io/docs/orm/reference/error-reference#MIGRATION.EXECUTION_FAILED) says how to raise it, and what that means for going back to 6.0.

## `mongo-get-field-takes-a-name`

Pass the name itself, and leave an `input` as it is:

```ts
// Before
fn.getField({ field: fn.literal('a.b') });
fn.getField({ field: fn.literal('a.b'), input: f.settings });

// After
fn.getField({ field: 'a.b' });
fn.getField({ field: 'a.b', input: f.settings });
```

The name is sent as a literal, so `'$price'` names a field called `$price`. A call without `input` failed until now, because MongoDB refuses it. It now works, and reads the field from the current document.

If the name is computed from the document, `fn.getField` can't read the field any more. MongoDB supports a computed name from 7.2 on. For such a server, add this function, which takes the arguments that `fn.getField` took:

```ts
import { MongoAggFieldRef, MongoAggOperator } from '@prisma/orm-mongo/query-ast/execution';
import type { DocField, StringField, TypedAggExpr } from '@prisma/orm-mongo/query-builder';

function getComputedField(args: {
  field: TypedAggExpr<StringField>;
  input?: TypedAggExpr<DocField>;
}): TypedAggExpr<DocField> {
  return {
    _field: { codecId: 'mongo/document@1', nullable: false },
    node: MongoAggOperator.of('$getField', {
      field: args.field.node,
      input: args.input?.node ?? MongoAggFieldRef.of('$CURRENT'),
    }),
  };
}
```

Then change only the name of the call:

```ts
// Before
fn.getField({ field: f.key });
fn.getField({ field: f.key, input: f.settings });

// After
getComputedField({ field: f.key });
getComputedField({ field: f.key, input: f.settings });
```

## `mongo-ttl-on-capped-collection-refused`

This applies only to an index of a collection whose options set `capped`. An expiring index on any other collection stays as it is.

A capped collection already removes its oldest documents when it is full. Ask the user which of the two they need: remove `expireAfterSeconds` from the index, or `capped` from the collection's options. MongoDB can't turn a capped collection into another in place, so the second means a new collection and a copy of the documents.
