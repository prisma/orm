---
changes:
  - id: mongo-validator-pairing
    summary: |
      `@prisma/orm-family-mongo/contract`, and `@prisma/orm-mongo/family-contract` and `@prisma/orm-mongo/contract-types`, which pass its names on, no longer export `sameKindOfDocumentIn`, `SameKindOfDocument`, `validatorRootShapesOf`, `validatorDocumentShapesOf` and `validatorFieldNamesOf`, and a `ValidatorDocumentShape` no longer has `key` and `rootIndex`; its `root` is now the root model's shape. The search and these properties told the root models of a collection validator apart by position, which changes when a model is renamed. Read a validator with `parseValidator`, and compare two with `pairValidators`, which pairs their shapes by what they say.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bsameKindOfDocumentIn\b'
        - '\bSameKindOfDocument\b'
        - '\bvalidatorDocumentShapesOf\b'
        - '\bvalidatorRootShapesOf\b'
        - '\bvalidatorFieldNamesOf\b'
        - '\bValidatorDocumentShape\b'
---

## `mongo-validator-pairing`

This applies only to an extension that compares MongoDB collection validators. Import the functions from `@prisma/orm-family-mongo/contract` or `@prisma/orm-mongo/family-contract`; `@prisma/orm-mongo/contract-types` gives only types. `prisma contract emit`, stored files and databases are not affected.

`parseValidator(jsonSchema)` is now the one way to read a validator:

| Before | After |
| --- | --- |
| `validatorRootShapesOf(jsonSchema)` | `parseValidator(jsonSchema).rootShapes` |
| `validatorDocumentShapesOf(jsonSchema)` | `parseValidator(jsonSchema).documentShapes` |
| `validatorFieldNamesOf(jsonSchema)` | `new Set(parseValidator(jsonSchema).documentShapes.flatMap((shape) => Object.keys(shape.properties)))` |

Call it once for each validator and pass the result on: the other functions find a shape by its object, and each call makes new ones.

Replace a search with `sameKindOfDocumentIn` by one call for the two validators:

```ts
// before
for (const shape of validatorDocumentShapesOf(after)) {
  const same = sameKindOfDocumentIn(validatorDocumentShapesOf(before), shape);
  if (same !== undefined) compare(same.shape, shape, same.matchedBy);
}

// after
const pairing = pairValidators(parseValidator(before), parseValidator(after));
for (const pair of pairing.documentShapes) {
  compare(pair.before, pair.after, pair.matchedBy);
}
```

`matchedBy` is `'kind'` where it was `'key'`. Where the old code handled `same === undefined`, read `pairing.unpairedAfter`: the shapes only the second validator has. `pairing.unpairedBefore` has those only the first one has. Both may describe the documents of another model, so do not compare their fields with anything.

When a root model loses all its variants, its documents stay its own: no document shapes pair, and neither list of unpaired shapes has the old variants. Find that change in `pairing.rootShapes`, as a pair whose `before.variants` has entries and whose `after.variants` has none.

When the collection had no validator, nothing pairs, and every shape is in `unpairedAfter`.

To group the shapes of one validator by root model, compare their `root`, which is the same object for every variant of a root model, in place of `rootIndex`.
