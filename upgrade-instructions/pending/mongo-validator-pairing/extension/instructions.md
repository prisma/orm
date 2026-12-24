---
changes:
  - id: mongo-validator-pairing
    summary: |
      `@prisma/orm-family-mongo/contract`, and `@prisma/orm-mongo/family-contract` and `@prisma/orm-mongo/contract-types`, which pass its names on, no longer export `sameKindOfDocumentIn` and `SameKindOfDocument`, and a `ValidatorDocumentShape` no longer has `key` and `rootIndex`; its `root` is now the root model's shape. They told the root models of a collection validator apart by position, which changes when a model is renamed. Use `pairValidators(before, after)`, which pairs the shapes of two validators by what they say.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bsameKindOfDocumentIn\b'
        - '\bSameKindOfDocument\b'
        - '\bvalidatorDocumentShapesOf\b'
        - '\bValidatorDocumentShape\b'
---

## `mongo-validator-pairing`

This applies only to an extension that compares MongoDB collection validators. `prisma contract emit`, stored files and databases are not affected.

Replace a search with `sameKindOfDocumentIn` by one call for the two validators:

```ts
// before
for (const shape of validatorDocumentShapesOf(after)) {
  const same = sameKindOfDocumentIn(validatorDocumentShapesOf(before), shape);
  if (same !== undefined) compare(same.shape, shape, same.matchedBy);
}

// after
for (const pair of pairValidators(before, after).documents) {
  compare(pair.before, pair.after, pair.matchedBy);
}
```

`matchedBy` is `'kind'` where it was `'key'`. A shape that is in no pair may describe the documents of another model, so do not compare its fields with anything.

To group the shapes of one validator by root model, compare their `root`, which is the same object for every variant of a root model, in place of `rootIndex`.
