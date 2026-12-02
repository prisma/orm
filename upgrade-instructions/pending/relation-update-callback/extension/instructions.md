---
changes:
  - id: relation-update-callback
    summary: |
      A relation's nested `update` and `updateAll` take a callback that returns the values to set. On a relation the record holds the key for, such as `Post.author`, `update` used to accept any function, which updated nothing; such a function is now the callback, and what it returns is checked and applied, so a function that returns no update values, such as `author.update(() => 1)`, no longer compiles.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\.update\(\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*=>|[\w$]+\s*=>)'
---

# A relation's `update` and `updateAll` take a callback

## `relation-update-callback`

Inside a relation callback of `update()`, such as `db.orm.public.Post.where({ id: 1 }).update({ author: (author) => author.update(...) })`, a relation's `update` and `updateAll` now take either the object of values they took before or a callback `(model, { fns, indexes }) => values`. On a relation whose foreign key the record holds, such as `Post.author`, `update` used to accept any function in place of the object, and the call then updated nothing. Such a function is now the callback: TypeScript checks the object it returns against the related model's fields, and the values it returns are written.

In each file the detection matches, check that the call is a relation's `update` inside a relation callback of `update()`; leave other methods named `update` alone. For each such call that passes a function:

- When the function returns no object of update values, the call no longer compiles. It updated nothing before; remove the relation's entry from the `update()` data, or pass the values to set.
- When the function returns an object of update values, the call compiles and now writes those values, where before it wrote nothing. Keep it when that is what the code means; otherwise remove the relation's entry.

Calls that pass an object do not change.
