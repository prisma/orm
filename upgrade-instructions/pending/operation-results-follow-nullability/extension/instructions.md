---
changes:
  - id: operation-signatures-state-nullability
    summary: |
      A query operation now says in its signature when its result is null. An extension whose operation declares `nullable: false` for operands that can be null keeps compiling, but gives its users the wrong type: PostgreSQL returns null when an argument of a `STRICT` function is null. Give such an operation two overloads: first the operands that cannot be null with `nullable: false`, then operands of any nullability with `nullable: true`, in that order, because the ORM's field methods read the last two overloads, and with the same result codec in both. In the implementation, replace `returns: { codecId, nullable: false }` with `returns: returnsNullOnNullInput(codecId, [self, other])`, imported from `@prisma/orm-family-sql/relational-core/expression` beside `buildOperation`, passing the operands as the caller gave them, before `toExpr`. Annotate the implementation's parameters, for example as `unknown`, because TypeScript does not infer them from overloads. Declare both overloads on the operation's type: the compiler does not report a missing one. An operation can have at most four overloads, because the ORM's `fns` keeps only the last four. An operation that can return null for operands that are not null declares `nullable: true` in one signature. An operation that never returns null needs no change.
    detection:
      glob: "**/*.{ts,mts,cts}"
      matches:
        - 'returns:\s*\{[^}]*nullable:\s*false'
        - 'Expression<\{[^}]*nullable:\s*false'
---
