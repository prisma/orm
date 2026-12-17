---
changes:
  - id: mongo-orm-select-narrows-every-row
    summary: |
      In the MongoDB ORM, a collection after `select(...)` now has one row type: only the selected fields, and `_id` only when it is selected. Reads already returned only those fields at run time; their types now say so, and `create`, `createAll`, `updateFirst`, `deleteFirst` and `upsert` after `select(...)` now also return only the selected fields, where they returned the whole document. Reading an unselected field of such a row is a type error, and a collection after `select(...)` is no longer assignable to the plain collection type.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-mongo)[\s\S]*\.select\('
  - id: mongo-orm-variant-updates-take-variant-fields
    summary: |
      In the MongoDB ORM, `updateFirst`, `updateAll`, `updateAndCount` and `upsert` on a collection narrowed with `variant(...)` now accept the variant's own fields, by object and in an update callback. A `// @ts-expect-error` written to set such a field is now unused, which TypeScript reports as an error: remove it.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*\.variant\()(?=[\s\S]*@prisma/orm-mongo)[\s\S]*@ts-expect-error'
  - id: mongo-query-builder-find-and-modify-decodes
    summary: |
      In the MongoDB query builder, the document `findOneAndUpdate()` and `findOneAndDelete()` return is now decoded as a read's rows are: `_id` and every other `ObjectId` field is a hex string, not an `ObjectId`, and each field has the value its codec reads, as the row type already said.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-mongo)[\s\S]*(?<![\w$])findOneAnd(?:Update|Delete)\('
  - id: mongo-query-builder-to-object-id
    summary: |
      In the MongoDB query builder, `fn.toObjectId(...)` no longer throws, and its result is typed as an `ObjectId` field (`mongo/objectId@1`), not as a field of its argument's type.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '(?<![\w$])fn\.toObjectId\('
  - id: mongo-query-builder-operators-take-bson-scalars
    summary: |
      In the MongoDB query builder, the filter operators (`eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `in`, `nin`) and the update operators (`set`, `min`, `max`, `push`, `addToSet`, `pull`, `pullAll`, `setOnInsert`) now take a BSON scalar such as an `ObjectId` directly as the operand. A BSON scalar inside an array or document operand, such as `f.refs.set([id])`, still needs a `MongoParamRef`; the lists of `in`, `nin` and `pullAll` are the exception and take one directly. A `MongoParamRef` written only to pass one still works.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-mongo)[\s\S]*(?<![\w$])MongoParamRef(?![\w$])'
  - id: mongo-query-builder-unknown-root-message
    summary: |
      The `ORM.MODEL_UNKNOWN` error that the MongoDB query builder's `from(name)`, and `from(name)` inside `lookup()`, raise for a name the contract has no root for now reads `from(): the contract has no root "<name>". A root is a model's name on the ORM client, such as "users" in db.orm.users. Roots: <roots>`, and its `meta` is `{ root }`. Code that matches the old text, `Unknown root: "<name>". Valid roots: ...` or `lookup() unknown root: ...`, must match the new text or the code.
    detection:
      glob: "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx,snap}"
      matches:
        - '[Uu]nknown root|Valid roots'
---

# MongoDB: a selection's row type, variant updates, and query builder fixes

## `mongo-orm-select-narrows-every-row`

For every MongoDB ORM collection from `@prisma/orm-mongo` that calls `select(...)`:

- Where the code reads a field of the result that it did not select, either add the field to `select(...)` or stop reading it. This applies to `_id` too: it is returned only when selected.
- Where the code reads more than the selected fields from the result of `create`, `createAll`, `updateFirst`, `deleteFirst` or `upsert` on a collection after `select(...)`, add those fields to `select(...)`, or call the write on the collection before `select(...)`, which returns the whole document.
- Where the code passes a collection after `select(...)` to a parameter typed as the plain collection type, type the parameter with the selection, for example as `typeof selected`, or pass the collection before `select(...)`.

`select()` with no fields changes nothing.

## `mongo-orm-variant-updates-take-variant-fields`

Remove each `// @ts-expect-error` that suppressed setting a variant's field through `updateFirst`, `updateAll`, `updateAndCount` or `upsert` on a collection narrowed with `variant(...)`, or through the field accessor of their update callback. Leave a cast written for the same reason in place, or remove it.

## `mongo-query-builder-find-and-modify-decodes`

Where the code uses the document `findOneAndUpdate()` or `findOneAndDelete()` of the MongoDB query builder returns, treat `_id` and every other `ObjectId` field as a hex string: remove calls such as `.toHexString()` on them, and compare them as strings. Other fields now have their codec's value, as in a read: remove any decoding the code did itself.

## `mongo-query-builder-to-object-id`

Remove any workaround for `fn.toObjectId(...)` throwing a `TypeError`. Where the code relied on its result having the type of its argument, use the `ObjectId` field type it now has.

## `mongo-query-builder-operators-take-bson-scalars`

Optionally, where the code wraps an `ObjectId` or another BSON scalar in a `MongoParamRef` only to pass it as the whole operand of a query builder filter or update operator, pass the value itself. Keep the `MongoParamRef` for one inside an array or document operand, except in the lists of `in`, `nin` and `pullAll`. Nothing else changes.

## `mongo-query-builder-unknown-root-message`

Update each string, regular expression or snapshot that matches the old message of this error to the new message, or match the error's `code`, `ORM.MODEL_UNKNOWN`, and its `meta.root` instead.
