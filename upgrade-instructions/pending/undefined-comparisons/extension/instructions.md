---
changes:
  - id: contributed-method-keeps-its-condition
    summary: |
      A collection method a package contributes to the SQL ORM client must not drop a condition because an argument is `undefined`. Check an optional argument by how many arguments were passed, and throw `ORM.ARGUMENT_INVALID` with `problem: 'undefined-comparison-value'` when it was passed as `undefined`. pgvector's `_nearest` and PostgreSQL's full-text methods now do.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bCollectionMethodContribution\b'
        - '\bCollectionMethodBody\b'
  - id: operation-with-undefined-parameter
    summary: |
      The SQL ORM client throws `ORM.ARGUMENT_INVALID` (`problem: 'undefined-comparison-value'`) when a field operation or a `fns` operation an extension registers builds an expression that binds a parameter to `undefined`. An option left out binds no parameter and is unaffected.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bqueryOperations\b'
        - '\bSqlOperationEntry\b'
---

## `contributed-method-keeps-its-condition`

In each contribution's method body, find an argument that decides whether the method adds a `where`. Read whether it was given from the argument count, not from its value, and refuse an `undefined` that was passed. `methodsFor(model)` receives the model, so pass `model.name` into the function that builds the method body:

```ts
// Before
function nearestMethod(field: string): CollectionMethodBody {
  return (collection, ...args) => {
    const [vector, maxDistance] = args;
    const ordered = collection.orderBy((model) => distance(model, vector).asc());
    return maxDistance === undefined ? ordered : ordered.where((model) => distance(model, vector).lt(maxDistance));
  };
}

// After
function nearestMethod(modelName: string, field: string): CollectionMethodBody {
  const method = `${field}_nearest`;
  return (collection, ...args) => {
    const [vector, maxDistance] = args;
    if (args.length > 1 && maxDistance === undefined) {
      throw structuredError('ORM.ARGUMENT_INVALID', `Cannot filter ${modelName} with ${method}: maxDistance was passed as undefined`, {
        fix: 'Leave maxDistance out to order without a limit, or pass a number.',
        meta: { model: modelName, method, argument: 'maxDistance', problem: 'undefined-comparison-value' },
      });
    }
    const ordered = collection.orderBy((model) => distance(model, vector).asc());
    return maxDistance === undefined ? ordered : ordered.where((model) => distance(model, vector).lt(maxDistance));
  };
}
```

`methodsFor` then calls `nearestMethod(model.name, name)`. A required argument that is `undefined`, such as the vector here, is refused the same way.

## `operation-with-undefined-parameter`

No change is needed when the operation binds each argument it was given. An operation that binds a parameter for an option the caller left out, such as `toExpr(options.limit, codec)` with no `limit`, now throws through the ORM client; bind it only when it was given. If an operation's tests passed `undefined` for an argument and expected a result, they now get `ORM.ARGUMENT_INVALID` through the ORM client; leave the argument out instead.
