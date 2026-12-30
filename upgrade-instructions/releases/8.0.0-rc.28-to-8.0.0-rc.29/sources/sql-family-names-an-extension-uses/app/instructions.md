---
changes:
  - id: sql-family-names-an-extension-uses
    summary: |
      Each SQL facade's `family-runtime` path no longer exports `StatementActivity` or `StatementEnded`. Import them from the same facade's `components/runtime`, which exports the same declarations.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:StatementActivity|StatementEnded)(?![\\w$])[^}]*\\}\\s*from\\s*['\"\\`]@prisma/orm-(?:postgres|mysql|mariadb|sqlite)/family-runtime['\"\\`]"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"\\`]@prisma/orm-(?:postgres|mysql|mariadb|sqlite)/family-runtime['\"\\`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:StatementActivity|StatementEnded)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:StatementActivity|StatementEnded)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:StatementActivity|StatementEnded)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
---

# `StatementActivity` and `StatementEnded` move to `components/runtime`

## `sql-family-names-an-extension-uses`

`@prisma/orm-postgres`, `@prisma/orm-mysql`, `@prisma/orm-mariadb` and `@prisma/orm-sqlite` forward the SQL family's runtime as `family-runtime`, which no longer exports `StatementActivity` or `StatementEnded`, the types a middleware's statement hooks receive. Each facade's `components/runtime` exports the same declarations. In every file the detection matches, change the import's path:

```ts
// Before
import type { StatementActivity, StatementEnded } from '@prisma/orm-postgres/family-runtime';

// After
import type { StatementActivity, StatementEnded } from '@prisma/orm-postgres/components/runtime';
```

Use your own database's facade in place of `@prisma/orm-postgres`. Other names you import from `family-runtime`, such as `SqlMiddlewareContext`, stay there.
