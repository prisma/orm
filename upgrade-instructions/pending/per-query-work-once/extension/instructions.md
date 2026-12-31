---
changes:
  - id: codec-parameters-are-a-copy
    summary: |
      Writing to the codec reference that `codecRefForColumn()` returns throws. And a default that a codec's factory writes to the column's type parameters no longer reaches the contract. Both were already ruled out in 8.0.1: the reference by its `readonly` types, the contract because it doesn't change after it is made.
---

## `codec-parameters-are-a-copy`

This applies only to an extension that does one of these two. Neither was supported in 8.0.1: a codec reference is `readonly` in its types, also in its `typeParams`. And a contract doesn't change after it is made ([ADR 096](https://github.com/prisma/orm/blob/main/docs/architecture%20docs/adrs/ADR%20096%20-%20TS-authored%20contract%20parity%20%26%20purity%20rules.md)), as the `readonly` types in `contract.d.ts` show.

- **Writing to a codec reference throws a `TypeError`,** because all queries share one frozen reference for each column. Make a copy and change that:

```ts
const ref = codecDescriptors.codecRefForColumn('public', 'Doc', 'embedding');
if (ref === undefined) throw new Error('The contract has no such column.');
const params = ref.typeParams as { length: number; metric?: string };
// Before
params.metric = 'l2';
// After
const changed = { ...ref, typeParams: { ...params, metric: 'l2' } };
```

- **A factory that fills in a default,** as in `params.metric ??= 'l2'`, still works, and the codec has the default. But the contract and the codec references keep the parameters as they were written. Where your code reads the parameters from there, fill in the default, too:

```ts
const params = ref.typeParams as { length: number; metric?: string };
// Before: relied on the factory having written `metric`
const before = params.metric;
// After
const metric = params.metric ?? 'l2';
```
