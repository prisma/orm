---
changes:
  - id: mongo-reads-refuse
    summary: |
      A MongoDB read returns a value its field's type holds, or it fails with `RUNTIME.DECODE_FAILED` and names the document and the field. Before, a document that did not fit the contract read as `undefined`, `null` or a value of another type. One such document fails the whole query, so find them with the script before you deploy.
    detection:
      glob: "**/contract.json"
      matches:
        - '"targetFamily"\s*:\s*"mongo"'
---

## `mongo-reads-refuse`

MongoDB does not enforce the contract, so a stored document can lack a required field, or hold a value of another type. A read now fails on such a document, where it returned `undefined`, `null` or the stored value under a type that says otherwise. An optional field that is missing still reads as `null`.

### 1. Find the documents

Run the script `references/scripts/find-unreadable-documents.ts` of the `prisma-8` skill after you have installed this release and before you deploy it: it reads through the installed `@prisma/orm-mongo`, and an earlier one accepts these documents. Run it from the root of the application, for every database the application uses.

```bash
node --env-file=.env <skill>/references/scripts/find-unreadable-documents.ts <path to contract.json>
```

`DATABASE_URL` holds the URL, with the name of the database. Leave `--env-file=.env` out when the variable is already set; written into the command, the password would stay in the shell history.

It only reads, but it reads every document. For production use a copy, or a secondary with `readPreference=secondary` in the URL, and ask the user before you run it there. `--collection <name>` reads one collection. If the application passes `extensions` to its client, add `--extensions <module>`, a module whose default export, or whose export `extensions`, is the same array; Node loads it as it is, without a bundler.

It prints how many documents it read, and for each field how many of them a read refuses, why, the stored type and the first ids. It counts each stored type of a field apart. Stored values can be personal data, so it shows one only with `--values`.

```text
users: age (collection users): value-refused in 12 documents
  _id: 65f0…a1, 65f0…a2, …
  stored: string
```

It also lists two things that no read refuses:

- **Lists that are not stored** and read as `[]`. Write them before you move to a Prisma 8 schema; see "With a Prisma 6 schema".
- **Relations whose two fields the contract stores as different types.** An include over such a relation finds nothing, without an error. Give both fields the same type, and convert the stored values to it. The same happens when a stored key is not of the type its field declares; the script reports that as a refused field.

### 2. Repair them

| `reason` | What it means | Change the document, or the contract |
| --- | --- | --- |
| `missing-value`, `null-value` | A required field has no value, or `null`; at a path that ends in `[]`, a list holds a `null` | Write a value or remove the `null`; or make the field, or the list's elements, optional |
| `value-refused` | The stored value is of another type than the field's | Convert the value; or give the field the type of what is stored, when all documents agree |
| `not-a-list`, `not-a-document` | One value where a list belongs, or the reverse | Change the document |
| `not-an-enum-member` | The value is not in the enum | Write a value of the enum; or add this one; or use `String`, when another program extends the values |

For each finding:

1. Read some of the documents the script names, as they are stored, and show them to the user.
2. Let the user choose: which value to write, or a change to the contract. Do not make one up.
3. Copy every document you are about to change into a database of its own, here for the database `shop`. A JSON file would lose the BSON types.

   ```js
   db.users.aggregate([
     { $match: <the filter> },
     { $merge: { into: { db: 'shop_before_repair', coll: 'users' }, whenMatched: 'keepExisting' } },
   ])
   ```

   `keepExisting` keeps the original when you copy a document again after a first repair. This undoes a repair; without `bypassDocumentValidation`, a validator refuses the old document:

   ```js
   db.getSiblingDB('shop_before_repair').users.aggregate(
     [{ $match: <the filter> }, { $merge: { into: { db: 'shop', coll: 'users' }, whenMatched: 'replace' } }],
     { bypassDocumentValidation: true },
   )
   ```

   It puts the whole old document back, so changes made to it since the repair are lost, and a document deleted since then returns.

   A user without rights on a second database can copy into a collection of the same one, such as `users_before_repair`. `prisma db update` then plans to drop it, so do not accept `--delete` while it exists.
4. Write by `_id`, all the broken fields of a document in one update, and run the script again. For a field inside an embedded document, set only its path: `updateAndCount((u) => [u('home.city').set('Rome')])`, or `{ $set: { 'home.city': 'Rome' } }`. `updateAndCount({ home: { city: 'Rome' } })` replaces the whole embedded document, with keys the contract does not name. The script and the errors name fields as they are stored; `select` and the ORM's writes take the name in the contract, so `full_name` in an error is `name` for `name String @map("full_name")`. It reports the first problem in each field, so another can follow. Once the user has confirmed the repair, drop the copy, because it can hold personal data.

When there are too many documents to write one by one, write an update for them, try it on a copy of the database, and follow these rules:

- Filter on the stored type of the wrong value, such as `{ age: { $type: 'string' } }`. `{ age: null }` also matches documents that lack the field, and lists that hold a `null`. `$type` looks at the elements of a list too, so for a field that should be a list and is not, add `$not`: `{ tags: { $type: 'string', $not: { $type: 'array' } } }`.
- Compare `countDocuments` of the filter with the number the script printed. If it finds more, it catches documents the script did not name: stop. If it finds fewer, the rest differ in some way, and need an update of their own; do not widen the filter to reach them.
- For a field of a variant, add the discriminator to the filter, or the update writes the field into other variants. Use the stored names of fields.
- For a field of an embedded document, require that the document is there, such as `home: { $type: 'object' }`, or the update creates it.
- For a path with `[]`, change elements with `$map`, and remove them with `$filter`: `db.users.updateMany({ tags: { $elemMatch: { $eq: null } } }, [{ $set: { tags: { $filter: { input: '$tags', cond: { $ne: ['$$this', null] } } } } }])`.
- Convert with `$convert`, and give the field itself as `onError`, so that a value that cannot be converted stays: `{ $convert: { input: '$age', to: 'int', onError: '$age' } }`. With `onError: null` it would be lost. `to: 'int'` also cuts off a fraction without an error. `$toInt` and the like stop the update halfway.
- If the collection has a validator, write all the broken fields of a document in one update. Otherwise MongoDB refuses it with error 121, `Document failed validation`, `updateAndCount` included, and an `updateMany` stops at that document with the ones before it changed. Only when one update can't repair them all, pass `{ bypassDocumentValidation: true }` to the driver's command. A key the contract does not name causes error 121 too, and neither the script nor a read reports it. Never delete such a key to satisfy the validator: ask the user whether to add it to the contract or to remove it.
- MongoDB cannot change an `_id`, so repairing one means a new document in place of the old one, and other collections may refer to the old id. Ask the user first.

If a collection stores several models without a discriminator, the script also reports each model's documents under the other models. Nothing is wrong with those documents; do not change them. Reading one of the models now fails on them, so give the models a discriminator, or store them in separate collections. Until then, add a filter to each query on a field that only its own documents have: `.where(MongoExistsExpr.exists('company'))`, importing `MongoExistsExpr` from `@prisma/orm-mongo/query-ast/execution`. Do so even where a read succeeds, because a document of the other model that happens to have every required field comes back as a row.

**A `Time` field** refuses text in another form than Prisma writes, such as `09:30` or `09:30:00`, which other programs may have stored. A write stores `09:30:00.000`, and a filter looks for that text, so it never found the other forms. If another program reads this field, ask the user before you change it; `String` may be the right type then. Otherwise rewrite them, here for the field `opensAt` of `shops`:

```js
db.shops.updateMany({ opensAt: /^\d{2}:\d{2}(:\d{2}(\.(\d{1,2}|\d{3}0+))?)?$/ }, [
  { $set: { opensAt: { $substrCP: [{ $concat: ['$opensAt', { $cond: [
    { $eq: [{ $strLenCP: '$opensAt' }, 5] },
    ':00.000',
    { $cond: [{ $eq: [{ $strLenCP: '$opensAt' }, 8] }, '.000', '00'] },
  ] }] }, 0, 12] } } },
])
```

The command leaves text with more than three digits that count after the point, such as `09:30:15.123456`: a `Time` holds milliseconds, so the other digits would be lost. Ask the user whether to round those values, or to make the field a `String`. The script lists the ones that are left.

Your code can go on writing and filtering with `09:30`.

### 3. Check code that relied on the old behaviour

- A check such as `row.name === undefined` or `row.tags ?? []` for a required field is never reached now. If old documents lack the field, repair them or make the field optional.
- A required field you add to a collection that has documents, `temporal.CreatedAt` included, needs its backfill before the new contract is deployed. Until then every read that returns an old document fails.
- `create`, `createAll`, `updateFirst`, `updateAll`, `deleteFirst` and `upsert` read documents after they have written. If that read fails, `details.write` is `'applied'` and the write stays. Do not repeat it. In a transaction it is `'in-transaction'`: the write is stored if the transaction commits, so let the error leave the callback when you don't want it. An error without `write` does not prove that nothing was stored. `deleteAll` reads first, and deletes nothing when a document does not fit. `updateAndCount` and `deleteAndCount` return no document and never fail this way, so use them to repair or delete documents.
- When you add a member to an enum, deploy the contract that has it everywhere, then write the value. An instance that still runs the old contract fails on the first document that holds it.
- Create a variant through `variant(...)`, as in `db.orm.posts.variant('article').create({ … })`. A `create` on the base model accepts the variant's discriminator value without the fields the variant requires, and a read through `variant('article')` now fails on such a document. Find the ones that exist with the script.
- `select` now always asks MongoDB for `_id` too. An index that is meant to answer a `select` alone has to hold `_id`.
- A middleware, and code that runs the `plan` of a prepared read itself, gets each document with its `_id` also when `select` leaves the id out. The rows of the query do not have it.

### With a Prisma 6 schema

A list that a document lacks, or that is `null`, reads as `[]`, as in Prisma 6. A list whose key is missing inside a composite value, or inside one of a list of them, is the exception: Prisma 6.19.3 returns `null` for it, although its type says a list, and Prisma 8 returns `[]`. A `null` stored there reads as `[]` in both. So change code that checks such a list for `null`, as in `row.address.tags === null`, to check for an empty list.

**A list you read is not always stored.** Prisma 6 and Prisma 8 (with your Prisma 6 schema) both read a missing list as `[]`, and neither writes it. That matters in two places:

- A filter looks at what is stored, so `where({ tags: [] })` does not find a document that lacks `tags`.
- With a Prisma 8 schema a missing list is no longer filled: a read fails on a document that lacks a required list, inside a composite value too. Nothing writes these lists for you. On a collection Prisma manages, the move also adds a validator, and `prisma db update` or `prisma db migrate` stops before it adds it: `MIGRATION.PRECHECK_FAILED` gives the number of documents, one `_id` and a query that finds them all, and nothing is changed. On a collection with another control policy, such as `tolerated`, nothing stops you, and the reads fail after the deploy.

So write the lists yourself before you move, or make them optional in the Prisma 8 schema. The script lists each field to write, with `[]` in the path for each list it goes through: `tags`, `address.tags`, `homes[].tags`. Use the command of the same form, with stored names, and repeat it for each field:

```js
// tags
db.users.updateMany(
  { tags: { $eq: null, $not: { $type: 'array' } } },
  { $set: { tags: [] } },
)

// address.tags
db.users.updateMany(
  { address: { $type: 'object', $not: { $type: 'array' } }, 'address.tags': { $eq: null, $not: { $type: 'array' } } },
  { $set: { 'address.tags': [] } },
)

// homes[].tags
db.users.updateMany(
  { homes: { $elemMatch: { tags: { $eq: null, $not: { $type: 'array' } } } } },
  { $set: { 'homes.$[home].tags': [] } },
  { arrayFilters: [{ home: { $type: 'object' }, 'home.tags': { $eq: null, $not: { $type: 'array' } } }] },
)
```

- Keep every `$not`. `$eq: null` matches a missing field and a stored `null`, but also a list that holds a `null`, and without the `$not` the update empties that list. Keep `$type: 'object'` too: it leaves out documents that lack the composite value.
- For a deeper field, name each list on the way: `homes[].rooms[].tags` is `'homes.$[home].rooms.$[room].tags'`, with one array filter for `home` and one for `room`.
- Write only required lists: in an optional field, a missing value means `null`.
- Prisma 6 reads `[]` for a list of the document before and after. For a list inside a composite value it reads `null` before and `[]` after, so change code that checks for that `null` first.
- Prisma 6 goes on leaving out the lists your code does not set. So run the commands again once it has stopped writing, and before you deploy the contract of the Prisma 8 schema. Then run the script with the contract of the Prisma 6 schema: it must report no list that is not stored.
- Where a composite type contains itself, neither the script, nor a read, nor the validator looks below that point, and the values there come as they are stored. Write those lists too if your code reads them.

Prisma 6 also fails on most documents that do not fit its schema. These it reads, and Prisma 8 refuses:

| Stored | Prisma 6 reads | Turn it into |
| --- | --- | --- |
| An `ObjectId` in a `String` without `@db.ObjectId` | its hex text | That text. Add `@db.ObjectId` instead only when every stored value is an ObjectId, because it also changes what Prisma 6 writes |
| Text in a `String @db.ObjectId` | the text | The ObjectId it names. Drop `@db.ObjectId` instead only when all are text, for the same reason |
| A number with a fraction in an `Int` | the number cut off | A `long`, or an `int` for `Int @db.Int`, cut off or rounded; the fraction is lost |
| A `long` outside the 32-bit range in an `Int @db.Int` | the number | Leave it, and remove `@db.Int`, which makes the field a 64-bit integer |
| A BSON `timestamp` in a `DateTime` | a date | The date of its seconds |
| `null` in a list of composite values | the list without it | The list without it |
| Text or a number in an optional composite field | `null` | No value: unset the field |
| A value in a `Json` field that is not JSON, such as a date | Extended JSON | Leave the field out with `select` until you move to a Prisma 8 schema, and declare it `Bson` there |
