---
changes:
  - id: relation-update-callback
    summary: |
      A relation's nested `update` and `updateAll` take a callback that returns the values to set. `update` on a relation the record holds the key for, such as `Post.author`, and `update` and `updateAll` on a many-to-many relation used to accept any function and update nothing; such a function is now the callback, so its result is checked and written. Remove a call whose function does not return an object, such as `author.update(() => 1)`, which no longer compiles. Do not edit a call whose function returns an object other than `{}`, which now writes where it wrote nothing: report it to the user and ask. Reading the `data` member of an `update` or `updateAll` descriptor needs a `typeof data !== 'function'` check.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\.update(?:All)?\(\s*(?:async\s+)?(?:function\b|(?:<[^>]*>\s*)?\([^)]*\)\s*(?::[^=]*)?=>|[\w$]+\s*=>)'
        - '\.update(?:All)?\(\s*[\w$.]+\s*\)'
---

# A relation's `update` and `updateAll` take a callback

## `relation-update-callback`

Inside a relation callback of `update()`, such as `db.orm.public.Post.where({ id: 1 }).update({ author: (author) => author.update(...) })`, a relation's `update` and `updateAll` now take either the object of values they took before or a callback `(model, { fns, indexes }) => values`. `update` on a relation whose foreign key the record holds, such as `Post.author`, and `update` and `updateAll` on a many-to-many relation used to accept any function in place of the object, and the call then updated nothing. Such a function is now the callback: TypeScript checks the object it returns against the related model's fields, and the values it returns are written.

In each file the detection matches, keep the calls made on a relation mutator: the argument of a relation callback of `update()`, or what its `where(...)` or `variant(...)` returns, wherever the call is written, such as in a helper that takes the mutator. Leave other methods of those names alone. When the argument is a name, look at its type or definition and keep the call only when it is a function. Report to the user a call whose argument you cannot resolve to a function or an object. For each kept call that passes a function:

- When the function does not return an object, such as `() => 1`, the call no longer compiles. It wrote nothing before, so removing it keeps what the code did: remove that operation from what the relation callback returns, or the relation's entry from the `update()` data when it was the only operation. Report each call you removed to the user.
- When the function returns an object other than `{}`, the call compiles when each value fits its field and each key is a scalar field of the related model, and it now writes those values to the related rows it reaches, where before it wrote nothing. Do not edit such a call and do not keep it silently: report it to the user with the file, the relation and the values it returns, say that it wrote nothing before and will now write those values, and ask whether to keep it or remove it. A function that returns `{}` still writes nothing.

Calls that pass an object do not change. Code that reads the `data` member of an `update` or `updateAll` descriptor, such as `posts.updateAll({ title: 'x' }).data.title`, no longer compiles, because `data` may now be a function: check `typeof descriptor.data !== 'function'` before reading it.
