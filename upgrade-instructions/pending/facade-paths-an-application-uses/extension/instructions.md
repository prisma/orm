---
changes:
  - id: facade-paths-an-application-uses
    summary: |
      The database packages (`@prisma/orm-postgres`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb` and `@prisma/orm-mongo`) now publish only the paths an application, a generated file or the documentation imports. The paths they forwarded from the platform packages and no application needs are removed: every `utils`, `driver` and `relational-core` path, the `control` path of the adapter, driver and target, and most of the `adapter`, `target`, `components`, `contract`, `family-contract` and `family` paths. Each removed module is still published by a platform package, under that package's own name. An extension builds on the platform packages: run this guide's colocated script, which changes each such import to the platform package's path, then list each platform package the extension now imports as a peer dependency.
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

A database package such as `@prisma/orm-postgres` used to forward the platform packages whole under its own name. From this release it forwards only the paths an application, a file Prisma generated, or the documentation imports, because every path it publishes is kept until the next major version. An extension builds on the platform packages, the packages a database package is built from: `@prisma/orm-framework`, `@prisma/orm-family-sql` or `@prisma/orm-family-mongo`, `@prisma/orm-target-<database>` and `@prisma/orm-toolchain`. Each removed module is still published by one of them, under that package's own name.

### What the script writes

The script is this guide's own: `scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts`, next to this `instructions.md`. The application guide ships a script of the same name that differs in one way: it sends `param`, `isStructuredError` and a default import of `target/pack` or `family/pack` to the database package's own modules. This extension script sends every import of a removed path to a platform package.

The paths below are under `@prisma/orm-<database>/`, where `<database>` is `postgres`, `sqlite`, `mysql`, `mariadb` or `mongo`. A row that names `x/*` also covers the path `x` with no subpath, for `adapter`, `builder`, `components`, `contract`, `driver`, `family-contract` (SQL databases), `query-ast`, `relational-core`, `schema-ir` and `utils`: `@prisma/orm-postgres/contract` becomes `@prisma/orm-framework/contract`.

| Removed path | Its replacement | Example, before and after |
| --- | --- | --- |
| `target/*`, `adapter/*`, `driver/*`, `target/pack` included | the same path in the database's target package. A MariaDB import goes to `@prisma/orm-target-mariadb` | `@prisma/orm-postgres/target/pack` becomes `@prisma/orm-target-postgres/target/pack`; `@prisma/orm-mariadb/driver/control` becomes `@prisma/orm-target-mariadb/driver/control` |
| `components/*`, `contract/*`, `utils/*` | the same path in `@prisma/orm-framework` | `@prisma/orm-postgres/components/control` becomes `@prisma/orm-framework/components/control` |
| `family-contract/*` | `contract/*` in the family package: the name changes from `family-contract` to `contract` | `@prisma/orm-postgres/family-contract/validators` becomes `@prisma/orm-family-sql/contract/validators`; `@prisma/orm-mongo/family-contract/data-type` becomes `@prisma/orm-family-mongo/contract/data-type` |
| `family/*`, `family/pack` included | the same path in the family package: `@prisma/orm-family-sql`, or `@prisma/orm-family-mongo` for MongoDB | `@prisma/orm-postgres/family/pack` becomes `@prisma/orm-family-sql/family/pack`; `@prisma/orm-mongo/family/ir` becomes `@prisma/orm-family-mongo/family/ir` |
| `builder/*`, `relational-core/*`, `schema-ir/*` (SQL databases) | the same path in `@prisma/orm-family-sql` | `@prisma/orm-postgres/relational-core/ast` becomes `@prisma/orm-family-sql/relational-core/ast` |
| `query-ast/*`, `query-builder/*`, `value/*` (MongoDB) | the same path in `@prisma/orm-family-mongo` | `@prisma/orm-mongo/query-ast/control` becomes `@prisma/orm-family-mongo/query-ast/control` |
| `migration-tools/contract-snapshot-store` | the same path in `@prisma/orm-toolchain` | `@prisma/orm-postgres/migration-tools/contract-snapshot-store` becomes `@prisma/orm-toolchain/migration-tools/contract-snapshot-store` |

The script rewrites every string in single quotes, double quotes or backticks with no `${…}` that is exactly a removed path, not only those in an `import`: a `vi.mock('…')`, a `require.resolve('…')` or a dynamic ``import(`…`)`` names the module the same way an import does, and has to follow it. It edits nothing else in a file.

### Run it

Commit your work first, so the script's changes can be reviewed and undone with git. Then run the script from the extension's root with Node.js 24 or later, which Prisma 8 already requires and which runs a TypeScript file directly by stripping its types:

```sh
node <path-to-this-guide>/scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts
```

It walks the extension, skipping `node_modules`, `dist`, `build` and folders whose name starts with a dot, and prints each file it changed. A second run changes nothing.

```ts
// before
import { SqlDriver } from '@prisma/orm-postgres/relational-core/ast';
import { extractCodecLookup } from '@prisma/orm-postgres/components/control';
import postgresPack from '@prisma/orm-postgres/target/pack';

// after the script
import { SqlDriver } from '@prisma/orm-family-sql/relational-core/ast';
import { extractCodecLookup } from '@prisma/orm-framework/components/control';
import postgresPack from '@prisma/orm-target-postgres/target/pack';
```

### Then update `package.json`

An extension names every `@prisma/orm-*` package it imports as a peer dependency, at the exact version of the release it is built for, and lists the same entry under `devDependencies` so its own build and tests install it. For each platform package the extension now imports that is not yet a peer dependency, add it to both, at the same version as its other `@prisma/orm-*` entries:

```json
"devDependencies": {
  "@prisma/orm-family-sql": "8.0.0-rc.26",
  "@prisma/orm-framework": "8.0.0-rc.26"
},
"peerDependencies": {
  "@prisma/orm-family-sql": "8.0.0-rc.26",
  "@prisma/orm-framework": "8.0.0-rc.26"
}
```

When nothing in the extension's own code imports the database package any more, remove it from `peerDependencies`. Keep it under `devDependencies` if the extension's tests run against it. A file Prisma generated, such as a `contract.d.ts` that imports `@prisma/orm-postgres/contract-types`, is the tests' and needs no change. Then reinstall.

### Paths the database package still publishes

The script leaves a path the database package still publishes, such as `@prisma/orm-postgres/target/codec-types`. In the extension's own code, change it by hand to the platform package that owns it, `@prisma/orm-target-postgres/target/codec-types`. Both names reach one module, but an extension that names the database package depends on it, and the database package is the application's choice, not the extension's.

### Check the result

Run the script again: it prints nothing once no file holds a removed path. Then run the extension's type check, such as `tsc --noEmit`: an import of a path that is no longer published fails with `TS2307 Cannot find module`.
