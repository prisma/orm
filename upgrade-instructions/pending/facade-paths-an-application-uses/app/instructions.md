---
changes:
  - id: facade-paths-an-application-uses
    summary: |
      The database packages (`@prisma/orm-postgres`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb` and `@prisma/orm-mongo`) now publish only the paths an application, a generated file or the documentation imports. The paths they forwarded from the platform packages and no application needs are removed, among them every `utils/*` and `driver/*` path, the `control` path of the adapter, driver and target, and most of `adapter/*`, `target/*`, `components/*`, `contract/*`, `family-contract/*`, `family/*` and `relational-core/*`. Each removed module is still published by the platform package your project already lists, under that package's own name. Run the colocated script: it changes each such import to the platform package's path, an import of the default alone from `target/pack` or `family/pack` to the database package's own `target` or `family`, and an import of `param` or `isStructuredError` alone to the database package's `runtime`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - "['\"`]@prisma/orm-(postgres|sqlite|mysql|mariadb|mongo)/(utils|driver|schema-ir)(/[A-Za-z0-9_./-]*)?['\"`]"
        - "['\"`]@prisma/orm-(postgres|sqlite|mysql|mariadb|mongo)/(adapter|builder|components|contract|relational-core|query-ast)['\"`]"
        - "['\"`]@prisma/orm-(postgres|sqlite|mysql|mariadb)/family-contract['\"`]"
        - "['\"`]@prisma/orm-(postgres|sqlite|mysql|mariadb|mongo)/(builder/(?!runtime['\"`]|types['\"`])|components/(?!runtime['\"`])|contract/(?!types['\"`])|family-contract/(?!types['\"`])|family/(?!control['\"`])|relational-core/|migration-tools/(?!aggregate['\"`]|hash['\"`]|io['\"`]|spaces['\"`])|query-ast/(?!execution['\"`])|query-builder/|value/)"
        - "['\"`]@prisma/orm-postgres/adapter/(?!column-types['\"`])"
        - "['\"`]@prisma/orm-sqlite/adapter/(?!codec-types['\"`]|column-types['\"`])"
        - "['\"`]@prisma/orm-(mysql|mariadb)/adapter/(?!codec-types['\"`])"
        - "['\"`]@prisma/orm-mongo/adapter/"
        - "['\"`]@prisma/orm-postgres/target/(?!codec-ids['\"`]|codec-types['\"`]|full-text['\"`]|migration['\"`]|operation-types['\"`]|planner-target-details['\"`]|runtime['\"`])"
        - "['\"`]@prisma/orm-sqlite/target/(?!codec-ids['\"`]|codec-types['\"`]|migration['\"`]|planner-target-details['\"`]|runtime['\"`])"
        - "['\"`]@prisma/orm-(mysql|mongo)/target/(?!codec-ids['\"`]|codec-types['\"`]|migration['\"`]|runtime['\"`])"
        - "['\"`]@prisma/orm-mariadb/target/(?!migration['\"`]|runtime['\"`])"
    script: ./scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts
---

# The database packages publish only what an application uses

## `facade-paths-an-application-uses`

A database package such as `@prisma/orm-postgres` used to forward whole platform packages under its own name: every helper in `@prisma/orm-framework/utils`, the driver, the migration planner and many more. From this release it forwards only the paths an application, a file Prisma generated, or the documentation imports, because every path it publishes is kept until the next major version.

```ts
// before
import { blindCast } from '@prisma/orm-postgres/utils/casts';
import { param } from '@prisma/orm-postgres/relational-core/expression';
import postgresPack from '@prisma/orm-postgres/target/pack';
import { postgresCreateNamespace } from '@prisma/orm-postgres/target/types';

// after
import { param } from '@prisma/orm-postgres/runtime';
import postgresPack from '@prisma/orm-postgres/target';
import { postgresCreateNamespace } from '@prisma/orm-target-postgres/target/types';
```

Nothing a generated `contract.d.ts`, a migration file or a file from `prisma orm init` imports is removed, so those files need no change.

Every removed module is still published by a platform package, which your project already lists beside its database package. Commit your work first, so the script's changes can be reviewed and undone with git. Then run the script from the project root:

```sh
node <path-to-this-guide>/scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts
```

It changes each import of a removed path as the table shows, prints each file it changed, and changes nothing else. A second run changes nothing.

| Removed path, under `@prisma/orm-<database>/` | Its replacement |
| --- | --- |
| `param` from `relational-core/expression` (SQL databases), `isStructuredError` from `utils/structured-error` | the same name from `@prisma/orm-<database>/runtime` |
| the default alone from `target/pack` or `family/pack` (PostgreSQL and MongoDB) | the same pack, the default export of `@prisma/orm-<database>/target` or `@prisma/orm-<database>/family`; an import that also takes named exports goes to the platform package's `target/pack` or `family/pack` |
| any other `target/*`, `adapter/*` or `driver/*` path | the same path in the target package, such as `@prisma/orm-target-postgres/target/types` |
| `components/*`, `contract/*`, `utils/*` | the same path in `@prisma/orm-framework`, such as `@prisma/orm-framework/utils/casts` |
| `family-contract/*` | `@prisma/orm-family-sql/contract/*`, or `@prisma/orm-family-mongo/contract/*` for MongoDB |
| `family/*`, `builder/*`, `relational-core/*`, `schema-ir/*` | the same path in `@prisma/orm-family-sql` |
| `query-ast/*`, `query-builder/*`, `value/*` (MongoDB) | the same path in `@prisma/orm-family-mongo` |
| `migration-tools/contract-snapshot-store` | `@prisma/orm-toolchain/migration-tools/contract-snapshot-store` |

Three kinds of import are better changed by hand than pointed at a platform package:

- **A general helper** from `utils/*`, such as `blindCast`, `ifDefined` or `SimplifyDeep`. An application does not need Prisma for these. A value an ORM method accepts needs no cast; for an optional property, write `...(value === undefined ? {} : { key: value })`; for an enum value from a form, narrow it with the enum accessor's `has`, for example `if (enums.OrderType.has(value)) setOrderType(value)`.
- **An enum type helper** from `contract/enum-accessor`. Write the value union as `(typeof enums.Priority.values)[number]` and the name union as `(typeof enums.Priority.names)[number]`.
- **A control stack built by hand** from `adapter/control`, `driver/control` or `target/control`. The database package's `control` path gives the assembled client, such as `createPostgresControlClient` from `@prisma/orm-postgres/control`.
