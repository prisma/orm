---
changes:
  - id: scalars-and-shape-from-components-runtime
    summary: |
      `@prisma/orm-family-sql/contract`, `@prisma/orm-family-sql/contract/types` and `@prisma/orm-family-mongo/contract` no longer re-export `Scalars` and `Shape`, and neither do the facade paths that forward them (`family-contract/types`, `family-contract` and `contract-types`). Import them from `@prisma/orm-framework/components/runtime`, which declares them; the types do not change.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:Shape|Scalars)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:postgres|sqlite|mysql|mariadb)/family-contract/types['\"`]"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:postgres|sqlite|mysql|mariadb)/family-contract/types['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:Shape|Scalars)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:Shape|Scalars)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:Shape|Scalars)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\(\\s*['\"`]@prisma/orm-(?:postgres|sqlite|mysql|mariadb)/family-contract/types['\"`]\\s*\\)\\s*\\.\\s*(?:Shape|Scalars)(?![\\w$])"
        - "export\\s+(?:type\\s+)?\\*\\s*(?:as\\s+[\\w$]+\\s+)?from\\s*['\"`]@prisma/orm-(?:postgres|sqlite|mysql|mariadb)/family-contract/types['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:Shape|Scalars)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-mongo/family-contract['\"`]"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-mongo/family-contract['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:Shape|Scalars)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:Shape|Scalars)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:Shape|Scalars)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\(\\s*['\"`]@prisma/orm-mongo/family-contract['\"`]\\s*\\)\\s*\\.\\s*(?:Shape|Scalars)(?![\\w$])"
        - "export\\s+(?:type\\s+)?\\*\\s*(?:as\\s+[\\w$]+\\s+)?from\\s*['\"`]@prisma/orm-mongo/family-contract['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:Shape|Scalars)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-(?:postgres|sqlite|mysql|mariadb|mongo)/contract-types['\"`]"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-(?:postgres|sqlite|mysql|mariadb|mongo)/contract-types['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:Shape|Scalars)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:Shape|Scalars)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:Shape|Scalars)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\(\\s*['\"`]@prisma/orm-(?:postgres|sqlite|mysql|mariadb|mongo)/contract-types['\"`]\\s*\\)\\s*\\.\\s*(?:Shape|Scalars)(?![\\w$])"
        - "export\\s+(?:type\\s+)?\\*\\s*(?:as\\s+[\\w$]+\\s+)?from\\s*['\"`]@prisma/orm-(?:postgres|sqlite|mysql|mariadb|mongo)/contract-types['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:Shape|Scalars)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-family-sql/contract(?:/types)?['\"`]"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-family-sql/contract(?:/types)?['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:Shape|Scalars)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:Shape|Scalars)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:Shape|Scalars)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\(\\s*['\"`]@prisma/orm-family-sql/contract(?:/types)?['\"`]\\s*\\)\\s*\\.\\s*(?:Shape|Scalars)(?![\\w$])"
        - "export\\s+(?:type\\s+)?\\*\\s*(?:as\\s+[\\w$]+\\s+)?from\\s*['\"`]@prisma/orm-family-sql/contract(?:/types)?['\"`]"
        - "(?:import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?|export\\s+(?:type\\s+)?)\\{[^}]*(?<![\\w$])(?:Shape|Scalars)(?![\\w$])[^}]*\\}\\s*from\\s*['\"`]@prisma/orm-family-mongo/contract['\"`]"
        - "import\\s+(?:type\\s+)?(?:[\\w$]+\\s*,\\s*)?\\*\\s*as\\s+([\\w$]+)\\s+from\\s*['\"`]@prisma/orm-family-mongo/contract['\"`][\\s\\S]*?(?:(?<![\\w$])\\1\\s*\\.\\s*(?:Shape|Scalars)(?![\\w$])|(?<![\\w$])\\1\\s*\\[\\s*['\"`](?:Shape|Scalars)['\"`]\\s*\\]|\\{[^}]*(?<![\\w$])(?:Shape|Scalars)(?![\\w$])[^}]*\\}\\s*=\\s*\\1(?![\\w$]))"
        - "import\\(\\s*['\"`]@prisma/orm-family-mongo/contract['\"`]\\s*\\)\\s*\\.\\s*(?:Shape|Scalars)(?![\\w$])"
        - "export\\s+(?:type\\s+)?\\*\\s*(?:as\\s+[\\w$]+\\s+)?from\\s*['\"`]@prisma/orm-family-mongo/contract['\"`]"
---

# Import `Scalars` and `Shape` from the framework

## `scalars-and-shape-from-components-runtime`

Only a database's facade passes on another package's names, so the SQL and MongoDB families no longer re-export the framework's `Scalars` and `Shape`, and the facade paths that forward those family paths lose them too:

| Name | Before | After |
| --- | --- | --- |
| `Scalars`, `Shape` | `@prisma/orm-family-sql/contract/types`, `@prisma/orm-family-sql/contract` | `@prisma/orm-framework/components/runtime` |
| `Scalars`, `Shape` | `@prisma/orm-family-mongo/contract` | `@prisma/orm-framework/components/runtime` |
| `Scalars`, `Shape` | `@prisma/orm-<database>/family-contract/types` (`family-contract` on MongoDB) | `@prisma/orm-framework/components/runtime` |
| `Scalars`, `Shape` | `@prisma/orm-<database>/contract-types` | `@prisma/orm-framework/components/runtime` |

`<database>` is `postgres`, `sqlite`, `mysql`, `mariadb` or `mongo`. Change the import's path; the types do not change. This step moves only `Scalars` and `Shape`. Other types an import names from the old path stay there unless another step moves them: the guide `names-re-exported-from-another-package` moves some, such as `ShapeSpec`, `RelationNamesOf` and, on MongoDB, `BsonValue`, `BsonScalar` and `BsonInputValue`. For example:

```ts
// before
import type { RelationKeys, Scalars, Shape } from '@prisma/orm-family-sql/contract/types';
// after
import type { RelationKeys } from '@prisma/orm-family-sql/contract/types';
import type { Scalars, Shape } from '@prisma/orm-framework/components/runtime';
```

An application imports them from its facade's `components/runtime` instead, as the application guide says.

### Other ways the old paths appear

Check for these forms too; the detection finds each of them:

- A type written inline: `import('@prisma/orm-postgres/family-contract/types').Shape<…>` becomes `import('@prisma/orm-framework/components/runtime').Shape<…>`.
- A whole path re-exported: `export * from` or `export type * from` one of the old paths no longer passes on `Scalars` and `Shape`. If your module's users need them, add `export type { Scalars, Shape } from '@prisma/orm-framework/components/runtime';`.
