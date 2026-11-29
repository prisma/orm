---
changes:
  - id: facade-paths-an-application-uses
    summary: |
      The database packages (`@prisma/orm-postgres`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb` and `@prisma/orm-mongo`) now publish only the paths an application, a generated file or the documentation imports. The paths they forwarded from the platform packages and no application needs are removed: every `utils`, `driver` and `relational-core` path, the `control` path of the adapter, driver and target, and most of the `adapter`, `target`, `components`, `contract`, `family-contract` and `family` paths. Each removed module is still published by a platform package, under that package's own name. An extension builds on the platform packages: run this guide's colocated script, which changes each such import to the platform package's path, then list each platform package the extension now imports as a peer dependency.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - "['\"`]@prisma/orm-(postgres|sqlite|mysql|mariadb|mongo)/(utils|driver)(/[A-Za-z0-9_./-]*)?['\"`]"
        - "['\"`]@prisma/orm-(postgres|sqlite|mysql|mariadb|mongo)/(adapter|builder|components|contract|relational-core|query-ast)['\"`]"
        - "['\"`]@prisma/orm-(postgres|sqlite|mysql|mariadb)/family-contract['\"`]"
        - "['\"`]@prisma/orm-(postgres|sqlite|mysql|mariadb|mongo)/(builder/(?!runtime['\"`]|types['\"`])|components/(?!runtime['\"`])|contract/(?!types['\"`])|family-contract/(?!types['\"`])|family/(?!control['\"`])|relational-core/|migration-tools/(?!aggregate['\"`]|hash['\"`]|io['\"`]|spaces['\"`])|query-ast/(?!execution['\"`])|query-builder/|schema-ir/|value/)"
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

A database package such as `@prisma/orm-postgres` used to forward the platform packages whole under its own name: every helper in `@prisma/orm-framework/utils`, the driver, the migration planner and many more. From this release it forwards only the paths an application, a file Prisma generated, or the documentation imports, because every path it publishes is kept until the next major version. An extension builds on the platform packages, the packages a database package is built from. Each removed module is still published by one of them, under that package's own name:

- `@prisma/orm-framework`: the contract types, components and general helpers.
- `@prisma/orm-family-sql`, or `@prisma/orm-family-mongo` for MongoDB: the database family's contract, query and migration code.
- `@prisma/orm-target-<database>`, such as `@prisma/orm-target-postgres` or `@prisma/orm-target-mariadb`: the target, adapter and driver of one database.
- `@prisma/orm-toolchain`: the CLI's tooling, such as the migration tools.

### Where this guide and its script are

This guide is part of the `prisma-8` skill, which ships inside the database package. After you install the new version, run `prisma skills sync`: it copies the skill into the project's agent skills folder, such as `.agents/skills/prisma-8/` or `.claude/skills/prisma-8/`. This guide is `upgrading/extension/upgrades/<from>-to-<to>/instructions.md` in that copy, and in the commands below `<path-to-this-guide>` is the folder that holds it. Its script is `scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts` in that folder.

Run the script from that copy, not from the one under `node_modules/@prisma/orm-<database>/skills/`: Node does not strip types from a file under `node_modules`, so it refuses to run the script there.

### What the script writes

This extension script differs from the application guide's script of the same name in one way: the application script sends `param`, `isStructuredError` and a default import of `target/pack` or `family/pack` to the database package's own modules. This script sends every import of a removed path to a platform package.

### The paths that stay

Each database package still publishes these paths, and the script leaves them as they are:

- PostgreSQL, `@prisma/orm-postgres`: `adapter/column-types`, `builder/runtime`, `builder/types`, `components/runtime`, `config`, `contract-builder`, `contract-types`, `contract/types`, `control`, `family`, `family-contract/types`, `family-runtime`, `family/control`, `init`, `migration`, `migration-tools/aggregate`, `migration-tools/hash`, `migration-tools/io`, `migration-tools/spaces`, `orm-client`, `runtime`, `serverless`, `static`, `target`, `target/codec-ids`, `target/codec-types`, `target/full-text`, `target/migration`, `target/operation-types`, `target/planner-target-details`, `target/runtime`, `vite-plugin-contract-emit`.
- SQLite, `@prisma/orm-sqlite`: `adapter/codec-types`, `adapter/column-types`, `builder/runtime`, `builder/types`, `components/runtime`, `config`, `contract-builder`, `contract-types`, `contract/types`, `control`, `family-contract/types`, `family-runtime`, `family/control`, `init`, `migration`, `migration-tools/aggregate`, `migration-tools/hash`, `migration-tools/io`, `migration-tools/spaces`, `orm-client`, `runtime`, `static`, `target/codec-ids`, `target/codec-types`, `target/migration`, `target/planner-target-details`, `target/runtime`, `vite-plugin-contract-emit`.
- MySQL, `@prisma/orm-mysql`: `adapter/codec-types`, `builder/runtime`, `builder/types`, `components/runtime`, `config`, `contract-builder`, `contract-types`, `contract/types`, `control`, `define-contract`, `family-contract/types`, `family-runtime`, `family/control`, `init`, `migration`, `migration-tools/aggregate`, `migration-tools/hash`, `migration-tools/io`, `migration-tools/spaces`, `orm-client`, `runtime`, `static`, `target/codec-ids`, `target/codec-types`, `target/migration`, `target/runtime`, `vite-plugin-contract-emit`.
- MariaDB, `@prisma/orm-mariadb`: `adapter/codec-types`, `builder/runtime`, `builder/types`, `components/runtime`, `config`, `contract-builder`, `contract-types`, `contract/types`, `control`, `family-contract/types`, `family-runtime`, `family/control`, `migration`, `migration-tools/aggregate`, `migration-tools/hash`, `migration-tools/io`, `migration-tools/spaces`, `orm-client`, `runtime`, `static`, `target/migration`, `target/runtime`, `vite-plugin-contract-emit`.
- MongoDB, `@prisma/orm-mongo`: `bson`, `components/runtime`, `config`, `contract-builder`, `contract-types`, `contract/types`, `control`, `family`, `family-contract`, `family-runtime`, `family/control`, `init`, `migration`, `migration-tools/aggregate`, `migration-tools/hash`, `migration-tools/io`, `migration-tools/spaces`, `orm`, `query-ast/execution`, `query-builder`, `runtime`, `static`, `target`, `target/codec-ids`, `target/codec-types`, `target/migration`, `target/runtime`, `value`, `vite-plugin-contract-emit`.

Only PostgreSQL and MongoDB have a `target` and a `family` of their own: the default export of each is the database's pack.

The paths below are under `@prisma/orm-<database>/`, where `<database>` is `postgres`, `sqlite`, `mysql`, `mariadb` or `mongo`. Each row covers its paths except the paths that stay. A row also covers a path with no subpath where the database package published one:

- On PostgreSQL, SQLite, MySQL and MariaDB: `adapter`, `builder`, `components`, `contract`, `driver`, `family-contract`, `relational-core` and `utils`.
- On MongoDB: `adapter`, `components`, `contract`, `driver`, `query-ast` and `utils`.

| Removed path, under `@prisma/orm-<database>/` | Its replacement | Example |
| --- | --- | --- |
| `adapter`, `driver` and every path under `adapter/`, `driver/` and `target/`, except the paths that stay | the same path in the database's target package. `@prisma/orm-target-mariadb` publishes every adapter, driver and target module the MariaDB package forwarded | `@prisma/orm-mariadb/adapter/control` becomes `@prisma/orm-target-mariadb/adapter/control`; `@prisma/orm-postgres/target/pack` becomes `@prisma/orm-target-postgres/target/pack` |
| `components`, `contract`, `utils` and every path under them, except the paths that stay | the same path in `@prisma/orm-framework` | `@prisma/orm-postgres/utils/casts` becomes `@prisma/orm-framework/utils/casts`; `@prisma/orm-postgres/contract` becomes `@prisma/orm-framework/contract` |
| `family-contract` and every path under it, except the paths that stay | the family package, with `family-contract` renamed to `contract` | `@prisma/orm-postgres/family-contract/validators` becomes `@prisma/orm-family-sql/contract/validators`; `@prisma/orm-mongo/family-contract/data-type` becomes `@prisma/orm-family-mongo/contract/data-type` |
| every path under `family/`, except the paths that stay | the same path in the family package: `@prisma/orm-family-sql`, or `@prisma/orm-family-mongo` for MongoDB | `@prisma/orm-postgres/family/ir` becomes `@prisma/orm-family-sql/family/ir`; `@prisma/orm-mongo/family/ir` becomes `@prisma/orm-family-mongo/family/ir` |
| `builder`, `relational-core` and every path under them and under `schema-ir/`, except the paths that stay (SQL databases) | the same path in `@prisma/orm-family-sql` | `@prisma/orm-sqlite/relational-core/ast` becomes `@prisma/orm-family-sql/relational-core/ast` |
| `query-ast` and every path under `query-ast/`, `query-builder/` and `value/`, except the paths that stay (MongoDB) | the same path in `@prisma/orm-family-mongo` | `@prisma/orm-mongo/query-ast/control` becomes `@prisma/orm-family-mongo/query-ast/control` |
| `migration-tools/contract-snapshot-store` | the same path in `@prisma/orm-toolchain` | `@prisma/orm-postgres/migration-tools/contract-snapshot-store` becomes `@prisma/orm-toolchain/migration-tools/contract-snapshot-store` |

The script changes every string that is exactly a removed path, not only those in an `import`, because a `vi.mock('…')`, a `require.resolve('…')` or a dynamic `import()` names the module the same way an import does and has to follow it. It reads strings in single quotes, in double quotes, and in backticks with nothing interpolated. It edits nothing else in a file. It cannot rewrite a path built from parts, such as a template literal with `${…}` in it.

### Run it

Commit your work first, so the script's changes can be reviewed and undone with git. Then run the script from the extension root with Node.js 24 or later, which Prisma 8 already requires and which runs a TypeScript file directly by stripping its types. Node 24 may print an `ExperimentalWarning` about type stripping; it is harmless.

Run:

```sh
node <path-to-this-guide>/scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts
```

It walks the extension, skipping `node_modules`, `dist`, `build` and folders whose name starts with a dot, and prints each file it changed.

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

### Move the paths the database package still publishes

The script leaves a path that stays. In the extension's own code, change each one by hand to the platform package that owns its module. Both names reach the same module, but an extension that names the database package depends on it, and the database package is the application's choice, not the extension's. Each path that stays and is not the database package's own module is owned by one platform package:

| Path that stays, under `@prisma/orm-<database>/` | The platform path that owns it |
| --- | --- |
| `adapter/column-types`, `adapter/codec-types` | the same path in `@prisma/orm-target-<database>` |
| `target/codec-ids`, `target/codec-types`, `target/full-text`, `target/migration`, `target/operation-types`, `target/planner-target-details`, `target/runtime` | the same path in `@prisma/orm-target-<database>` |
| `builder/runtime`, `builder/types`, `orm-client` | the same path in `@prisma/orm-family-sql` |
| `family/control` | `@prisma/orm-family-sql/family/control`, or `@prisma/orm-family-mongo/family/control` |
| `family-contract/types` (SQL databases), `family-contract` (MongoDB) | `@prisma/orm-family-sql/contract/types`, or `@prisma/orm-family-mongo/contract` |
| `family-runtime` | `@prisma/orm-family-sql/runtime`, or `@prisma/orm-family-mongo/runtime` |
| `orm`, `query-builder`, `query-ast/execution`, `value` (MongoDB) | the same path in `@prisma/orm-family-mongo` |
| `components/runtime`, `contract/types` | the same path in `@prisma/orm-framework` |
| `migration-tools/aggregate`, `migration-tools/hash`, `migration-tools/io`, `migration-tools/spaces`, `vite-plugin-contract-emit` | the same path in `@prisma/orm-toolchain` |

The other paths that stay are the database package's own modules, with no platform owner: `config`, `contract-builder`, `contract-types`, `control`, `init`, `migration`, `runtime`, `static`, `serverless`, `define-contract`, `bson`, and `target` and `family` on PostgreSQL and MongoDB. A file Prisma generated, such as a `contract.d.ts` that imports `contract-types`, keeps its imports.

### Then update `package.json`

An extension names every `@prisma/orm-*` package it imports as a peer dependency, and lists the same entry under `devDependencies` so its own build and tests install it. For each platform package the extension now imports that is not yet a peer dependency, add it to both:

- On the release candidates, write the exact version of that package in the release you are upgrading to. Each package has its own version within a release: take it from the database package of that release, which names it under `peerDependencies` in its `package.json`.
- From release 8.0, write a range instead: a caret range such as `^8.3.0` for a generally available package, and a tilde range such as `~8.3.0-ea.0` for a package below that level, as the decision records on versioning and on peer dependencies say.

For example, on a release candidate, with `<version>` the version of the release you are upgrading to:

```json
"devDependencies": {
  "@prisma/orm-family-sql": "<version>",
  "@prisma/orm-framework": "<version>"
},
"peerDependencies": {
  "@prisma/orm-family-sql": "<version>",
  "@prisma/orm-framework": "<version>"
}
```

When the extension's own code no longer imports the database package, remove it from `peerDependencies`. If the extension's tests run against it, keep it under `devDependencies`. Generated files, such as a test's `contract.d.ts`, do not count: they import the database package and need no change. Then reinstall.

An extension that wraps the database package's own client, as `@prisma/orm-extension-supabase` wraps the client `postgres()` builds, keeps the database package as a peer dependency and imports the parts it reuses from it.

### Check the result

Search the extension for an import of a path the database packages no longer publish. This command lists every `@prisma/orm-<database>/…` string outside `node_modules`, then drops the paths that stay. It finds the same paths as this guide's detection patterns, which `grep -E` cannot run as written:

```sh
grep -rnoE --exclude-dir=node_modules '@prisma/orm-(postgres|sqlite|mysql|mariadb|mongo)/[A-Za-z0-9_./$-]*' . \
  | grep -vE ':@prisma/orm-postgres/(adapter/column-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|family|family-contract/types|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|runtime|serverless|static|target|target/codec-ids|target/codec-types|target/full-text|target/migration|target/operation-types|target/planner-target-details|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-sqlite/(adapter/codec-types|adapter/column-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|family-contract/types|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|runtime|static|target/codec-ids|target/codec-types|target/migration|target/planner-target-details|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-mysql/(adapter/codec-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|define-contract|family-contract/types|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|runtime|static|target/codec-ids|target/codec-types|target/migration|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-mariadb/(adapter/codec-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|family-contract/types|family-runtime|family/control|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|runtime|static|target/migration|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-mongo/(bson|components/runtime|config|contract-builder|contract-types|contract/types|control|family|family-contract|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm|query-ast/execution|query-builder|runtime|static|target|target/codec-ids|target/codec-types|target/migration|target/runtime|value|vite-plugin-contract-emit)$'
```

Each line it prints is a file, a line and a path that is no longer published. That includes a `vi.mock` or `require.resolve` argument the script missed, and a path the script could not rewrite: a template literal with `${…}` in it shows as a path that ends at `$`, and a path built from parts shows as the part with the database package's name. Change each one by the table above. Then run the extension's type check, such as `tsc --noEmit`: an import of a path that is no longer published fails with `TS2307 Cannot find module`.
