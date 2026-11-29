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

### What changed

From release 8.0 every path a Prisma package publishes is kept until 9.0. So each database package (`@prisma/orm-postgres`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb`, `@prisma/orm-mongo`) now publishes only what applications and generated files import, where it used to forward the platform packages whole. An extension builds on the platform packages, the packages a database package is built from, and each removed path is still published by one of them, under its own name:

- `@prisma/orm-framework`: the contract types, the components and the general helpers.
- `@prisma/orm-family-sql`, or `@prisma/orm-family-mongo` for MongoDB: the database family's contract, query and migration code.
- `@prisma/orm-target-<database>`, such as `@prisma/orm-target-postgres`: the target, adapter and driver of one database.
- `@prisma/orm-toolchain`: the command-line tooling, such as the migration tools.

This guide's script rewrites each import of a removed path to the platform package. The application guide has a script of the same name that sends a few imports to the database package's own modules instead.

### Where the guide and its script are

This guide is part of the `prisma-8` skill. The skill ships inside the database package; after you install the new version, `prisma skills sync` copies it into the project's agent skills folder, `.agents/skills/prisma-8/` or `.claude/skills/prisma-8/`. The script sits beside this guide in that copy, for example:

```text
.agents/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts
```

Run it from that copy, not from the one under `node_modules/@prisma/orm-<database>/skills/`: Node does not strip types from a file under `node_modules`, so it refuses to run the script there. You need Node.js 24 or later, which Prisma 8 already requires; it runs the TypeScript file directly. It may print an `ExperimentalWarning` about type stripping, which is harmless.

The script works on the folder you give it, or on the working directory, and every folder below it except `node_modules`, `dist`, `build` and folders whose name starts with a dot. In a monorepo, one run at the repository root covers every package in it; a run in each package that imports Prisma works too.

### Run the script

Commit your work first, so the script's changes can be reviewed and undone with git. Then, from the extension root:

```sh
node .agents/skills/prisma-8/upgrading/<guide>/scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts
```

where `<guide>` is the folder of this guide, such as `extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26`. The script prints each file it changed. For example:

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

### Change by hand what the script cannot

#### Move the paths the database package still publishes

The script leaves a path the database package still publishes. In the extension's own code, change each one by hand to the platform path that owns it, from the reference below. Both names reach the same module, but an extension that names the database package depends on it, and the database package is the application's choice:

```ts
// before
import type { Char } from '@prisma/orm-postgres/target/codec-types';
import type { SqlRuntimeExtensionDescriptor } from '@prisma/orm-postgres/family-runtime';

// after
import type { Char } from '@prisma/orm-target-postgres/target/codec-types';
import type { SqlRuntimeExtensionDescriptor } from '@prisma/orm-family-sql/runtime';
```

Leave the imports of an extension that wraps the database package's own client, as `@prisma/orm-extension-supabase` wraps the client `postgres()` builds: it keeps the database package as a peer dependency and imports the parts it reuses from it.

#### Mocks

This script sends a `vi.mock(…)` or `require.resolve(…)` of a removed path to the same platform path as an `import` of it, so the two still agree.

### List the platform packages in `package.json`

The script's imports name platform packages, so the extension must list each one it now imports. This command prints the packages the code names:

```sh
grep -rnoE --include='*.ts' --include='*.mts' --include='*.cts' --include='*.tsx' --include='*.js' --include='*.mjs' --include='*.cjs' --include='*.jsx' --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build --exclude-dir='.?*' \
  '@prisma/orm-(framework|family-sql|family-mongo|target-[a-z]+|toolchain)' * \
  | sed 's/.*://' | sort -u
```

Add each one that `package.json` does not list yet to both `peerDependencies` and `devDependencies`: a peer dependency so the extension shares the application's copy, and a development dependency so its own build and tests install it, with its version:

- On the release candidates, every package has the database package's version, as the `list-the-platform-packages` change in this release's guide says.
- From release 8.0 each package has its own version: copy the range the installed database package names for that package under `peerDependencies` in `node_modules/@prisma/orm-<database>/package.json`.

```json
{
  "@prisma/orm-family-sql": "<version of @prisma/orm-family-sql>",
  "@prisma/orm-framework": "<version of @prisma/orm-framework>"
}
```

A project made by `prisma orm init` in this release already lists them. A project created before `8.0.0-rc.26` lists none of them; apply the `list-the-platform-packages` change in this release's guide first. Without them, the type check below reports `TS2307 Cannot find module` for paths that are published.

When the extension's own code no longer imports the database package, remove it from `peerDependencies`. Keep it under `devDependencies` if the extension's tests run against it. Files Prisma generated for the tests, such as a `contract.d.ts`, import the database package and need no change. Then reinstall.

### Check the result

Run this in the folder you ran the script in. It searches the files the script reads, outside folders whose name starts with a dot, for a path the database packages no longer publish. This command lists every `@prisma/orm-<database>/…` path in them, then drops the paths each database package still publishes:

```sh
grep -rnoE --include='*.ts' --include='*.mts' --include='*.cts' --include='*.tsx' --include='*.js' --include='*.mjs' --include='*.cjs' --include='*.jsx' --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build --exclude-dir='.?*' \
  '@prisma/orm-(postgres|sqlite|mysql|mariadb|mongo)/[A-Za-z0-9_./$-]*' * \
  | grep -vE ':@prisma/orm-postgres/(adapter/column-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|family|family-contract/types|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|package.json|runtime|serverless|static|target|target/codec-ids|target/codec-types|target/full-text|target/migration|target/operation-types|target/planner-target-details|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-sqlite/(adapter/codec-types|adapter/column-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|family-contract/types|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|package.json|runtime|static|target/codec-ids|target/codec-types|target/migration|target/planner-target-details|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-mysql/(adapter/codec-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|define-contract|family-contract/types|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|package.json|runtime|static|target/codec-ids|target/codec-types|target/migration|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-mariadb/(adapter/codec-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|family-contract/types|family-runtime|family/control|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|package.json|runtime|static|target/migration|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-mongo/(bson|components/runtime|config|contract-builder|contract-types|contract/types|control|family|family-contract|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm|package.json|query-ast/execution|query-builder|runtime|static|target|target/codec-ids|target/codec-types|target/migration|target/runtime|value|vite-plugin-contract-emit)$'
```

Each line it prints is a file, a line and a path that is no longer published. A template literal with `${…}` in it shows as a path that ends at `$`, and a path built from parts shows as its first part. Change each one by the reference below. Then run the type check, such as `tsc --noEmit`: an import of a path that is no longer published fails with `TS2307 Cannot find module`.

To find the imports of the database package left in the extension's own code, for the hand step above:

```sh
grep -rnE --include='*.ts' --include='*.mts' --include='*.cts' --include='*.tsx' --include='*.js' --include='*.mjs' --include='*.cjs' --include='*.jsx' --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build --exclude-dir='.?*' \
  "['\"\`]@prisma/orm-(postgres|sqlite|mysql|mariadb|mongo)['\"\`/]" *
```

A hit in a file Prisma generated, such as a `contract.d.ts`, stays.

### Reference

#### The paths that stay

Each database package still publishes these paths, and the script leaves them. The bare `target` and `family`, the database's own pack, exist only on PostgreSQL and MongoDB. MariaDB has no `init`, the module `prisma orm init` loads for a database: its package does not publish one, so the missing `yes` is not a mistake.

| Path | PostgreSQL | SQLite | MySQL | MariaDB | MongoDB |
| --- | --- | --- | --- | --- | --- |
| `adapter/codec-types` |  | yes | yes | yes |  |
| `adapter/column-types` | yes | yes |  |  |  |
| `bson` |  |  |  |  | yes |
| `builder/runtime` | yes | yes | yes | yes |  |
| `builder/types` | yes | yes | yes | yes |  |
| `components/runtime` | yes | yes | yes | yes | yes |
| `config` | yes | yes | yes | yes | yes |
| `contract-builder` | yes | yes | yes | yes | yes |
| `contract-types` | yes | yes | yes | yes | yes |
| `contract/types` | yes | yes | yes | yes | yes |
| `control` | yes | yes | yes | yes | yes |
| `define-contract` |  |  | yes |  |  |
| `family` | yes |  |  |  | yes |
| `family-contract` |  |  |  |  | yes |
| `family-contract/types` | yes | yes | yes | yes |  |
| `family-runtime` | yes | yes | yes | yes | yes |
| `family/control` | yes | yes | yes | yes | yes |
| `init` | yes | yes | yes |  | yes |
| `migration` | yes | yes | yes | yes | yes |
| `migration-tools/aggregate` | yes | yes | yes | yes | yes |
| `migration-tools/hash` | yes | yes | yes | yes | yes |
| `migration-tools/io` | yes | yes | yes | yes | yes |
| `migration-tools/spaces` | yes | yes | yes | yes | yes |
| `orm` |  |  |  |  | yes |
| `orm-client` | yes | yes | yes | yes |  |
| `query-ast/execution` |  |  |  |  | yes |
| `query-builder` |  |  |  |  | yes |
| `runtime` | yes | yes | yes | yes | yes |
| `serverless` | yes |  |  |  |  |
| `static` | yes | yes | yes | yes | yes |
| `target` | yes |  |  |  | yes |
| `target/codec-ids` | yes | yes | yes |  | yes |
| `target/codec-types` | yes | yes | yes |  | yes |
| `target/full-text` | yes |  |  |  |  |
| `target/migration` | yes | yes | yes | yes | yes |
| `target/operation-types` | yes |  |  |  |  |
| `target/planner-target-details` | yes | yes |  |  |  |
| `target/runtime` | yes | yes | yes | yes | yes |
| `value` |  |  |  |  | yes |
| `vite-plugin-contract-emit` | yes | yes | yes | yes | yes |

#### What the script writes

The script rewrites only a path that release `8.0.0-rc.25` published and this release removes, and leaves every other path, including a path an older release removed. It changes every string that is exactly such a path, in single quotes, double quotes, or backticks with nothing interpolated, wherever it is in the file, and edits nothing else. It cannot rewrite a path built from parts. The paths below are under `@prisma/orm-<database>/`, and each row skips the paths that stay.

| Removed path | Its replacement | Example |
| --- | --- | --- |
| under `adapter/`, `driver/` and `target/` | the same path in `@prisma/orm-target-<database>` | `@prisma/orm-postgres/target/types` becomes `@prisma/orm-target-postgres/target/types`; `@prisma/orm-mariadb/adapter/control` becomes `@prisma/orm-target-mariadb/adapter/control` |
| under `components/`, `contract/` and `utils/` | the same path in `@prisma/orm-framework` | `@prisma/orm-postgres/utils/casts` becomes `@prisma/orm-framework/utils/casts` |
| under `family-contract/` | the family package, with `family-contract` renamed to `contract` | `@prisma/orm-postgres/family-contract/validators` becomes `@prisma/orm-family-sql/contract/validators`; `@prisma/orm-mongo/family-contract/data-type` becomes `@prisma/orm-family-mongo/contract/data-type` |
| under `family/` | the same path in `@prisma/orm-family-sql`, or `@prisma/orm-family-mongo` for MongoDB | `@prisma/orm-postgres/family/pack` becomes `@prisma/orm-family-sql/family/pack`; `@prisma/orm-mongo/family/ir` becomes `@prisma/orm-family-mongo/family/ir` |
| under `builder/`, `relational-core/` and `schema-ir/` (PostgreSQL, SQLite, MySQL and MariaDB) | the same path in `@prisma/orm-family-sql` | `@prisma/orm-sqlite/relational-core/ast` becomes `@prisma/orm-family-sql/relational-core/ast` |
| under `query-ast/`, `query-builder/` and `value/` (MongoDB) | the same path in `@prisma/orm-family-mongo` | `@prisma/orm-mongo/query-ast/control` becomes `@prisma/orm-family-mongo/query-ast/control` |
| `migration-tools/contract-snapshot-store` | the same path in `@prisma/orm-toolchain` | `@prisma/orm-postgres/migration-tools/contract-snapshot-store` becomes `@prisma/orm-toolchain/migration-tools/contract-snapshot-store` |

A row also covers its folder's own path, with no subpath, where the database package published one:

- On PostgreSQL, SQLite, MySQL and MariaDB: `adapter`, `builder`, `components`, `contract`, `driver`, `family-contract`, `relational-core` and `utils`.
- On MongoDB: `adapter`, `components`, `contract`, `driver`, `query-ast` and `utils`.

#### The platform path that owns each path that stays

| Path that stays, under `@prisma/orm-<database>/` | The platform path that owns it |
| --- | --- |
| `adapter/codec-types`, `adapter/column-types` | the same path in `@prisma/orm-target-<database>` |
| `target/codec-ids`, `target/codec-types`, `target/full-text`, `target/migration`, `target/operation-types`, `target/planner-target-details`, `target/runtime` | the same path in `@prisma/orm-target-<database>` |
| the bare `target`, imported for its default (PostgreSQL and MongoDB) | `@prisma/orm-target-<database>/target/pack` |
| the bare `family`, imported for its default (PostgreSQL and MongoDB) | `@prisma/orm-family-sql/family/pack`, or `@prisma/orm-family-mongo/family/pack` |
| `builder/runtime`, `builder/types`, `orm-client` | the same path in `@prisma/orm-family-sql` |
| `family/control` | `@prisma/orm-family-sql/family/control`, or `@prisma/orm-family-mongo/family/control` |
| `family-contract/types` (PostgreSQL, SQLite, MySQL and MariaDB), the bare `family-contract` (MongoDB) | `@prisma/orm-family-sql/contract/types`, or `@prisma/orm-family-mongo/contract` |
| `family-runtime` | `@prisma/orm-family-sql/runtime`, or `@prisma/orm-family-mongo/runtime` |
| `orm`, `query-builder`, `query-ast/execution`, `value` (MongoDB) | the same path in `@prisma/orm-family-mongo` |
| `components/runtime`, `contract/types` | the same path in `@prisma/orm-framework` |
| `migration-tools/aggregate`, `migration-tools/hash`, `migration-tools/io`, `migration-tools/spaces`, `vite-plugin-contract-emit` | the same path in `@prisma/orm-toolchain` |

The other paths that stay are the database package's own modules, with no platform owner: `config`, `contract-builder`, `contract-types`, `control`, `define-contract`, `init`, `migration`, `runtime`, `serverless`, `static` and `bson`.
