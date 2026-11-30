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

Each field of the model accessor that an ORM callback receives, such as `p` in `collection.where((p, { fns }) => ...)` from `@prisma/orm-postgres/orm-client`, now has the type-only `input` member when the contract has a `FieldInputTypes` entry for the field. The comparisons of `fns` read it, so in extension code that queries a contract with such entries, for example in its tests, a plain value compared with the field must be of the field's input type:

```ts
collection.where((p, { fns }) => fns.eq(p.status, 'NOT_A_MEMBER'));
```

This compiled before and no longer compiles. Code that queries a contract without `FieldInputTypes` is not affected.

A new type error marks a condition that already ran. On a column that stores the members as text, with a value that is not a member, `fns.eq` and `fns.in` matched no row, `fns.ne` and `fns.notIn` matched every row whose value is not `NULL`, and `fns.gt`, `fns.gte`, `fns.lt` and `fns.lte` compared the text order of the values. Do not change which rows the query reaches, and do not remove the condition. Replace the value with the member the code means only when that is evident, for example a misspelled member. When the value is a variable of a wider type, such as `string`, or the code's intent cannot be told, stop and ask the user.

Nothing changes at run time.
