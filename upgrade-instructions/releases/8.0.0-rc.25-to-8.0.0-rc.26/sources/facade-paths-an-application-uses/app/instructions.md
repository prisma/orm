---
changes:
  - id: facade-paths-an-application-uses
    summary: |
      The database packages (`@prisma/orm-postgres`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb` and `@prisma/orm-mongo`) now publish only the paths an application, a generated file or the documentation imports. The paths they forwarded from the platform packages and no application needs are removed: every `utils` and `driver` path, every `relational-core` path but `relational-core/ast`, the `control` path of the adapter, driver and target, and most of the `adapter`, `target`, `components`, `contract`, `family-contract` and `family` paths. Each removed module is still published by a platform package, under that package's own name. Run this guide's colocated script: it changes each such import to the platform package's path; on PostgreSQL and MongoDB, an import of the default alone from `target/pack` or `family/pack` to the database package's own `target` or `family`; and an import of `param` alone or `isStructuredError` alone to the database package's `runtime`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs,jsx}"
      matches:
        - "['\"`]@prisma/orm-(postgres|sqlite|mysql|mariadb|mongo)/(utils|driver)(/[A-Za-z0-9_./-]*)?['\"`]"
        - "['\"`]@prisma/orm-(postgres|sqlite|mysql|mariadb|mongo)/(adapter|builder|components|contract|relational-core|query-ast)['\"`]"
        - "['\"`]@prisma/orm-(postgres|sqlite|mysql|mariadb)/family-contract['\"`]"
        - "['\"`]@prisma/orm-(postgres|sqlite|mysql|mariadb|mongo)/(builder/(?!runtime['\"`]|types['\"`])|components/(?!runtime['\"`])|contract/(?!types['\"`])|family-contract/(?!types['\"`])|family/(?!control['\"`])|relational-core/(?!ast['\"`])|migration-tools/(?!aggregate['\"`]|hash['\"`]|io['\"`]|spaces['\"`])|query-ast/(?!execution['\"`])|query-builder/|schema-ir/|value/)"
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

This guide's script rewrites each import of a removed path. Files Prisma generated, such as `contract.d.ts` and migration files, import nothing that was removed. The extension guide has a script of the same file name, which sends every import to a platform package; this one sends a few to the database package's own modules. The folder each sits in, `upgrading/app/` or `upgrading/extension/`, tells them apart.

### Where the guide and its script are

This guide is part of the `prisma-8` skill. The skill ships inside the database package; after you install the new version, `prisma skills sync` copies it into the agent skills folder of each harness the project uses: `.agents/skills/prisma-8/`, `.claude/skills/prisma-8/`, `.cursor/skills/prisma-8/` or `.windsurf/skills/prisma-8/`. Any one of these copies will do. The script sits beside this guide in that copy, for example:

```text
.agents/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts
```

Run it from that copy, not from the one under `node_modules/@prisma/orm-<database>/skills/`: Node does not strip types from a file under `node_modules`, so it refuses to run the script there. You need Node.js 24 or later, which Prisma 8 already requires; it runs the TypeScript file directly. It may print an `ExperimentalWarning` about type stripping, which is harmless.

The script works on the folder you give it, or on the working directory, and every folder below it except `node_modules`, `dist`, `build` and folders whose name starts with a dot. In a monorepo, one run at the repository root covers every project in it; a run in each project that imports Prisma works too.

### Run the script

Commit your work first, so the script's changes can be reviewed and undone with git. Then run the script from the folder that holds the skills copy, usually the project root, and give it the folder to work on; `.` is the working directory, which is also the default. With the copy in `.agents/`:

```sh
node .agents/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts .
```

With another copy, replace `.agents` with `.claude`, `.cursor` or `.windsurf`. The script prints each file it changed. For example:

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

The script sends three kinds of `import` to the database package's own module:

- one that takes only the default of `target/pack` or `family/pack` (PostgreSQL and MongoDB);
- one that takes only `param` from `relational-core/expression` (PostgreSQL, SQLite, MySQL and MariaDB);
- one that takes only `isStructuredError` from `utils/structured-error`.

A `vi.mock(…)` or `require.resolve(…)` of the same path is not an `import`, so the script sends it to the platform package. `vi.mock` replaces the module its path names, and the code now imports a different module, the database package's, which only re-exports the mocked one; whether the test then sees the mock depends on how the test runner treats that re-export. Change the mock by hand to name the same path as its import, so the mock and the import name one module:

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

#### Recommended: replace three kinds of platform import

Three kinds of import now name a Prisma platform module an application does not need: two helpers that become plain code, and a control stack that becomes `create<Database>ControlClient`. The code builds and runs as it is; replacing them removes a dependency on a Prisma platform helper.

A helper from `@prisma/orm-framework/utils/*`. Replace `blindCast` on an ORM input with the plain value: an ORM input takes the same type a query returns for that field, such as a string for a `Uuid` id. Replace `ifDefined` with a spread, and `SimplifyDeep` with the type itself. Nothing changes at run time. A `blindCast` that is not on an ORM input stays, and keeps importing from `@prisma/orm-framework/utils/casts`.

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

An enum helper from `@prisma/orm-framework/contract/enum-accessor`. Use the enum accessor: `db.enums` on the client, with the namespace on PostgreSQL, such as `db.enums.public.Priority`, or the `enums` of the static context, such as `mongoStatic({ contract }).enums`.

```ts
// before
type Priority = EnumValues<typeof db.enums.public.Priority>;
setOrderType(blindCast<EnumValues<typeof db.enums.public.OrderType>, 'the form emits members'>(value));

// after
type Priority = (typeof db.enums.public.Priority.values)[number];
if (db.enums.public.OrderType.has(value)) setOrderType(value);
```

The `has` guard changes behaviour: a value that is not a member is now skipped, where the cast passed it on.

A control stack built by hand from `adapter/control`, `driver/control` and `target/control`. The database package's `control` path assembles the same client:

```ts
// after the script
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

// after your change
import { createPostgresControlClient } from '@prisma/orm-postgres/control';
const url = process.env['DATABASE_URL'];
const client = createPostgresControlClient(url === undefined ? {} : { connection: url });
```

The other databases have `createSqliteControlClient`, `createMysqlControlClient`, `createMariadbControlClient` and `createMongoControlClient`, each from its database package's `control`.

#### Keep: the two imports of a PSL default control policy

A PostgreSQL config that sets a PSL contract's default control policy builds the contract source itself, because the database package's `defineConfig` has no option for the policy. It imports `prismaContract` from `@prisma/orm-family-sql/contract-psl/provider` and, after the script, `postgresCreateNamespace` from `@prisma/orm-target-postgres/target/types`. Keep both: they are the two platform imports you should not replace by hand.

### List the platform packages in `package.json`

A project created before `8.0.0-rc.26` lists none of the platform packages. Apply the `list-the-platform-packages` change in this release's guide first: it adds every platform package the database package names, so after it the search below finds nothing to add. A project that already lists them still needs the search, since an import may now name a platform package it does not list.

The script's imports name platform packages, so the project must list each one it now imports. This command prints the packages the code names; in a monorepo, run it in each project:

```sh
grep -rnoE --include='*.ts' --include='*.mts' --include='*.cts' --include='*.tsx' --include='*.js' --include='*.mjs' --include='*.cjs' --include='*.jsx' --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build --exclude-dir='.?*' \
  '@prisma/orm-(framework|family-sql|family-mongo|target-[a-z]+|toolchain)' * \
  | sed 's/.*://' | sort -u
```

Add each one that `package.json` does not list yet to the same field as the database package, usually `dependencies`, then reinstall. On the release candidates every package has the database package's version, as the `list-the-platform-packages` change in this release's guide says:

```json
"dependencies": {
  "@prisma/orm-family-sql": "<version of @prisma/orm-family-sql>",
  "@prisma/orm-framework": "<version of @prisma/orm-framework>"
}
```

Without them, the type check below reports `TS2307 Cannot find module` for paths that are published.

### Check the result

Run this in the folder you ran the script in. It searches the files the script reads, outside folders whose name starts with a dot, for a path the database packages no longer publish. This command lists every `@prisma/orm-<database>/…` path in them, then drops the paths each database package still publishes:

```sh
grep -rnoE --include='*.ts' --include='*.mts' --include='*.cts' --include='*.tsx' --include='*.js' --include='*.mjs' --include='*.cjs' --include='*.jsx' --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=build --exclude-dir='.?*' \
  '@prisma/orm-(postgres|sqlite|mysql|mariadb|mongo)/[A-Za-z0-9_./$-]*' * \
  | grep -vE ':@prisma/orm-postgres/(adapter/column-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|family|family-contract/types|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|package.json|relational-core/ast|runtime|serverless|static|target|target/codec-ids|target/codec-types|target/full-text|target/migration|target/operation-types|target/planner-target-details|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-sqlite/(adapter/codec-types|adapter/column-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|family-contract/types|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|package.json|relational-core/ast|runtime|static|target/codec-ids|target/codec-types|target/migration|target/planner-target-details|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-mysql/(adapter/codec-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|define-contract|family-contract/types|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|package.json|relational-core/ast|runtime|static|target/codec-ids|target/codec-types|target/migration|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-mariadb/(adapter/codec-types|builder/runtime|builder/types|components/runtime|config|contract-builder|contract-types|contract/types|control|family-contract/types|family-runtime|family/control|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm-client|package.json|relational-core/ast|runtime|static|target/migration|target/runtime|vite-plugin-contract-emit)$|:@prisma/orm-mongo/(bson|components/runtime|config|contract-builder|contract-types|contract/types|control|family|family-contract|family-runtime|family/control|init|migration|migration-tools/aggregate|migration-tools/hash|migration-tools/io|migration-tools/spaces|orm|package.json|query-ast/execution|query-builder|runtime|static|target|target/codec-ids|target/codec-types|target/migration|target/runtime|value|vite-plugin-contract-emit)$'
```

Each line it prints is a file, a line and a path that is no longer published. A template literal with `${…}` in it shows as a path that ends at `$`, and a path built from parts shows as its first part. Change each one by the reference below. Two kinds of line the reference does not cover:

- `@prisma/orm-postgres/adapter/operation-types` in a stored migration snapshot comes from a release before `8.0.0-rc.12`, which removed that path. The script leaves it. Leave it too, or point it at `@prisma/orm-postgres/target/operation-types`.
- An `@prisma/orm-postgres/internal/…` path, or a `family-runtime/internal/prepared-query` path, named internals that were there only for the Supabase extension, and another change removes them. An application has no replacement for them; the extension guide's `postgres-client-parts-early-access-names` change lists the Early Access names that replace them for an extension.

Then run the type check, such as `tsc --noEmit`: an import of a path that is no longer published fails with `TS2307 Cannot find module`.

### Reference

#### The paths that stay

Each database package still publishes these paths, and the script leaves them. The bare `target` and `family` exist only on PostgreSQL and MongoDB: each default-exports a pack, the object that describes the target or the family to the contract builder, `target` the database's and `family` its family's. `package.json` always stays. MariaDB has no `init`, the module `prisma orm init` loads for a database: its package does not publish one, so the missing `yes` is not a mistake.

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
| `relational-core/ast` | yes | yes | yes | yes |  |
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

The script:

- rewrites only a path that release `8.0.0-rc.25` published and this change removes. It leaves every other path: one an older release removed, and the `internal/…` paths that the `postgres-client-parts-early-access-names` change in this release's extension guide removes.
- changes every string that is exactly such a path, in single quotes, double quotes, or backticks with nothing interpolated, wherever it is in the file, and edits nothing else.
- cannot rewrite a path built from parts.

The paths below are under `@prisma/orm-<database>/`, and each row skips the paths that stay.

The first three rows apply to an `import` statement that takes exactly that one name. An import that takes more names, and a `vi.mock` or `require.resolve` of the path, follow the later rows.

| Removed path | Its replacement | Example |
| --- | --- | --- |
| `relational-core/expression`, imported for `param` alone (PostgreSQL, SQLite, MySQL and MariaDB) | `@prisma/orm-<database>/runtime`, which re-exports `param` | `import { param } from '@prisma/orm-mysql/relational-core/expression'` becomes `import { param } from '@prisma/orm-mysql/runtime'` |
| `utils/structured-error`, imported for `isStructuredError` alone | `@prisma/orm-<database>/runtime`, which re-exports `isStructuredError` | `import { isStructuredError } from '@prisma/orm-postgres/utils/structured-error'` becomes `import { isStructuredError } from '@prisma/orm-postgres/runtime'` |
| `target/pack` or `family/pack`, imported for its default alone (PostgreSQL and MongoDB) | the bare `@prisma/orm-<database>/target` or `@prisma/orm-<database>/family`, whose default export is the same pack | `import pack from '@prisma/orm-postgres/target/pack'` becomes `import pack from '@prisma/orm-postgres/target'` |
| under `adapter/`, `driver/` and `target/` | the same path in `@prisma/orm-target-<database>` | `@prisma/orm-postgres/target/types` becomes `@prisma/orm-target-postgres/target/types`; `@prisma/orm-mariadb/adapter/control` becomes `@prisma/orm-target-mariadb/adapter/control` |
| under `components/`, `contract/` and `utils/` | the same path in `@prisma/orm-framework` | `@prisma/orm-postgres/utils/casts` becomes `@prisma/orm-framework/utils/casts` |
| under `family-contract/` | the family package, with `family-contract` renamed to `contract`; `canonicalization-hooks` goes to `contract/normal-form`, its name in this release, where `normalizeSqlStorage` or `normalizeMongoStorage` replaces the old hooks object (see the `contract-hash-inputs` change) | `@prisma/orm-postgres/family-contract/index-types` becomes `@prisma/orm-family-sql/contract/index-types`; `@prisma/orm-mongo/family-contract/data-type` becomes `@prisma/orm-family-mongo/contract/data-type` |
| under `family/` | the same path in `@prisma/orm-family-sql`, or `@prisma/orm-family-mongo` for MongoDB | `@prisma/orm-postgres/family/pack` becomes `@prisma/orm-family-sql/family/pack`; `@prisma/orm-mongo/family/ir` becomes `@prisma/orm-family-mongo/family/ir` |
| under `builder/`, `relational-core/` and `schema-ir/` (PostgreSQL, SQLite, MySQL and MariaDB) | the same path in `@prisma/orm-family-sql` | `@prisma/orm-sqlite/relational-core/plan` becomes `@prisma/orm-family-sql/relational-core/plan` |
| under `query-ast/`, `query-builder/` and `value/` (MongoDB) | the same path in `@prisma/orm-family-mongo` | `@prisma/orm-mongo/query-ast/control` becomes `@prisma/orm-family-mongo/query-ast/control` |
| `migration-tools/contract-snapshot-store` | the same path in `@prisma/orm-toolchain` | `@prisma/orm-postgres/migration-tools/contract-snapshot-store` becomes `@prisma/orm-toolchain/migration-tools/contract-snapshot-store`. The `platform-paths-an-extension-uses` change, in the same release, then stops publishing that path; its guide says what to do |

A row also covers its folder's own path, with no subpath, where the database package published one:

- On PostgreSQL, SQLite, MySQL and MariaDB: `adapter`, `builder`, `components`, `contract`, `driver`, `family-contract`, `relational-core` and `utils`.
- On MongoDB: `adapter`, `components`, `contract`, `driver`, `query-ast` and `utils`.
