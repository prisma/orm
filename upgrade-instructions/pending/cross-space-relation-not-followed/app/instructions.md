---
changes:
  - id: cross-space-relation-not-followed
    summary: |
      A contract built with the TypeScript builder and used without emitting now types a relation into another contract space, such as `rel.belongsTo(AuthUser, …)` with `AuthUser` from `@prisma/orm-extension-supabase/contract`, as `never`, as the emitted `contract.d.ts` already did. So `include`, a relation filter in `where` and a nested write through that relation no longer compile. At run time such calls failed, or, when the application has its own model with the same namespace and name, read that model's table and returned wrong rows. They now fail with `ORM.RELATION_OTHER_SPACE`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '@prisma/orm-extension-supabase/contract'
---

## `cross-space-relation-not-followed`

For every file matched by `detection`, and the files that query the models it defines:

1. Find each `include`, relation filter in `where` and nested write that goes through a relation whose target is a model of another contract space, such as Supabase's `AuthUser`.
2. Remove it. Use the relation's foreign key field, such as `userId`, by value instead.
