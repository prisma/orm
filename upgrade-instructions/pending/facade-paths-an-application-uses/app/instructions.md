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

### What changed

From release 8.0 every path a Prisma package publishes is kept until 9.0. So each database package (`@prisma/orm-postgres`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb`, `@prisma/orm-mongo`) now publishes only what applications and generated files import, where it used to forward the platform packages whole. The platform packages are the packages a database package is built from, and each removed path is still published by one of them, under its own name:

- `@prisma/orm-framework`: the contract types, the components and the general helpers.
- `@prisma/orm-family-sql`, or `@prisma/orm-family-mongo` for MongoDB: the database family's contract, query and migration code.
- `@prisma/orm-target-<database>`, such as `@prisma/orm-target-postgres`: the target, adapter and driver of one database.
- `@prisma/orm-toolchain`: the command-line tooling, such as the migration tools.

This guide's script rewrites each import of a removed path. Files Prisma generated, such as `contract.d.ts` and migration files, import nothing that was removed. The extension guide has a script of the same name that sends every import to a platform package; this one sends a few to the database package's own modules.

### Where the guide and its script are

This guide is part of the `prisma-8` skill. The skill ships inside the database package; after you install the new version, `prisma skills sync` copies it into the project's agent skills folder, `.agents/skills/prisma-8/` or `.claude/skills/prisma-8/`. The script sits beside this guide in that copy, for example:

```text
.agents/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts
```

Run it from that copy, not from the one under `node_modules/@prisma/orm-<database>/skills/`: Node does not strip types from a file under `node_modules`, so it refuses to run the script there. You need Node.js 24 or later, which Prisma 8 already requires; it runs the TypeScript file directly. It may print an `ExperimentalWarning` about type stripping, which is harmless.

The script works on the folder you give it, or on the working directory, and every folder below it except `node_modules`, `dist`, `build` and folders whose name starts with a dot. In a monorepo, one run at the repository root covers every project in it; a run in each project that imports Prisma works too.

### Run the script

Commit your work first, so the script's changes can be reviewed and undone with git. Then, from the project root:

```sh
node .agents/skills/prisma-8/upgrading/<guide>/scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts
```

where `<guide>` is the folder of this guide, such as `app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26`. The script prints each file it changed. For example:

```ts
// before
import { blindCast } from '@prisma/orm-postgres/utils/casts';
import { param } from '@prisma/orm-postgres/relational-core/expression';
import postgresPack from '@prisma/orm-postgres/target/pack';

// after the script
import { blindCast } from '@prisma/orm-framework/utils/casts';
import { param } from '@prisma/orm-postgres/runtime';
import postgresPack from '@prisma/orm-postgres/target';
```

### Change by hand what the script cannot

#### A mock of a path the script sent to the database package

The script sends an `import` that takes only the default of `target/pack` or `family/pack` (PostgreSQL and MongoDB), only `param` from `relational-core/expression` (PostgreSQL, SQLite, MySQL and MariaDB), or only `isStructuredError` from `utils/structured-error` to the database package's own module. A `vi.mock(…)` or `require.resolve(…)` of the same path is not an `import`, so the script sends it to the platform package, and it no longer names the module the code imports. Change it by hand to the path the import got:

```ts
// after the script
import postgresPack from '@prisma/orm-postgres/target';
vi.mock('@prisma/orm-target-postgres/target/pack');

// after your change
import postgresPack from '@prisma/orm-postgres/target';
vi.mock('@prisma/orm-postgres/target');
```

This command lists each mock or resolve call of those four platform paths. Change the ones whose `import` in the same code now names the database package:

```sh
grep -rnE --include='*.ts' --include='*.mts' --include='*.cts' --include='*.tsx' --include='*.js' --include='*.mjs' --include='*.cjs' --include='*.jsx' --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build --exclude-dir='.?*' \
  "(mock|doMock|resolve)\\(['\"\`]@prisma/orm-(target-(postgres|mongo)/target/pack|family-(sql|mongo)/family/pack|family-sql/relational-core/expression|framework/utils/structured-error)['\"\`]" *
```

#### Recommended: replace three platform helpers with plain code

Three kinds of import now name a Prisma platform helper an application does not need. The code builds and runs as it is; replacing them removes a dependency on a Prisma platform helper.

A helper from `@prisma/orm-framework/utils/*`: replace `blindCast` on an ORM input with the plain value, which the ORM's inputs accept as a query returns it; `ifDefined` with a spread; and `SimplifyDeep` with the type itself. Nothing changes at run time:

```ts
// before
orm.User.where({ id: blindCast<UserId, 'the CLI passes a string'>(userId) });
mongo({ contract, url, ...ifDefined('dbName', options.dbName) });
type PostsResponse = SimplifyDeep<Awaited<ReturnType<typeof getPosts>>>;

// after
orm.User.where({ id: userId });
mongo({ contract, url, ...(options.dbName === undefined ? {} : { dbName: options.dbName }) });
type PostsResponse = Awaited<ReturnType<typeof getPosts>>;
```

An enum helper from `@prisma/orm-framework/contract/enum-accessor`. Use the enum accessor, `db.enums` on the client (`db.enums.<namespace>` on PostgreSQL) or the `enums` of the static context, such as `mongoStatic({ contract }).enums`. The `has` guard changes behaviour: a value that is not a member is now skipped, where the cast passed it on.

```ts
// before
type Priority = EnumValues<typeof enums.Priority>;
setOrderType(blindCast<EnumValues<typeof enums.OrderType>, 'the form emits members'>(value));

// after
type Priority = (typeof enums.Priority.values)[number];
if (enums.OrderType.has(value)) setOrderType(value);
```

A control stack built by hand from `adapter/control`, `driver/control` and `target/control`. The database package's `control` path assembles the same client:

```ts
// before
import { createControlClient } from '@prisma/orm-toolchain/cli/control-api';
import sql from '@prisma/orm-postgres/family/control';
import postgres from '@prisma/orm-target-postgres/target/control';
import postgresAdapter from '@prisma/orm-target-postgres/adapter/control';
import postgresDriver from '@prisma/orm-target-postgres/driver/control';
const url = process.env['DATABASE_URL'];
const client = createControlClient({
  family: sql,
  target: postgres,
  adapter: postgresAdapter,
  driver: postgresDriver,
  ...(url === undefined ? {} : { connection: url }),
});

// after
import { createPostgresControlClient } from '@prisma/orm-postgres/control';
const url = process.env['DATABASE_URL'];
const client = createPostgresControlClient(url === undefined ? {} : { connection: url });
```

The other databases have `createSqliteControlClient`, `createMysqlControlClient`, `createMariadbControlClient` and `createMongoControlClient`, each from its database package's `control`.

#### Do not replace: the PSL default control policy

A PostgreSQL config that sets a PSL contract's default control policy builds the contract source itself, because the database package's `defineConfig` has no option for the policy. It imports `prismaContract` from `@prisma/orm-family-sql/contract-psl/provider` and, after the script, `postgresCreateNamespace` from `@prisma/orm-target-postgres/target/types`. This is the one platform import you should not replace by hand.

### List the platform packages in `package.json`

The script's imports name platform packages, so the project must list each one it now imports. This command prints the packages the code names:

```sh
grep -rnoE --include='*.ts' --include='*.mts' --include='*.cts' --include='*.tsx' --include='*.js' --include='*.mjs' --include='*.cjs' --include='*.jsx' --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build --exclude-dir='.?*' \
  '@prisma/orm-(framework|family-sql|family-mongo|target-[a-z]+|toolchain)' * \
  | sed 's/.*://' | sort -u
```

Add each one that `package.json` does not list yet to the same field as the database package, usually `dependencies`, with its version:

- On the release candidates, every package has the database package's version, as the `list-the-platform-packages` change in this release's guide says.
- From release 8.0 each package has its own version: copy the range the installed database package names for that package under `peerDependencies` in `node_modules/@prisma/orm-<database>/package.json`.

```json
{
  "@prisma/orm-family-sql": "<version of @prisma/orm-family-sql>",
  "@prisma/orm-framework": "<version of @prisma/orm-framework>"
}
```

A project made by `prisma orm init` in this release already lists them. A project created before `8.0.0-rc.26` lists none of them; apply the `list-the-platform-packages` change in this release's guide first. Without them, the type check below reports `TS2307 Cannot find module` for paths that are published. Then reinstall.

### Check the result

Run this in the folder you ran the script in. It searches the files the script reads, outside folders whose name starts with a dot, for a path the database packages no longer publish. This command lists every `@prisma/orm-<database>/…` path in them, then drops the paths each database package still publishes:

```sh
grep -rnoE --include='*.ts' --include='*.mts' --include='*.cts' --include='*.tsx' --include='*.js' --include='*.mjs' --include='*.cjs' --include='*.jsx' --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build --exclude-dir='.?*' \
  '@prisma/orm-(postgres|sqlite|mysql|mariadb|mongo)/[A-Za-z0-9_./$-]*' * \
  | grep -vE ':@prisma/orm-postgres/(adapter/column-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|family|family-contract/types|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|package.json|runtime|serverless|static|target|target/codec-ids|target/codec-types|target/full-text|target/migration|target/operation-types|target/planner-target-details|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-sqlite/(adapter/codec-types|adapter/column-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|family-contract/types|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|package.json|runtime|static|target/codec-ids|target/codec-types|target/migration|target/planner-target-details|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-mysql/(adapter/codec-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|define-contract|family-contract/types|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|package.json|runtime|static|target/codec-ids|target/codec-types|target/migration|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-mariadb/(adapter/codec-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|family-contract/types|family-runtime|family/control|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|package.json|runtime|static|target/migration|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-mongo/(bson|components/runtime|config|contract-builder|contract-types|contract/types|control|family|family-contract|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm|package.json|query-ast/execution|query-builder|runtime|static|target|target/codec-ids|target/codec-types|target/migration|target/runtime|value|vite-plugin-contract-emit)$'
```

Each line it prints is a file, a line and a path that is no longer published. A template literal with `${…}` in it shows as a path that ends at `$`, and a path built from parts shows as its first part. Change each one by the reference below. Then run the type check, such as `tsc --noEmit`: an import of a path that is no longer published fails with `TS2307 Cannot find module`.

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

The first three rows apply to an `import` statement that takes exactly that one name; an import that takes more names, and a `vi.mock` or `require.resolve` of the path, follow the later rows. The script rewrites only a path that release `8.0.0-rc.25` published and this release removes, and leaves every other path, including a path an older release removed. It changes every string that is exactly such a path, in single quotes, double quotes, or backticks with nothing interpolated, wherever it is in the file, and edits nothing else. It cannot rewrite a path built from parts. The paths below are under `@prisma/orm-<database>/`, and each row skips the paths that stay.

| Removed path | Its replacement | Example |
| --- | --- | --- |
| `relational-core/expression`, imported for `param` alone (PostgreSQL, SQLite, MySQL and MariaDB) | `@prisma/orm-<database>/runtime`, which re-exports `param` | `import { param } from '@prisma/orm-mysql/relational-core/expression'` becomes `import { param } from '@prisma/orm-mysql/runtime'` |
| `utils/structured-error`, imported for `isStructuredError` alone | `@prisma/orm-<database>/runtime`, which re-exports `isStructuredError` | `import { isStructuredError } from '@prisma/orm-postgres/utils/structured-error'` becomes `import { isStructuredError } from '@prisma/orm-postgres/runtime'` |
| `target/pack` or `family/pack`, imported for its default alone (PostgreSQL and MongoDB) | the bare `@prisma/orm-<database>/target` or `@prisma/orm-<database>/family`, whose default export is the same pack | `import pack from '@prisma/orm-postgres/target/pack'` becomes `import pack from '@prisma/orm-postgres/target'` |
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
