---
changes:
  - id: contributed-method-keeps-its-condition
    summary: |
      The SQL ORM client refuses a call to a contributed collection method (`using.<name>(…)`) when an argument was passed as `undefined`, with `ORM.ARGUMENT_INVALID` (`problem: 'undefined-argument'`, `meta.argument` its position), before the method body runs. An argument left out is still allowed. A method that reads a value out of an object argument must refuse an `undefined` field itself.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bCollectionMethodContribution\b'
        - '\bCollectionMethodBody\b'
  - id: operation-with-undefined-parameter
    summary: |
      The SQL ORM client throws `ORM.ARGUMENT_INVALID` (`problem: 'undefined-comparison-value'`) when a field operation or a `fns` operation an extension registers builds an expression that binds a parameter to `undefined`. An argument left out is unaffected only where the operation's implementation skips binding it; an operation that binds every argument, such as pgvector's `cosineDistance`, still refuses one left out.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bqueryOperations\b'
        - '\bSqlOperationEntry\b'
---

## `contributed-method-keeps-its-condition`

No change is needed for a method whose arguments are values: the ORM client now refuses an argument passed as `undefined`, and a method body only receives the arguments the caller passed, so `args.length` still tells an optional argument left out from one that was given. Remove any check of your own that only re-tests this.

A method that takes an object of options and adds a condition for one of its fields must refuse that field when it is present and `undefined`; the client sees the object, not its fields:

```ts
// Before
return options.maxDistance === undefined ? ordered : ordered.where((model) => distance(model).lt(options.maxDistance));

// After
if ('maxDistance' in options && options.maxDistance === undefined) {
  throw structuredError('ORM.ARGUMENT_INVALID', `Cannot call ${method} on ${modelName}: maxDistance is undefined`, {
    fix: 'Leave maxDistance out to order without a limit, or pass a number.',
    meta: { model: modelName, method, argument: 0, field: 'maxDistance', problem: 'undefined-argument' },
  });
}
return options.maxDistance === undefined ? ordered : ordered.where((model) => distance(model).lt(options.maxDistance));
```

`methodsFor(model)` receives the model, so pass `model.name` into the function that builds the method body for the message.

## `operation-with-undefined-parameter`

No change is needed when the operation binds only the arguments it was given. An operation that binds a parameter for an argument or option the caller left out, such as `toExpr(options.limit, codec)` with no `limit`, or pgvector's `cosineDistance()` with no vector, now throws through the ORM client: bind an optional argument only when it was given. If an operation's tests passed `undefined` for an argument and expected a result, they now get `ORM.ARGUMENT_INVALID` through the ORM client; pass a valid operand, and leave the argument out only where the operation skips binding it when it is missing.
