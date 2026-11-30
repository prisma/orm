---
changes:
  - id: mongo-validator-inputs-take-declared-collections
    summary: |
      `deriveCollectionValidators` and `mongoContractRefusalsOf` from `@prisma/orm-family-mongo/contract` no longer take `controlPolicies`. They take the contract's collections and its default control policy (`DeclaredCollections`): `collections`, each collection's `control` and `options` keyed by name, and `defaultControlPolicy`. A collection whose control policy is `managed` gets a validator, unless its options set `timeseries`, since MongoDB refuses a validator on a time-series collection.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\b(?:deriveCollectionValidators|mongoContractRefusalsOf)\s*\('
---

Replace `controlPolicies` with the collections themselves and the default control policy:

```ts
// before
deriveCollectionValidators({
  models,
  lookups,
  storage,
  valueSets,
  controlPolicies: {
    collections: { readings: 'managed' },
    defaultControlPolicy,
  },
});

// after
deriveCollectionValidators({
  models,
  lookups,
  storage,
  valueSets,
  collections: {
    readings: { control: 'managed', options: { timeseries: { timeField: 'at' } } },
  },
  defaultControlPolicy,
});
```

Pass each collection as the contract declares it, so a time-series collection's `options` reach the call.
