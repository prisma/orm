---
changes:
  - id: orm-fns-comparison-takes-field-input-type
    summary: |
      In an ORM callback, `fns.eq`, `fns.ne`, `fns.gt`, `fns.gte`, `fns.lt`, `fns.lte`, `fns.in` and `fns.notIn` now type a plain value compared with a model field as that field's input type, such as an enum's member union, as `p.status.eq(...)` and the `where` shorthand object already did. A value that is not of that type, such as `fns.eq(p.status, 'NOT_A_MEMBER')`, no longer compiles. Do not edit such a call: report it to the user with the value or narrowing you would propose, note that the condition would then match different rows than before, and ask.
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

A new type error on a call to `fns.eq`, `fns.ne`, `fns.gt`, `fns.gte`, `fns.lt`, `fns.lte`, `fns.in` or `fns.notIn` marks a condition that compiled before. On a column that stores the members as text, a value that is not a member:

- in `fns.eq` and `fns.in` matched no row;
- in `fns.ne` and `fns.notIn` excluded no row;
- in `fns.gt`, `fns.gte`, `fns.lt` and `fns.lte` was compared in text order and can match rows.

Do not edit such a call and do not remove the condition. Report each call that no longer compiles to the user, say which value or narrowing you would propose, say that the condition would then match different rows than before, which before `updateAll` or `deleteAll` changes which rows are written, and ask. This holds for a literal and for a variable of a wider type, such as `string`.

Nothing changes at run time.
