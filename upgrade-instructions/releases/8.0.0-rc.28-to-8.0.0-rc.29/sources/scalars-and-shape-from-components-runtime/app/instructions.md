---
changes:
  - id: scalars-and-shape-from-components-runtime
    summary: |
      `Scalars` and `Shape` are no longer exported from a facade's `family-contract/types` (`family-contract` on MongoDB) or `contract-types` paths, nor from the SQL and MongoDB family packages' `contract` paths. Import them from your facade's `components/runtime`, such as `@prisma/orm-postgres/components/runtime`; the types do not change.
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

# Import `Scalars` and `Shape` from the facade's `components/runtime`

## `scalars-and-shape-from-components-runtime`

`Scalars` and `Shape` name a model's plain row and a data structure derived from a model. They are declared in the framework, and each facade publishes them on its `components/runtime` path. The SQL and MongoDB families also passed them on from their `contract` paths, so they reached applications through the facade paths that forward those: `family-contract/types` (`family-contract` on MongoDB) and `contract-types`. Only a database's facade passes on another package's names, so the families no longer do, and those facade paths no longer export them.

Change the import's path; the types do not change:

```ts
// before
import type { Scalars, Shape } from '@prisma/orm-postgres/family-contract/types';
// after
import type { Scalars, Shape } from '@prisma/orm-postgres/components/runtime';
```

This step moves only `Scalars` and `Shape`. Other types an import names from the old path stay there unless another step moves them: the guide `names-re-exported-from-another-package` moves some, such as `ShapeSpec`, `RelationNamesOf` and, on MongoDB, `BsonValue`, `BsonScalar` and `BsonInputValue`. For example:

```ts
// before
import type { ContractWithTypeMaps, Scalars, Shape } from '@prisma/orm-postgres/family-contract/types';
// after
import type { ContractWithTypeMaps } from '@prisma/orm-postgres/family-contract/types';
import type { Scalars, Shape } from '@prisma/orm-postgres/components/runtime';
```

On SQLite, MySQL, MariaDB and MongoDB, use that database's facade in place of `@prisma/orm-postgres`. If your application imports them from `@prisma/orm-family-sql/contract`, `@prisma/orm-family-sql/contract/types` or `@prisma/orm-family-mongo/contract` directly, import them from your facade's `components/runtime` the same way.

### Other ways the old paths appear

Check for these forms too; the detection finds each of them:

- A type written inline: `import('@prisma/orm-postgres/family-contract/types').Shape<…>` becomes `import('@prisma/orm-postgres/components/runtime').Shape<…>`.
- A whole path re-exported: `export * from` or `export type * from` one of the old paths no longer passes on `Scalars` and `Shape`. If your module's users need them, add `export type { Scalars, Shape } from '@prisma/orm-postgres/components/runtime';`.
