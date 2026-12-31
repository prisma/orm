---
changes:
  - id: stream-statement-replaced-by-query-statement
    summary: Optional, except for a body that catches errors. `streamStatement` is deprecated. A runtime of your own can run a query with `queryStatement`, whose rows an awaited result takes at once.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - "\\bstreamStatement\\b"
  - id: result-from-generator-deprecated
    summary: Optional. `new AsyncIterableResult(generator)` is deprecated. Pass a function that gets the rows, which an awaited result then takes at once, or keep the generator with `AsyncIterableResult.fromGenerator`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - "\\bnew AsyncIterableResult\\b"
        - "\\bextends AsyncIterableResult\\b"
---

## `stream-statement-replaced-by-query-statement`

This concerns only a package that has a runtime of its own and calls `streamStatement` from `@prisma/orm-framework/components/runtime`. The function keeps working, but three rare cases changed. Check them first, whether or not you replace it:

- **The body catches an error that the caller threw in** with `throw(error)`, and then returns or yields another row. The statement now ends as `stopped`, and the caller gets its error back. Before, the caller got the row, or a success.
- **The body catches an error while it is being closed, and then yields a row.** The row is dropped and the statement ends. Before, the statement went on, and after a `break` in the caller's loop it never ended.
- **The body returns an iterator that has no `throw` method.** `throw(error)` now rejects with that error. Before, it rejected with a `TypeError`.

To replace it, move the options into `begin`, and call `run.openRows` where the body called `run.runQuery`. The function that decoded a row in the body becomes the third argument:

```ts
// Before
const rows = streamStatement({ middleware, plan, context, parent }, async function* (run) {
  const exec = await lowerAndEncode(plan, run);
  for await (const row of run.runQuery(exec, () => driver.query(exec))) yield decode(row);
});

// After
return queryStatement({
  begin: () => ({ middleware, plan, context, parent }),
  open: async (run) => {
    const exec = await lowerAndEncode(plan, run);
    return run.openRows(exec, () => driver.query(exec), (row) => decode(row));
  },
});
```

`queryStatement` returns an `AsyncIterableResult`, which can be read once. An object from `streamStatement` ran the statement again for each loop over it, so where you loop over one twice, call `queryStatement` for each. `begin` is called on the first read. Work that belongs after the last row goes into the optional `ended`, and work that has to run in any case, also when `begin` threw, into the optional `closed`.

Releases before this one have no `queryStatement`, so a package that uses it no longer accepts them.

## `result-from-generator-deprecated`

`new AsyncIterableResult(generator)` keeps working, with the same types, and is deprecated. A result that is made from a generator is read row by row, also when somebody awaits it. Pass a function that gets the rows, and an awaited result takes them all at once:

```ts
// Before
async function* rows() {
  const session = await openSession();
  try {
    yield* session.query(plan);
  } finally {
    await session.release();
  }
}
return new AsyncIterableResult(rows());

// After
return new AsyncIterableResult(async () => {
  const session = await openSession();
  return { rows: () => session.query(plan), close: () => session.release() };
});
```

- When you only pass on the rows of another result, return it: `new AsyncIterableResult(() => runtime.query(plan))`.
- When you have to wait for each row, for example to decrypt it, keep the generator: `AsyncIterableResult.fromGenerator(rows())`.
- A class that extends `AsyncIterableResult` calls `super(() => AsyncIterableResult.fromGenerator(generator))`, or goes on passing the generator.
- A class that changes rows in an iterator of its own, for example to mask a value, changes them only for loops and for layers around it. As before, `await`, `toArray()` and `first()` give the rows unchanged. Override `toArray()`, too, or change the rows with `mapRows`.

`close` gets how the reading ended, which a `finally` can't tell: `(end) => end.outcome === 'succeeded' || end.outcome === 'stopped' ? session.release() : session.destroy()`. Write it this way round, because a later release may add an outcome, and after one that you don't know, a connection must not be reused. Releases before this one take only a generator.
