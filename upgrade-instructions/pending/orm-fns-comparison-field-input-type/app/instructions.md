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

Each field of the model accessor that an ORM callback receives, such as `p` in `db.Post.where((p, { fns }) => ...)` from `@prisma/orm-postgres/orm-client`, now carries the field's input type from the contract. The comparisons of `fns` read it, so a plain value compared with the field must be of that type. For an enum field, that is one of its members:

```ts
db.Post.where((p, { fns }) => fns.eq(p.status, 'NOT_A_MEMBER'));
```

This compiled before and no longer compiles. It is the same check that `p.status.eq('NOT_A_MEMBER')` and `where({ status: 'NOT_A_MEMBER' })` already made.

For each new type error on a call to `fns.eq`, `fns.ne`, `fns.gt`, `fns.gte`, `fns.lt`, `fns.lte`, `fns.in` or `fns.notIn`:

- If the value is a literal that is not a member, the code compared with a value the column never holds. Replace it with the member the code means, or remove the condition.
- If the value is a variable of a wider type, such as `string`, check it against the field's members before the query and pass the narrowed value.

Nothing changes at run time.
