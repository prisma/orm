---
changes:
  - id: relation-update-callback
    summary: |
      A relation's nested `updateFirst` and `updateAll` take a callback that returns the values to set. `updateFirst` is the name `orm-update-first-delete-first` gives `update`, so the code may still say `update`. `updateFirst` on a relation the record holds the key for, such as `Post.author`, and `updateFirst` and `updateAll` on a many-to-many relation used to accept any function and update nothing; such a function is now the callback, so its result is checked and written. Remove a call whose function does not return an object, such as `author.updateFirst(() => 1)`, which no longer compiles. Do not edit a call whose function returns an object other than `{}`, which now writes where it wrote nothing: report it to the user and ask. Reading the `data` member of an `updateFirst` or `updateAll` descriptor needs a `typeof data !== 'function'` check, and a scalar field read from it also has the type `Expression`: report code that reads it as a plain value to the user.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\.update(?:First|All)?\(\s*(?:async\s+)?(?:function\b|(?:<[^>]*>\s*)?\([^)]*\)\s*(?::[^=]*)?=>|[\w$]+\s*=>)'
        - '\.update(?:First|All)?\(\s*[\w$.]+\s*\)'
---

# A relation's `updateFirst` and `updateAll` take a callback

## `relation-update-callback`

Inside a relation callback of `updateFirst()`, such as `db.orm.public.Post.where({ id: 1 }).updateFirst({ author: (author) => author.updateFirst(...) })`, a relation's `updateFirst` and `updateAll` now take either the object of values they took before or a callback `(model, { fns, indexes }) => values`. `updateFirst` is the name the change `orm-update-first-delete-first` gives `update`, on the collection and on the relation mutator; until that change is applied, the code says `update`, and everything below applies to it the same way. `updateFirst` on a relation whose foreign key the record holds, such as `Post.author`, and `updateFirst` and `updateAll` on a many-to-many relation used to accept any function in place of the object, and the call then updated nothing. Such a function is now the callback: TypeScript checks the object it returns against the related model's fields, and the values it returns are written.

In each file the detection matches, keep the calls made on a relation mutator: the argument of a relation callback of `updateFirst()`, or what its `where(...)` or `variant(...)` returns, wherever the call is written, such as in a helper that takes the mutator. Leave other methods of those names alone. When the argument is a name, look at its type or definition and keep the call only when it is a function. Report to the user a call whose argument you cannot resolve to a function or an object. For each kept call that passes a function:

- When the function does not return an object, such as `() => 1`, the call no longer compiles. It wrote nothing before, so removing it keeps what the code did: remove that operation from what the relation callback returns, or the relation's entry from the `updateFirst()` data when it was the only operation. Report each call you removed to the user.
- When the function returns an object other than `{}`, the call compiles when each value fits its field and each key is a scalar field of the related model, and it now writes those values to the related rows it reaches, where before it wrote nothing. Do not edit such a call and do not keep it silently: report it to the user with the file, the relation and the values it returns, say that it wrote nothing before and will now write those values, and ask whether to keep it or remove it. A function that returns `{}` still writes nothing.

Calls that pass an object do not change; the object form now also takes an expression for a scalar field. Code that reads the `data` member of an `updateFirst` or `updateAll` descriptor, such as `posts.updateAll({ title: 'x' }).data.title`, no longer compiles, because `data` may now be a function: check `typeof descriptor.data !== 'function'` before reading it. A scalar field read from it then also has the type `Expression`, as `orm-update-input-scalar-field-expression` describes for `MutationUpdateInput`; the type of `data` is not exported, so code that reads such a field as a plain value no longer compiles and has no type to switch to: report it to the user and ask.
