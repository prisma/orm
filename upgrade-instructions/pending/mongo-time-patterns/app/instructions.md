---
changes:
  - id: mongo-time-patterns
    summary: |
      A `Time` field on MongoDB now holds only the form that Prisma writes, `09:30:00.000`, and a `Duration` only the ISO 8601 durations that Prisma read before. The validator of a managed collection refuses any other text. A read of `09:30` from a `Time` fails in every collection, except for the few reads that don't check values yet. Change code that writes `09:30` with the query builder or in an embedded model, and rewrite stored values, before you deploy. Each managed collection with such a field gets one validator update, together with `mongo-document-shapes`.
    detection:
      glob: "**/contract.json"
      matches:
        - '"codecId"\s*:\s*"mongo/(?:time-string|time-temporal|duration-string)@1"'
---

## `mongo-time-patterns`

MongoDB has no type for a time of day, so Prisma stores a `Time` as the text `09:30:00.000`. Until now a read also accepted a stored `09:30`, which another program or the query builder had written. But a filter for the time didn't find it, and a sort put it in the wrong place. Now:

| | In a managed collection, MongoDB | A read |
| --- | --- | --- |
| `09:30` in a `Time` | refuses to store it | fails with `RUNTIME.DECODE_FAILED` |
| `half past nine` in a `Time`, or `90 minutes` in a `Duration` | refuses to store it | fails, as before |

A few reads don't check values yet, such as one of an embedded model, or of a variant's fields through its base ([the full list](https://github.com/prisma/orm/blob/main/docs/architecture%20docs/adrs/ADR%20356%20-%20A%20MongoDB%20read%20returns%20a%20value%20of%20the%20field's%20type,%20or%20fails.md#not-reached-yet)). They return the stored `09:30` without an error, so a search is the only way to notice it there.

Do steps 1 to 3 with the earlier release, before you deploy this one. What they write works with both.

### 1. Change what writes another form

Write `09:30:00.000`, with seconds and three digits after the point, wherever Prisma sends the text as it is given:

- **The query builder,** in writes, and in filters, where `09:30` finds nothing.
- **An embedded model,** also with the ORM client.
- **`db.raw`,** and the update of a `--backfill`, a `--convert` or a `dataTransform` in a migration.

Everywhere else the ORM client converts `'09:30'`, as before.

**Programs without Prisma** have to write this form, too. If you can't change one that writes to a collection that isn't `managed`, declare the field `String`. Do that now, as a change of its own with the earlier release, and tell the user that Prisma no longer checks the value. A field that was read as `Temporal.PlainTime` then gives a `string`. Steps 2 and 3 aren't needed for it.

### 2. Find the stored values

Paste this into `mongosh`, and call `find` for every `Time` and every `Duration` of the contract, whatever the collection's control policy. Write the path with the names in the database. It may lead through value objects, embedded models and lists: `'slots.from'` is the field `from` of each element of the list `slots`. If a value object can contain itself, search each depth that the documents have.

```js
const TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]\.[0-9]{3}$(?!\n)/;
const DURATION = /^([+-]P(?!$)([0-9]+Y)?([0-9]+M)?([0-9]+W)?([0-9]+D)?(T(?!$)([0-9]+H)?([0-9]+M)?([0-9]+(\.[0-9]+)?S)?)?|P(?!$)(-?[0-9]+Y)?(-?[0-9]+M)?(-?[0-9]+W)?(-?[0-9]+D)?(T(?!$)(-?[0-9]+H)?(-?[0-9]+M)?(-?[0-9]+(\.[0-9]+)?S)?)?)$(?!\n)/;

const isOther = (value, [key, ...rest], form, depth = 0) => {
  const item = `item${depth}`;
  const one = (each) =>
    key === undefined
      ? { $cond: [{ $eq: [{ $type: each }, 'string'] }, { $not: [{ $regexMatch: { input: each, regex: form } }] }, false] }
      : isOther(`${each}.${key}`, rest, form, depth + 1);
  return {
    $cond: [{ $isArray: [value] }, { $anyElementTrue: [{ $map: { input: value, as: item, in: one(`$$${item}`) } }] }, one(value)],
  };
};
const otherIn = (path, form) => {
  const [first, ...rest] = path.split('.');
  return { $expr: isOther(`$${first}`, rest, form) };
};
const find = (collection, path, form) => db.getCollection(collection).find(otherIn(path, form));

find('shops', 'opensAt', TIME);
find('shops', 'slots.from', TIME);
find('shops', 'visit', DURATION);
```

### 3. Rewrite them

Show the user what is stored before you change it. In the same `mongosh`, this rewrites each time that the earlier release could read, such as `09:30`, `09:30:00`, `09:30:00.5` and `09:30:00.123000`. It leaves everything else as it is:

```js
const inForm = (value) => ({
  $cond: [
    { $eq: [{ $type: value }, 'string'] },
    {
      $let: {
        vars: {
          time: {
            $regexFind: {
              input: value,
              regex: /^((?:[01][0-9]|2[0-3]):[0-5][0-9])(?:(:[0-5][0-9])(?:\.([0-9]{1,3})0*)?)?$(?!\n)/,
            },
          },
        },
        in: {
          $cond: [
            { $eq: ['$$time', null] },
            value,
            {
              $concat: [
                { $arrayElemAt: ['$$time.captures', 0] },
                { $ifNull: [{ $arrayElemAt: ['$$time.captures', 1] }, ':00'] },
                '.',
                { $substrCP: [{ $concat: [{ $ifNull: [{ $arrayElemAt: ['$$time.captures', 2] }, ''] }, '000'] }, 0, 3] },
              ],
            },
          ],
        },
      },
    },
    value,
  ],
});
const rewritten = (value, [key, ...rest], depth = 0) => {
  const item = `item${depth}`;
  const one = (each) =>
    key === undefined
      ? inForm(each)
      : {
          $cond: [
            { $eq: [{ $type: each }, 'object'] },
            { $mergeObjects: [each, { [key]: rewritten(`${each}.${key}`, rest, depth + 1) }] },
            each,
          ],
        };
  return { $cond: [{ $isArray: [value] }, { $map: { input: value, as: item, in: one(`$$${item}`) } }, one(value)] };
};
const rewriteTimes = (collection, path) => {
  const [first, ...rest] = path.split('.');
  return db
    .getCollection(collection)
    .updateMany(otherIn(path, TIME), [{ $set: { [first]: rewritten(`$${first}`, rest) } }]);
};

rewriteTimes('shops', 'opensAt');
rewriteTimes('shops', 'slots.from');
```

- **Then search again, and ask the user about what is left.** `half past nine`, `9:30`, `09:30:00.1234` and every `Duration` that the search finds need a person, because Prisma couldn't read them before either.
- **If it stops with `E11000`,** a unique index holds both `09:30` and `09:30:00.000`. Ask the user which of the documents is right, and run it again after that.

### 4. Bring each database to the new contract

This is one upgrade with `mongo-document-shapes` and `mongo-number-fields`. Follow the steps in `mongo-document-shapes`, which bring each database to the new contract once. This is what the two types add:

- **Expect one "Update validator"** for each managed collection with a `Time` or a `Duration`, unless every such field names an enum. A collection that also has number fields gets one for both.
- **The migration checks the stored documents first.** If one doesn't fit, it stops before it changes the validator, and the error names the document and the field. Repair it as in step 3, and run the command again.
- **If you only sign the database, nothing checks the documents.** So first repeat the search there. Then have the program that changes the database set each collection's `validator` from the new `contract.json`, because `prisma db sign` refuses until it has. From then on, MongoDB refuses most updates of a document that doesn't fit, also of its other fields.

If you go back to the earlier release, the rewritten documents fit it, too.
