---
changes:
  - id: sql-family-for-in-define-config
    summary: |
      Only for a package that adds a SQL database and has a `defineConfig` of its own. The SQL family now has a model attribute `@@view`. In a project with an extension that has a `@@view` too, the extension's wins, but the editor, and with some extensions every command, fails on the Prisma schema unless the config's `family` comes from `sqlFamilyFor`, a new function in `@prisma/orm-family-sql/family/control`. Call it in your `defineConfig`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '@prisma/orm-family-sql/family/control'
---

## `sql-family-for-in-define-config`

Change this only where your package returns a config with the SQL family, usually in the `defineConfig` of its `/config` module. Pass the family and the project's extensions through `sqlFamilyFor`:

```ts
import sql, { sqlFamilyFor } from '@prisma/orm-family-sql/family/control';

// Before
family: sql,
extensions,

// After
family: sqlFamilyFor(sql, extensions),
extensions,
```

`extensions` is a list, so pass `[]` when the project has none. The function returns the family you gave it unless an extension has a `@@view`. An extension that adds no database needs no change.
