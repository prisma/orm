---
changes:
  - id: stream-statement-replaced-by-statement-rows
    summary: Optional, except for a body that catches errors. `streamStatement` is deprecated. A runtime of your own can run a query with `StatementRows`, whose rows an awaited result reads in one call.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - "\\bstreamStatement\\b"
---

## `stream-statement-replaced-by-statement-rows`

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
const rows = new StatementRows({
  begin: () => ({ middleware, plan, context, parent }),
  open: async (run) => {
    const exec = await lowerAndEncode(plan, run);
    return run.openRows(exec, () => driver.query(exec), (row) => decode(row));
  },
});
return new AsyncIterableResult(rows);
```

A `StatementRows` can be read once. An object from `streamStatement` ran the statement again for each loop over it, so where you loop over one twice, make a new `StatementRows` for each. Make only one `AsyncIterableResult` from each `StatementRows`, too: when the first read of one result is still sending the statement, a read of another over the same `StatementRows` rejects with `RUNTIME.ITERATOR_CONSUMED`. `begin` is called on the first read. Work that belongs after the last row goes into the optional `ended`, and work that has to run in any case, also when `begin` threw, into the optional `closed`.

Releases before this one have no `StatementRows`, so a package that uses it no longer accepts them.
