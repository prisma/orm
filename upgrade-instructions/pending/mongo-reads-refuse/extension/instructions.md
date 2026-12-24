---
changes:
  - id: mongo-reads-refuse
    summary: |
      A MongoDB read checks each document against the plan's `resultShape`, and fails with `RUNTIME.DECODE_FAILED` where it returned a missing or `null` required value, or a value of another structure, as it was. A codec's `fromWire` must refuse a stored value its type does not hold, and a plan that names a codec the client does not have is refused before it is sent.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bmongoCodec\b'
        - '\bresultShape\b'
        - '\bMongoMiddleware\b'
  - id: mongo-result-shape-source
    summary: |
      `compileMongoQuery` takes the contract where it took the contract's storage, and the model's name after it, `contractModelToMongoResultShape` takes `modelName` and `source: { contract, collection }` where it took `storage`, and the second argument of `contractFieldToMongoFieldShape` is that `source`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bcompileMongoQuery\b'
        - '\bcontractModelToMongoResultShape\b'
        - '\bcontractFieldToMongoFieldShape\b'
---

## `mongo-reads-refuse`

**A codec made with `mongoCodec`.** The runtime returns what `fromWire` returns, so `fromWire` has to refuse a stored value the codec's type does not hold. An error it throws becomes a `RUNTIME.DECODE_FAILED` that names the document and the field, except one that has another Prisma error code, which passes through as it is, without them. When that error is itself a `RUNTIME.DECODE_FAILED`, its details are kept, except `reason`, `collection`, `path`, `documentId`, `codec` and `wirePreview`, which are the read's own; the original is on `cause`.

- Check the type of the wire value before you use it, and throw when it is another one. An application can configure its MongoDB client to return numbers as `Int32`, `Double`, `Long` or `bigint` objects, so accept those where the codec reads a number.

  ```ts
  // Before
  fromWire: (wire: string) => wire,
  // After
  fromWire: (wire: unknown) => {
    if (typeof wire !== 'string') throw new Error(`expected a string, received ${typeof wire}`);
    return wire;
  },
  ```
- `fromWire` is still not called for `null` or a missing value in an optional field. In a required field both now fail. A `null` in a list whose elements are required reaches `fromWire` when the BSON types of the codec's data type include `null` or are not limited, and fails otherwise.

**A plan with a `resultShape` you write yourself.** `nullable: false` is now checked, as are `kind: 'array'` and `kind: 'document'`. Set `nullable: true` where a value may be missing, and use `kind: 'unknown'` for a position that may hold anything.

- A `codecId` the client has no codec for fails with `RUNTIME.CODEC_DESCRIPTOR_MISSING` before the command is sent. It returned the stored value before.
- A leaf can carry `members`, an array `whenMissing`, an included document `relation`, and the root document `otherModels`. Keep them when you copy a shape.

**A middleware** gets each document with its `_id` also when a `select` leaves the id out: the `$project` stage has `_id: 1` where it had `_id: 0`. The rows of the query do not have it.

## `mongo-result-shape-source`

```ts
// Before
compileMongoQuery(collection, state, storageHash, model, contract.storage);
contractModelToMongoResultShape(model, { storage: contract.storage });
contractFieldToMongoFieldShape(field, contract.storage);

// After
compileMongoQuery(collection, state, storageHash, model, contract, modelName);
contractModelToMongoResultShape(model, { modelName, source: { contract, collection } });
contractFieldToMongoFieldShape(field, { contract, collection });
```

`collection` is the name of the collection that stores the model's documents. The shape needs it to know whether a missing list reads as `[]`, and the model's name to know which other models the collection stores. `source` is required in both functions: without the contract a shape would leave values unchecked.
