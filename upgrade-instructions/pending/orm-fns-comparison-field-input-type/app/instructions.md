---
changes:
  - id: orm-fns-comparison-takes-field-input-type
    summary: |
      In an ORM callback, `fns.eq`, `fns.ne`, `fns.gt`, `fns.gte`, `fns.lt`, `fns.lte`, `fns.in` and `fns.notIn` now type a plain value compared with a model field as that field's input type, such as an enum's member union, as `p.status.eq(...)` and the `where` shorthand object already did. A value that is not of that type, such as `fns.eq(p.status, 'NOT_A_MEMBER')`, no longer compiles. Replace the value only when the member the code means is evident, without changing which rows the query reaches; otherwise ask the user.
    detection:
      glob: "**/*.{ts,tsx,mts,cts}"
      matches:
        - '(?<![\w$])fns\.(?:eq|ne|gte?|lte?|in|notIn)\('
---

# `fns` comparisons on a model field take the field's input type

## `orm-fns-comparison-takes-field-input-type`

Each field of the model accessor that an ORM callback receives, such as `p` in `db.Post.where((p, { fns }) => ...)` from `@prisma/orm-postgres/orm-client`, now carries the field's input type from the contract. The comparisons of `fns` read it, so a plain value compared with the field must be of that type. For an enum field, that is one of its members:

```ts
db.Post.where((p, { fns }) => fns.eq(p.status, 'NOT_A_MEMBER'));
```

This compiled before and no longer compiles. It is the same check that `p.status.eq('NOT_A_MEMBER')` and `where({ status: 'NOT_A_MEMBER' })` already made.

A new type error on a call to `fns.eq`, `fns.ne`, `fns.gt`, `fns.gte`, `fns.lt`, `fns.lte`, `fns.in` or `fns.notIn` marks a condition that already ran. On a column that stores the members as text, with a value that is not a member:

- `fns.eq` and `fns.in` matched no row.
- `fns.ne` and `fns.notIn` matched every row whose value is not `NULL`.
- `fns.gt`, `fns.gte`, `fns.lt` and `fns.lte` compared the text order of the values, and can match rows.

Do not change which rows the query reaches, and do not remove the condition: before `updateAll` or `deleteAll` that would change which rows are written. Replace the value with the member the code means only when that is evident, for example a misspelled member. When the value is a variable of a wider type, such as `string`, or the code's intent cannot be told, stop and ask the user.

Nothing changes at run time.
