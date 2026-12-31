---
changes:
  - id: mongo-reads-refuse
    summary: |
      A MongoDB read checks each document against the plan's `resultShape`. A missing or `null` required value, and a value of another structure, fail with `RUNTIME.DECODE_FAILED` where they were returned. A codec's `fromWire` has to refuse a stored value that its type doesn't hold, and a plan that names a codec that the client lacks is refused before it is sent.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bmongoCodec\b'
        - '\bresultShape\b'
  - id: mongo-result-shape-contract
    summary: |
      `compileMongoQuery` takes the contract where it took the contract's storage. `contractModelToMongoResultShape` and `contractFieldToMongoFieldShape` take the contract and the name of the collection, both required, where they took the storage.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bcompileMongoQuery\b'
        - '\bcontractModelToMongoResultShape\b'
        - '\bcontractFieldToMongoFieldShape\b'
---

## `mongo-reads-refuse`

**A codec made with `mongoCodec`.** The runtime returns what `fromWire` returns, so check the type of the stored value, and throw if it is another one. The runtime turns the error into a `RUNTIME.DECODE_FAILED` that names the field, and the document if the read fetched its `_id`. Keep the value out of your message, your `meta` and your `cause`, because they can end up in a log. For the same reason `details.wirePreview` holds the type and size of the stored value now, as in `string of 9 characters`, and no longer the value.

```ts
// Before
fromWire: (wire: string) => wire,
// After
fromWire: (wire: unknown) => {
  if (typeof wire !== 'string') throw new Error(`expected a string, received ${typeof wire}`);
  return wire;
},
```

- An application can configure its MongoDB client to return numbers as `Int32`, `Double`, `Long` or `bigint`. If the codec reads a number, accept each of these whose value its type holds exactly, and refuse the others: `Number(9007199254740993n)` is rounded.
- If `fromWire` throws a structured `RUNTIME.DECODE_FAILED` of its own, its `nextActions` replace the general ones, and its `meta` is kept in `details`. The keys `collection`, `path`, `documentId`, `codec`, `wirePreview` and `write` are the runtime's, and win.
- `fromWire` isn't called for `null` or a missing value, with one exception: a `null` in a list whose elements are required reaches it if the BSON types of the codec's data type include `null` or are unrestricted.

**A `resultShape` that you write yourself.** `nullable: false`, `kind: 'array'` and `kind: 'document'` are checked now. Set `nullable: true` where a value can be missing, and use `kind: 'unknown'` for a position that can hold anything. If you copy a shape, keep its new optional members: `members` on a leaf, `whenMissing` on an array, and `collection` on a document.

## `mongo-result-shape-contract`

```ts
// Before
compileMongoQuery(collection, state, storageHash, model, contract.storage);
contractModelToMongoResultShape(model, { selection, storage: contract.storage });
contractFieldToMongoFieldShape(field, contract.storage);

// After
compileMongoQuery(collection, state, storageHash, model, contract);
contractModelToMongoResultShape(model, { selection, contract, collection });
contractFieldToMongoFieldShape(field, { contract, collection });
```

`collection` is the collection that stores the documents. It decides whether a missing list reads as `[]`.
