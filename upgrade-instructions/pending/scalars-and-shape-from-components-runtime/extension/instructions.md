---
changes:
  - id: scalars-and-shape-from-components-runtime
    summary: |
      `@prisma/orm-family-sql/contract`, `@prisma/orm-family-sql/contract/types` and `@prisma/orm-family-mongo/contract` no longer re-export `Scalars` and `Shape`. Import them from `@prisma/orm-framework/components/runtime`, which declares them; the types do not change.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:Shape|Scalars)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-family-sql/contract(?:/types)?['\"`]"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-family-sql/contract(?:/types)?['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:Shape|Scalars)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:Shape|Scalars)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:Shape|Scalars)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:Shape|Scalars)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-family-mongo/contract['\"`]"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-family-mongo/contract['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:Shape|Scalars)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:Shape|Scalars)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:Shape|Scalars)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
---

# Import `Scalars` and `Shape` from the framework

## `scalars-and-shape-from-components-runtime`

Only a database's facade passes on another package's names, so the SQL and MongoDB families no longer re-export the framework's `Scalars` and `Shape`:

| Name | Before | After |
| --- | --- | --- |
| `Scalars`, `Shape` | `@prisma/orm-family-sql/contract/types`, `@prisma/orm-family-sql/contract` | `@prisma/orm-framework/components/runtime` |
| `Scalars`, `Shape` | `@prisma/orm-family-mongo/contract` | `@prisma/orm-framework/components/runtime` |

Change the import's path; the types do not change. An application imports them from its facade's `components/runtime` instead, as the application guide says.
