---
changes:
  - id: orm-fns-comparison-takes-field-input-type
    summary: |
      In an ORM callback, `fns.eq`, `fns.ne`, `fns.gt`, `fns.gte`, `fns.lt`, `fns.lte`, `fns.in` and `fns.notIn` now type a plain value compared with a model field as that field's input type, such as an enum's member union, as `p.status.eq(...)` and the `where` shorthand object already did. A value that is not of that type, such as `fns.eq(p.status, 'NOT_A_MEMBER')`, no longer compiles. Pass a value of the field's input type.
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

This compiled before and no longer compiles. Replace the value with one of the field's input type, such as an enum member, or narrow a wider variable before the query. Code that queries a contract without `FieldInputTypes` is not affected.

Nothing changes at run time.
