---
changes:
  - id: update-all-explicit-type-argument
    summary: |
      `updateAll` and `updateAndCount` on an ORM collection now have two type parameters, because they also take a callback. A call that passes one explicit type argument, such as `drafts.updateAll<typeof drafts>({ ... })`, no longer compiles (TS2558). Remove the type argument: TypeScript infers both. Calls without a type argument do not change.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\.(?:updateAll|updateAndCount)\s*<'
---

# `updateAll` and `updateAndCount` take no explicit type argument

## `update-all-explicit-type-argument`

`updateAll` and `updateAndCount` now take either the object they took before or a callback that returns it, so they have two type parameters: the collection the call is made on, which TypeScript infers from `this`, and the values the callback returns. A call that passed one explicit type argument fails to compile with `TS2558: Expected 2 type arguments, but got 1`.

In each file the detection matches, first check that the call is made on a Prisma ORM collection, such as `db.orm.public.Post.where(...)` or a variable that holds one, and that it passes one type argument. Leave a method of the same name on another object alone. On such a call, remove the type argument. TypeScript infers both, and the call does what it did before:

```ts
// before: the type argument named the collection the call is made on
const drafts = db.orm.public.Post.where({ draft: true });
await drafts.updateAll<typeof drafts>({ draft: false });
// after
await drafts.updateAll({ draft: false });
```

Nothing changes at run time.
