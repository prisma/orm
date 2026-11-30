---
changes:
  - id: mongo-validator-inputs-take-time-series-collections
    summary: |
      `deriveCollectionValidators` and `mongoContractRefusalsOf` from `@prisma/orm-family-mongo/contract` now take a required `timeSeriesCollections`: the names of the collections created as time-series collections, which get no validator because MongoDB refuses one on them. Pass the names of the collections whose options set `timeseries`, or `new Set()` when there are none.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\b(?:deriveCollectionValidators|mongoContractRefusalsOf)\s*\('
---

Add `timeSeriesCollections` beside `controlPolicies` in each call:

```ts
deriveCollectionValidators({
  models,
  lookups,
  storage,
  valueSets,
  controlPolicies,
  timeSeriesCollections: new Set(['readings']),
});
```
