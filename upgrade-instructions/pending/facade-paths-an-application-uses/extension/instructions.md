---
changes:
  - id: facade-paths-an-application-uses
    summary: |
      The database packages (`@prisma/orm-postgres`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb` and `@prisma/orm-mongo`) now publish only the paths an application, a generated file or the documentation imports. The paths they forwarded from the platform packages and no application needs are removed, among them every `utils/*` and `driver/*` path, the `control` path of the adapter, driver and target, and most of `adapter/*`, `target/*`, `components/*`, `contract/*`, `family-contract/*`, `family/*` and `relational-core/*`. Each removed module is still published by the platform package your project already lists, under that package's own name. An extension builds on the platform packages: run the colocated script, which changes each such import to the platform package's path.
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

A database package such as `@prisma/orm-postgres` used to forward whole platform packages under its own name. From this release it forwards only the paths an application, a file Prisma generated, or the documentation imports. Extension code builds on the platform packages, and names each of them as a peer dependency, so an import of a removed path changes to the platform package that publishes the same module.

```ts
// before
import { SqlDriver } from '@prisma/orm-postgres/relational-core/ast';
import { extractCodecLookup } from '@prisma/orm-postgres/components/control';
import postgresPack from '@prisma/orm-postgres/target/pack';

// after
import { SqlDriver } from '@prisma/orm-family-sql/relational-core/ast';
import { extractCodecLookup } from '@prisma/orm-framework/components/control';
import postgresPack from '@prisma/orm-target-postgres/target/pack';
```

Commit your work first, so the script's changes can be reviewed and undone with git. Then run the script from the extension's root:

```sh
node <path-to-this-guide>/scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts
```

It changes each import of a removed path as the table shows, prints each file it changed, and changes nothing else. A second run changes nothing. Then add each platform package the extension now imports to its `peerDependencies`, if it is not there yet.

| Removed path, under `@prisma/orm-<database>/` | Its replacement |
| --- | --- |
| `target/*`, `adapter/*`, `driver/*` | the same path in the target package, such as `@prisma/orm-target-postgres/driver/control` |
| `components/*`, `contract/*`, `utils/*` | the same path in `@prisma/orm-framework`, such as `@prisma/orm-framework/utils/casts` |
| `family-contract/*` | `@prisma/orm-family-sql/contract/*`, or `@prisma/orm-family-mongo/contract/*` for MongoDB |
| `family/*`, `builder/*`, `relational-core/*`, `schema-ir/*` | the same path in `@prisma/orm-family-sql` |
| `query-ast/*`, `query-builder/*`, `value/*` (MongoDB) | the same path in `@prisma/orm-family-mongo` |
| `migration-tools/contract-snapshot-store` | `@prisma/orm-toolchain/migration-tools/contract-snapshot-store` |

`suppressIdleConnectionErrors`, which the PostgreSQL facade forwarded at `driver/runtime` and `utils/suppress-idle-connection-errors`, is in `@prisma/orm-framework/utils/suppress-idle-connection-errors`.
