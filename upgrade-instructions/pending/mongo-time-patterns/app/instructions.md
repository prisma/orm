---
changes:
  - id: mongo-time-patterns
    summary: |
      A `Time` field on MongoDB now holds only the form that Prisma writes, `09:30:00.000`, and a `Duration` only ISO 8601 durations. The validator of a managed collection refuses any other text, and a read of `09:30` from a `Time` fails, in every collection. Change code that writes `09:30` with the query builder or in an embedded model, and rewrite stored values, before you deploy. Each managed collection with such a field gets one validator update, together with `mongo-document-shapes`.
    detection:
      glob: "**/contract.json"
      matches:
        - '"codecId"\s*:\s*"mongo/(?:time-string|time-temporal|duration-string)@1"'
---

## `mongo-time-patterns`

MongoDB has no type for a time of day, so Prisma stores a `Time` as the text `09:30:00.000`. Until now a read also accepted a stored `09:30`, which another program or the query builder had written. But a filter for the time didn't find it, and a sort put it in the wrong place. Now a read of it fails with `RUNTIME.DECODE_FAILED`, as a read of `half past nine` did already. In a managed collection, MongoDB refuses to store it.

A `Duration` is stored as it was written, and every ISO 8601 duration that Prisma read before is still accepted. New is only that MongoDB refuses other text, such as `90 minutes`, in a managed collection.

Do the first three steps before you deploy this release. They work with the earlier release, too.

### 1. Change the code that writes another form

Write `09:30:00.000`, with seconds and three digits after the point, in these places. Prisma sends the text there as it is given:

- **The query builder,** in writes such as `insertOne`, and in filters, where `09:30` finds nothing.
- **An embedded model,** also in a `create` with the ORM client.
- **`db.raw`,** and the update of a `--backfill`, a `--convert` or a `dataTransform` in a migration.
- **Programs that write to the collection without Prisma.**

Everything else in the ORM client stays as it is. It converts `'09:30'` in a `create`, an `update` and a `where`.

If a program that you can't change writes another form to a `tolerated` or `external` collection, rewriting the documents doesn't last. Then declare the field `String` in the contract, and tell the user that its value isn't checked any more.

### 2. Find the stored values

Run this in `mongosh` for each `Time` field, with the names in the database. It finds each document with a text in another form, in a field, in a value object or embedded model, in a list and in a list of value objects:

```js
const other = { $type: 'string', $not: /^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]\.[0-9]{3}$(?!\n)/ };

db.shops.find({ opensAt: other });
db.shops.find({ 'slot.from': other });
db.shops.find({ calls: { $elemMatch: other } });
db.shops.find({ slots: { $elemMatch: { from: other } } });
```

Do this in every collection, whatever its control policy. In a `tolerated` or `external` collection nothing else finds them: no migration checks it, and the read fails once this release is deployed.

A `Duration` with other text needs no search of its own. A read of it failed already, and in a managed collection the migration names it.

### 3. Rewrite them

Show the user what is stored before you change it. This adds the missing seconds and digits to `09:30` and `09:30:00`, and leaves any other text as it is:

```js
const inForm = (time) => ({
  $switch: {
    branches: [
      {
        case: { $regexMatch: { input: time, regex: /^([01][0-9]|2[0-3]):[0-5][0-9]$(?!\n)/ } },
        then: { $concat: [time, ':00.000'] },
      },
      {
        case: { $regexMatch: { input: time, regex: /^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$(?!\n)/ } },
        then: { $concat: [time, '.000'] },
      },
    ],
    default: time,
  },
});

db.shops.updateMany({ opensAt: other }, [{ $set: { opensAt: inForm('$opensAt') } }]);
db.shops.updateMany({ 'slot.from': other }, [{ $set: { 'slot.from': inForm('$slot.from') } }]);
db.shops.updateMany({ calls: { $elemMatch: other } }, [
  { $set: { calls: { $map: { input: '$calls', in: inForm('$$this') } } } },
]);
db.shops.updateMany({ slots: { $elemMatch: { from: other } } }, [
  {
    $set: {
      slots: {
        $map: { input: '$slots', in: { $mergeObjects: ['$$this', { from: inForm('$$this.from') }] } },
      },
    },
  },
]);
```

Then search again. What is left, such as `half past nine` or `9:30`, has no certain meaning, so ask the user for the value.

### 4. Bring each database to the new contract

This is one upgrade with `mongo-document-shapes` and `mongo-number-fields`: you emit once, and bring each database to the new contract once. Follow the steps in `mongo-document-shapes`. This is what the two types add:

- **Expect one "Update validator"** for each managed collection with a `Time` or a `Duration`, unless every such field names an enum. A collection that also has number fields gets one for both.
- **The migration checks the stored documents first.** If one doesn't fit, it stops before it changes the validator. The error names the document and the field, and has a query that finds all such documents. Rewrite them as in step 3, and run the command again.
- **If you sign the database, because another program changes it, its validators have to change first.** `prisma db sign` refuses until each of these collections has the `validator` of the new `contract.json`.

If you go back to the earlier release, the rewritten documents fit it, too.
