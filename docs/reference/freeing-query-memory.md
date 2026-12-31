---
type: Guide
title: "Freeing the memory of a finished query"
description: "How to write code that runs for every query, statement or row, so that the rows of a finished query are freed soon: which five patterns to avoid, such as a getter in an object literal, what to write instead, and why the JavaScript engine otherwise keeps the rows in memory."
x-belongs-to: "/design/subjects/runtime-and-middleware.md"
---

# Freeing the memory of a finished query

> **This page isn't binding.** It belongs to [Runtime and middleware](../design/subjects/runtime-and-middleware.md), where you find what has been decided. <!-- recall -->

For contributors who write code that runs for every query, statement or row. The lint rule `no-per-call-hidden-class` and the memory test of the PostgreSQL client send you here.

## The problem

This function runs once for each query, when all rows have arrived. It looks harmless, but it keeps the rows in memory long after the query has finished:

```ts
function resultOf(rows: Row[]) {
  return {
    get rowCount() {
      return rows.length;
    },
  };
}
```

When a query has finished, nothing uses its objects any more: its SQL, its rows, its promises. The JavaScript engine should then free them soon and cheaply. Here it can't free them soon, because it creates a separate record for each object with such a getter. The record refers to the getter, and the getter uses the rows. The record, called a hidden class, is cleaned up only rarely. Until then the rows stay in memory, and the application spends more CPU time on garbage collection.

Prisma had several such places. When we removed them, reading one row took about 20% less CPU time, and reading an order with its items about 26% less. Reading 50 rows did not get measurably faster, because most of the time there goes into handling the rows. We measured this with Node and PostgreSQL in December 2026.

## What to write instead

Don't use these five patterns in code that runs for every query, statement or row. Code that runs once, for example when a client is created, may use them.

| | Avoid | Write instead |
|---|---|---|
| 1 | A getter or setter in an object literal, or a call to `Object.defineProperty` with a getter function that is created for each query | A plain property, a getter on a class, or a getter function that all objects share. See "Replacing a getter" |
| 2 | A generator function that is created again for each query | A generator method on a class, or a generator function at module level. See "Replacing a generator function" |
| 3 | An object that is created for each query and used as a prototype, as in `Object.create(context)` | A new object with copies of the members, as `withTransactionMembers` in [`sql-runtime.ts`](../../packages/2-sql-family/5-runtime/src/sql-runtime.ts) makes. If a plain property of `context` changes later, the copy keeps the old value |
| 4 | A `WeakMap` entry whose value refers to its key, such as `transactions.set(driverTransaction, { driverTransaction })`, where each transaction adds an entry | Delete the entry when it is no longer needed. Or store the value on an object that the code already passes as an argument, as `TransactionQueryable` in [`runtime-transaction.ts`](../../packages/2-sql-family/5-runtime/src/runtime-transaction.ts) does |
| 5 | A function that is created for each query and assigned straight to a property, as in `query.callback = () => { … }`, also in a constructor | Give the function a name first: `const callback = () => { … }; query.callback = callback`. A function in an object literal, in a class field or passed as an argument does no harm |

### Replacing a getter

**If the value doesn't change after the object is created,** use a plain property. In the example above, that is `{ rowCount: rows.length }`.

**If the value can change,** for example because rows are still being added, use a getter on a class:

```ts
class Result {
  constructor(private readonly rows: Row[]) {}

  get rowCount() {
    return this.rows.length;
  }
}
```

**If the value can change and callers may copy the object with `{ ...result }`,** a class getter doesn't work, because the copy has no `rowCount`. Use one getter function that all objects share. In SQL packages, `sharedGetter` from `@internal/sql-relational-core/family-wiring` does this. Call it once, at module level. It returns a function that adds the property to an object, and stores `rows` on that object for the getter to read:

```ts
const withRowCount = sharedGetter('rowCount', (rows: Row[]) => rows.length);

function resultOf(rows: Row[]) {
  return withRowCount({}, rows);
}
```

A copy made with `{ ...result }` then has the value from the moment of copying. In a package that can't import `sharedGetter`, write a small function like it; see [`shared-getter.ts`](../../packages/2-sql-family/4-lanes/relational-core/src/shared-getter.ts).

### Replacing a generator function

Instead of this, which creates `read` again for each query:

```ts
function rowsOf(cursor: Cursor) {
  const read = async function* () {
    yield* cursor;
  };
  return read();
}
```

write one generator function at module level, and pass it what it needs:

```ts
async function* rowsOf(cursor: Cursor) {
  yield* cursor;
}
```

## Why it happens

V8, the JavaScript engine in Node, puts new objects in a small area of memory, the young generation, which it cleans often and cheaply. Objects that stay in use are moved to a large area, the old generation, which it cleans rarely. While it cleans the small area, V8 doesn't check whether the objects in the large area are still needed. So whatever they refer to is kept, too, even if nothing needs them any more, and V8 has to move it to the large area as well. That work is the extra CPU time.

A hidden class is V8's record of which properties an object has, where they are stored and what its prototype is. V8 puts it in the large area. Objects of the same shape normally share one, which is why a class getter or a shared getter does no harm. Each pattern puts something into the large area for every query:

- **Pattern 1:** a new getter function needs a new hidden class, which refers to that getter.
- **Pattern 2:** V8 creates a hidden class for the objects that a generator function returns. It refers to the generator function.
- **Pattern 3:** a new prototype needs a new hidden class, which refers to that prototype.
- **Pattern 4:** the `WeakMap` holds its keys weakly, but when V8 cleans the small area, it counts the value as still in use, even if nothing else uses the key. If the value refers to the key, the key is then in use as well, so the entry stays until V8 cleans the large area.
- **Pattern 5:** V8 expects that a function which is assigned straight to a property is a method that is defined once, and puts it in the large area. The function refers to everything it uses. V8 stops doing this for code that it has optimised, but in an application that runs many different queries that may never happen.

A library can do this too. `pg` assigns such a function in `client.query()` when it is asked for a promise, and the function refers to the result. So the PostgreSQL driver takes the rows out of a result of `pg` as soon as it has them, with `removeRowsFromResult` in [`pg-result-rows.ts`](../../packages/3-targets/postgres/3-driver/src/pg-result-rows.ts). It leaves them there when other code may see the result, for example because it wraps `query`. The [driver's README](../../packages/3-targets/postgres/3-driver/README.md#rows-are-taken-out-of-pgs-result) has the three rules. The SQL text and the parameters of the statement still stay in memory: a write of 1,000 rows with five columns leaves about 200 KB behind until V8 cleans the large area.

## Which JavaScript runtimes this applies to

Every runtime that is built on V8. In a small test, the first four patterns kept memory in Node 24 and in Deno 2.9. We tried one alternative for each: a class getter, a generator function at module level, a plain object, and deleting the entry. None of these kept memory. Cloudflare Workers use V8, too, but we have not measured there. Bun uses another engine, JavaScriptCore, and we have not measured whether it keeps this memory.

## How we check it

- The lint rule [`no-per-call-hidden-class`](../../biome-plugins/no-per-call-hidden-class.grit) reports patterns 1, 2 and 5 in most packages that run for every SQL query. The last lines of the rule list the packages. It misses some cases, such as a getter function that is stored in a variable first. If the code runs only once, the rule's message says how to allow the exception.
- The [memory test](../../packages/3-targets/postgres/9-facade/test/memory-kept-per-call.test.ts) runs queries in Node with the PostgreSQL client. A few lines of code stand in for the database. It fails when a finished query keeps 500 bytes or more in the large area, whatever the cause. It also runs statements through `pg` itself, where it allows 4,000 bytes, enough for the text and the parameters but not for the rows.

Neither check covers the MongoDB runtime, which still creates generator functions for each query. The advice applies to new code there, too.

## When the memory test fails

The failure message starts with the name of the case, such as `read` or `transaction`. Look first for the five patterns in what your change added to the code that runs for that case.

Run all commands below from the repository root. The test measures the built packages, so build before you run it again:

```bash
pnpm build
pnpm --filter @internal/postgres test test/memory-kept-per-call.test.ts
```

If you don't find the cause by reading, V8 can log every hidden class it creates. The next commands run only one case. Replace `read`, at the end of the `node` line, with the case that failed. They write a log of 100 MB or more, and count its entries by their position in the code:

```bash
mkdir -p wip
node --log-maps --logfile=wip/maps.log --no-logfile-per-isolate packages/3-targets/postgres/9-facade/test/support/memory-kept-per-call.mjs read
grep '^map,' wip/maps.log | cut -d, -f2,7,8,9 | sort | uniq -c | sort -rn | head -20
```

`map` is V8's name for a hidden class. We added a getter in an object literal to the runtime to show the result, which then starts like this:

```text
  20999 NormalizeCached,1955,49,AccessorsOverwritingNonAccessors
   7655 Transition,3,1,
```

The first number is the count, and the two numbers after the first word are the line and the column. You can ignore the words. The script runs each case 21,000 times, so a count of about 21,000, or a multiple of it, belongs to code that runs for every query. Here that is line 1955, column 49. You can ignore counts well below 21,000, such as the second one.

The log doesn't name the file. This prints line 1955 of the built files in this repository. Look for a line with one of the patterns at column 49:

```bash
find packages -path '*/dist/*.mjs' -not -path '*/node_modules/*' -not -path 'packages/9-public/*' -exec awk 'FNR==1955 {print FILENAME": "$0}' {} +
```

- **If no printed line fits,** the position may be in a dependency, such as the database driver, or in Node itself.
- **If several positions have high counts,** save the counts, do the same on `main` after a build there, and compare. Line numbers can differ between the two, so compare the code at the positions.
- **If no position stands out,** check each `WeakMap` that your change writes to, because the log doesn't show `WeakMap` entries. Nor does it show functions that are assigned to a property (pattern 5). Then look for anything else that lives longer than a query and collects objects, such as an array or a cache at module level.
