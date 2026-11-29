---
changes:
  - id: facade-paths-an-application-uses
    summary: |
      The database packages (`@prisma/orm-postgres`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb` and `@prisma/orm-mongo`) now publish only the paths an application, a generated file or the documentation imports. The paths they forwarded from the platform packages and no application needs are removed: every `utils`, `driver` and `relational-core` path, the `control` path of the adapter, driver and target, and most of the `adapter`, `target`, `components`, `contract`, `family-contract` and `family` paths. Each removed module is still published by a platform package, under that package's own name. Run this guide's colocated script: it changes each such import to the platform package's path; on PostgreSQL and MongoDB, an import of the default alone from `target/pack` or `family/pack` to the database package's own `target` or `family`; and an import of `param` alone or `isStructuredError` alone to the database package's `runtime`.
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

A database package such as `@prisma/orm-postgres` used to forward the platform packages whole under its own name: every helper in `@prisma/orm-framework/utils`, the driver, the migration planner and many more. From this release it forwards only the paths an application, a file Prisma generated, or the documentation imports, because every path it publishes is kept until the next major version. Nothing a generated `contract.d.ts`, a migration file or a file from `prisma orm init` imports is removed, so those files need no change.

The platform packages are the packages a database package is built from. Each removed module is still published by one of them, under that package's own name:

- `@prisma/orm-framework`: the contract types, components and general helpers.
- `@prisma/orm-family-sql`, or `@prisma/orm-family-mongo` for MongoDB: the database family's contract, query and migration code.
- `@prisma/orm-target-<database>`, such as `@prisma/orm-target-postgres` or `@prisma/orm-target-mariadb`: the target, adapter and driver of one database.
- `@prisma/orm-toolchain`: the CLI's tooling, such as the migration tools.

### Where this guide and its script are

This guide is part of the `prisma-8` skill, which ships inside the database package. After you install the new version, run `prisma skills sync`: it copies the skill into the project's agent skills folder, such as `.agents/skills/prisma-8/` or `.claude/skills/prisma-8/`. This guide is `upgrading/app/upgrades/<from>-to-<to>/instructions.md` in that copy, and in the commands below `<path-to-this-guide>` is the folder that holds it. Its script is `scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts` in that folder.

Run the script from that copy, not from the one under `node_modules/@prisma/orm-<database>/skills/`: Node does not strip types from a file under `node_modules`, so it refuses to run the script there.

### What the script writes

This application script differs from the extension guide's script of the same name in one way: it sends `param`, `isStructuredError` and a default import of `target/pack` or `family/pack` to the database package's own modules. The extension script sends every import of a removed path to a platform package.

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
- On MongoDB: `adapter`, `components`, `contract`, `driver`, `query-ast` and `utils`. The first three rows apply when the import takes exactly that one name; an import that takes more names goes to the platform package, as the later rows say.

| Removed path, under `@prisma/orm-<database>/` | Its replacement | Example |
| --- | --- | --- |
| `relational-core/expression`, imported for `param` alone (SQL databases) | `@prisma/orm-<database>/runtime`, which re-exports `param` | `import { param } from '@prisma/orm-mysql/relational-core/expression'` becomes `import { param } from '@prisma/orm-mysql/runtime'` |
| `utils/structured-error`, imported for `isStructuredError` alone | `@prisma/orm-<database>/runtime`, which re-exports `isStructuredError` | `import { isStructuredError } from '@prisma/orm-postgres/utils/structured-error'` becomes `import { isStructuredError } from '@prisma/orm-postgres/runtime'` |
| `target/pack` or `family/pack`, imported for its default alone, on PostgreSQL and MongoDB | `@prisma/orm-<database>/target` or `@prisma/orm-<database>/family`, whose default export is the same pack | `import pack from '@prisma/orm-postgres/target/pack'` becomes `import pack from '@prisma/orm-postgres/target'` |
| `adapter`, `driver` and every path under `adapter/`, `driver/` and `target/`, except the paths that stay and the `target/pack` imports above | the same path in the database's target package. `@prisma/orm-target-mariadb` publishes every adapter, driver and target module the MariaDB package forwarded | `@prisma/orm-mariadb/adapter/control` becomes `@prisma/orm-target-mariadb/adapter/control` |
| `components`, `contract`, `utils` and every path under them, except the paths that stay and the `utils/structured-error` imports above | the same path in `@prisma/orm-framework` | `@prisma/orm-postgres/utils/casts` becomes `@prisma/orm-framework/utils/casts`; `@prisma/orm-postgres/contract` becomes `@prisma/orm-framework/contract` |
| `family-contract` and every path under it, except the paths that stay | the family package, with `family-contract` renamed to `contract` | `@prisma/orm-postgres/family-contract/validators` becomes `@prisma/orm-family-sql/contract/validators`; `@prisma/orm-mongo/family-contract/data-type` becomes `@prisma/orm-family-mongo/contract/data-type` |
| every path under `family/`, except the paths that stay and the `family/pack` imports above | the same path in the family package: `@prisma/orm-family-sql`, or `@prisma/orm-family-mongo` for MongoDB | `@prisma/orm-postgres/family/ir` becomes `@prisma/orm-family-sql/family/ir`; `@prisma/orm-mongo/family/ir` becomes `@prisma/orm-family-mongo/family/ir` |
| `builder`, `relational-core` and every path under them and under `schema-ir/`, except the paths that stay and the `param` imports above (SQL databases) | the same path in `@prisma/orm-family-sql` | `@prisma/orm-sqlite/relational-core/ast` becomes `@prisma/orm-family-sql/relational-core/ast` |
| `query-ast` and every path under `query-ast/`, `query-builder/` and `value/`, except the paths that stay (MongoDB) | the same path in `@prisma/orm-family-mongo` | `@prisma/orm-mongo/query-ast/control` becomes `@prisma/orm-family-mongo/query-ast/control` |
| `migration-tools/contract-snapshot-store` | the same path in `@prisma/orm-toolchain` | `@prisma/orm-postgres/migration-tools/contract-snapshot-store` becomes `@prisma/orm-toolchain/migration-tools/contract-snapshot-store` |

The script changes every string that is exactly a removed path, not only those in an `import`, because a `vi.mock('…')`, a `require.resolve('…')` or a dynamic `import()` names the module the same way an import does and has to follow it. One exception: the first three rows apply only to an `import` statement, so a `vi.mock('@prisma/orm-postgres/target/pack')` goes to `@prisma/orm-target-postgres/target/pack` while `import pack from '@prisma/orm-postgres/target/pack'` goes to `@prisma/orm-postgres/target`. The same happens to a mock of `relational-core/expression` or `utils/structured-error`. Such a mock then no longer names the module the code imports: change it by hand to the path the import got. It reads strings in single quotes, in double quotes, and in backticks with nothing interpolated. It edits nothing else in a file. It cannot rewrite a path built from parts, such as a template literal with `${…}` in it.

### Run it

Commit your work first, so the script's changes can be reviewed and undone with git. Then run the script from the project root with Node.js 24 or later, which Prisma 8 already requires and which runs a TypeScript file directly by stripping its types. Node 24 may print an `ExperimentalWarning` about type stripping; it is harmless.

Run:

```sh
node <path-to-this-guide>/scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts
```

It walks the project, skipping `node_modules`, `dist`, `build` and folders whose name starts with a dot, and prints each file it changed.

For example, on PostgreSQL:

```ts
// before
import { blindCast } from '@prisma/orm-postgres/utils/casts';
import { param } from '@prisma/orm-postgres/relational-core/expression';
import postgresPack from '@prisma/orm-postgres/target/pack';
import { postgresCreateNamespace } from '@prisma/orm-postgres/target/types';

// after the script
import { blindCast } from '@prisma/orm-framework/utils/casts';
import { param } from '@prisma/orm-postgres/runtime';
import postgresPack from '@prisma/orm-postgres/target';
import { postgresCreateNamespace } from '@prisma/orm-target-postgres/target/types';
```

### List the platform packages the imports now name

The imports the script wrote name platform packages, so the project must list each of them in `package.json`. A project made by `prisma orm init` in this release lists them, beside its database package. A project created before `8.0.0-rc.26` does not: the change `list-the-platform-packages` of this same release, in the guide from `upgrade-instructions/pending/platform-packages-as-peers/`, tells it to add each one. If your `package.json` lacks them, apply that change now. Otherwise the type check at the end reports `TS2307 Cannot find module` for paths that are published.

Each package has its own version within a release, so do not copy the database package's version. Use the range the installed database package names for that package under `peerDependencies` in `node_modules/@prisma/orm-<database>/package.json`, then reinstall.

### Then replace three kinds of import by hand (recommended)

The code builds and runs as the script left it. Three kinds of import that the script pointed at a platform package bring in a Prisma helper that an application does not need: a general helper from `utils/*`, an enum type helper from `contract/enum-accessor`, and the parts of a control stack built by hand. Replacing each with plain code, or with the database package's own function, is recommended, not required. Keeping one keeps a dependency on Prisma for code that needs none.

**A general helper** from `utils/*`, which the script pointed at `@prisma/orm-framework/utils/*`. Replace it:

- `blindCast` on an ORM input: pass the plain value. The ORM's inputs accept the value a query returns, such as a string for a `Uuid` id.

  ```ts
  // before
  orm.User.where({ id: blindCast<UserId, 'the CLI passes a string'>(userId) });
  // after
  orm.User.where({ id: userId });
  ```

- `ifDefined` for an optional property:

  ```ts
  // before
  mongo({ contract, url, ...ifDefined('dbName', options.dbName) });
  // after
  mongo({ contract, url, ...(options.dbName === undefined ? {} : { dbName: options.dbName }) });
  ```

- `SimplifyDeep` on a type: name the type itself.

  ```ts
  // before
  type PostsResponse = SimplifyDeep<Awaited<ReturnType<typeof getPosts>>>;
  // after
  type PostsResponse = Awaited<ReturnType<typeof getPosts>>;
  ```

**An enum type helper** from `contract/enum-accessor`, which the script pointed at `@prisma/orm-framework/contract/enum-accessor`. Replace it with the enum accessor itself. `enums` is the client's `db.enums` (on PostgreSQL `db.enums.<namespace>`, such as `db.enums.public`), or the `enums` of the static context, such as `mongoStatic({ contract }).enums`.

```ts
// before
type Priority = EnumValues<typeof enums.Priority>;
type PriorityName = EnumMemberNames<typeof enums.Priority>;
setOrderType(blindCast<EnumValues<typeof enums.OrderType>, 'the form emits members'>(value));
// after
type Priority = (typeof enums.Priority.values)[number];
type PriorityName = (typeof enums.Priority.names)[number];
if (enums.OrderType.has(value)) setOrderType(value);
```

**A control stack built by hand** from `adapter/control`, `driver/control` or `target/control`, which the script pointed at the target package. Replace it with the client the database package's `control` path assembles:

```ts
// before, as the script left it
import { createControlClient } from '@prisma/orm-toolchain/cli/control-api';
import sql from '@prisma/orm-postgres/family/control';
import postgres from '@prisma/orm-target-postgres/target/control';
import postgresAdapter from '@prisma/orm-target-postgres/adapter/control';
import postgresDriver from '@prisma/orm-target-postgres/driver/control';

const client = createControlClient({
  family: sql,
  target: postgres,
  adapter: postgresAdapter,
  driver: postgresDriver,
  connection: process.env['DATABASE_URL'],
});

// after
import { createPostgresControlClient } from '@prisma/orm-postgres/control';

const url = process.env['DATABASE_URL'];
const client = createPostgresControlClient(url === undefined ? {} : { connection: url });
```

The other databases have the same function, with the same `connection` and `extensions` options:

- SQLite: `createSqliteControlClient` from `@prisma/orm-sqlite/control`.
- MySQL: `createMysqlControlClient` from `@prisma/orm-mysql/control`.
- MariaDB: `createMariadbControlClient` from `@prisma/orm-mariadb/control`.
- MongoDB: `createMongoControlClient` from `@prisma/orm-mongo/control`.

### One platform import stays

A PostgreSQL config that sets a PSL contract's default control policy builds the contract source itself, because the database package's `defineConfig` has no option for the policy. It imports `prismaContract` from `@prisma/orm-family-sql/contract-psl/provider` and, after the script, `postgresCreateNamespace` from `@prisma/orm-target-postgres/target/types`. Keep both: this is the one case where application config imports a platform package.

### Check the result

Search the project for an import of a path the database packages no longer publish. This command lists every `@prisma/orm-<database>/…` string outside `node_modules`, then drops the paths that stay. It finds the same paths as this guide's detection patterns, which `grep -E` cannot run as written:

```sh
grep -rnoE --exclude-dir=node_modules '@prisma/orm-(postgres|sqlite|mysql|mariadb|mongo)/[A-Za-z0-9_./$-]*' . \
  | grep -vE ':@prisma/orm-postgres/(adapter/column-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|family|family-contract/types|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|runtime|serverless|static|target|target/codec-ids|target/codec-types|target/full-text|target/migration|target/operation-types|target/planner-target-details|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-sqlite/(adapter/codec-types|adapter/column-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|family-contract/types|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|runtime|static|target/codec-ids|target/codec-types|target/migration|target/planner-target-details|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-mysql/(adapter/codec-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|define-contract|family-contract/types|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|runtime|static|target/codec-ids|target/codec-types|target/migration|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-mariadb/(adapter/codec-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|family-contract/types|family-runtime|family/control|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|runtime|static|target/migration|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-mongo/(bson|components/runtime|config|contract-builder|contract-types|contract/types|control|family|family-contract|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm|query-ast/execution|query-builder|runtime|static|target|target/codec-ids|target/codec-types|target/migration|target/runtime|value|vite-plugin-contract-emit)$'
```

Each line it prints is a file, a line and a path that is no longer published. That includes a `vi.mock` or `require.resolve` argument the script missed, and a path the script could not rewrite: a template literal with `${…}` in it shows as a path that ends at `$`, and a path built from parts shows as the part with the database package's name. Change each one by the table above. Then run the project's type check, such as `tsc --noEmit`: an import of a path that is no longer published fails with `TS2307 Cannot find module`.
