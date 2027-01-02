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

MongoDB has no type for a time of day, so Prisma stores a `Time` as the text `09:30:00.000`. Until now a read also accepted a stored `09:30`, which another program or the query builder had written. But MongoDB compares the texts, so a filter for that time didn't find it. Now:

| | In a managed collection, MongoDB | A read |
| --- | --- | --- |
| `09:30` in a `Time` | refuses to store it | fails with `RUNTIME.DECODE_FAILED` |
| `half past nine` in a `Time`, or `90 minutes` in a `Duration` | refuses to store it | fails, as before |

There is one exception: if a value object can contain itself, MongoDB checks it only down to the point where it does, so it still stores `09:30` below that, and neither a migration nor `prisma db verify` notices it.

A few reads don't check values yet, such as one of an embedded model, or of a variant's fields through its base ([the full list](https://github.com/prisma/orm/blob/main/docs/architecture%20docs/adrs/ADR%20356%20-%20A%20MongoDB%20read%20returns%20a%20value%20of%20the%20field's%20type,%20or%20fails.md#not-reached-yet)). They return the stored `09:30` without an error. In both cases, the search in step 2 is the only way to notice it.

Do steps 1 to 3 with the earlier release, before you deploy this one. What they write works with both.

### 1. Change what writes another form

Write `09:30:00.000`, with seconds and three digits after the point, wherever Prisma sends the text as it is given:

- **The query builder,** in writes, and in filters, where `09:30` finds nothing.
- **An embedded model,** also with the ORM client.
- **A filter of the ORM client with an operator such as `$elemMatch`.** It converts only the operands of comparisons, `$in` and `$nin`.
- **`db.raw`,** and the update of a `--backfill`, a `--convert` or a `dataTransform` in a migration that you write from now on. Leave the migrations that the project already has as they are. If an old one writes `09:30` and a database hasn't run it yet, the update of the validator stops there: repair the documents then, as step 4 says.

Everywhere else the ORM client converts `'09:30'`, as before.

If you miss a place that writes to a managed collection, the write fails with an error of MongoDB, which names no field in its message:

```text
MongoServerError: Document failed validation        (code 121)
```

`error.errInfo.details` names the field and its `pattern`.

**Programs without Prisma** have to write this form, too. If you can't change one, declare the field `String`. Do that now, as a change of its own with the earlier release, and tell the user that Prisma no longer checks the value. A field that was read as `Temporal.PlainTime` then gives a `string`. Steps 2 and 3 aren't needed for it.

### 2. Find the stored values

Paste this into `mongosh`, and call `find` for every `Time` and every `Duration` of the contract, whatever the collection's control policy. Write the path with the names in the database. It may lead through value objects, embedded models and lists: `'slots.from'` is the field `from` of each element of the list `slots`. If a value object can contain itself, search each depth that the documents have.

**First look whether the collection also holds documents in which this path is no `Time`.** This is so if it stores several models or variants, and another one has a field with the same stored name and another type, such as `lunch Time?` in `Branch` and `lunch String?` in `Kiosk`. Then give a filter for the documents of the right model as the last argument, here and in step 3. Otherwise the search reports correct texts, and the rewrite changes them for good. For a variant, filter by the discriminator. If there is none, filter by a field that only this model has, or ask the user.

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
const find = (collection, path, form, only = {}) =>
  db.getCollection(collection).find({ $and: [only, otherIn(path, form)] });

find('shops', 'opensAt', TIME);
find('shops', 'slots.from', TIME);
find('shops', 'visit', DURATION);
find('shops', 'lunch', TIME, { kind: 'branch' }); // `lunch` is a `String` in the other variants
```

`mongosh` shows 20 documents at a time, and `it` shows the next ones. `find(…).count()` gives their number.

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
const rewriteTimes = (collection, path, only = {}) => {
  const [first, ...rest] = path.split('.');
  return db
    .getCollection(collection)
    .updateMany({ $and: [only, otherIn(path, TIME)] }, [{ $set: { [first]: rewritten(`$${first}`, rest) } }]);
};

rewriteTimes('shops', 'opensAt');
rewriteTimes('shops', 'slots.from');
rewriteTimes('shops', 'lunch', { kind: 'branch' });
```

- **Then search again, and ask the user about what is left.** `half past nine`, `9:30`, `09:30:00.1234` and every `Duration` that the search finds need a person, because Prisma couldn't read them before either.
- **If it stops with `E11000`,** a unique index holds both `09:30` and `09:30:00.000`. Ask the user which of the documents is right, and run it again after that.
- **If the `Time` is the `_id`,** the rewrite stops with error 66, because MongoDB can't change an `_id`, and the `$set` that a stopped migration advises fails, too. Ask the user first. Then insert the document under the new `_id`, delete the old one, and change the fields that refer to it. `mongo-reads-refuse` has the commands, which also work if a unique index refuses the two documents together.
- **If the collection is a time series,** the rewrite stops with error 72, because MongoDB can't change its measurements like this. Declare the field `String`, as in step 1.

### 4. Bring each database to the new contract

This is one upgrade with `mongo-document-shapes` and `mongo-number-fields`. Follow the steps in `mongo-document-shapes`, which bring each database to the new contract once. This is what the two types add:

- **Expect one "Update validator"** for each managed collection with a `Time` or a `Duration`, unless every such field names an enum. A collection that also has number fields gets one for both.
- **The migration checks the stored documents first.** If one doesn't fit, it stops before it changes the validator, and the error names the document and the field. Repair it as in step 3, and run the command again. If the error names an element of a list, change only that element: the `$set` that it advises would replace the whole list.
- **If you only sign the database, nothing checks the documents.** So first repeat the search there. Then have the program that changes the database set each collection's `validator` from the new `contract.json`, because `prisma db sign` refuses until it has. From then on, MongoDB refuses most updates of a document that doesn't fit, also of its other fields.

If you go back to the earlier release, the rewritten documents fit it, too.
