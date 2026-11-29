---
changes:
  - id: facade-paths-an-application-uses
    summary: |
      The database packages (`@prisma/orm-postgres`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb` and `@prisma/orm-mongo`) now publish only the paths an application, a generated file or the documentation imports. The paths they forwarded from the platform packages and no application needs are removed: every `utils`, `driver` and `relational-core` path, the `control` path of the adapter, driver and target, and most of the `adapter`, `target`, `components`, `contract`, `family-contract` and `family` paths. Each removed module is still published by a platform package, under that package's own name. Run this guide's colocated script: it changes each such import to the platform package's path; on PostgreSQL and MongoDB, an import of the default alone from `target/pack` or `family/pack` to the database package's own `target` or `family`; and an import of `param` alone or `isStructuredError` alone to the database package's `runtime`.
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

A database package such as `@prisma/orm-postgres` used to forward the platform packages whole under its own name: every helper in `@prisma/orm-framework/utils`, the driver, the migration planner and many more. From this release it forwards only the paths an application, a file Prisma generated, or the documentation imports, because every path it publishes is kept until the next major version. Nothing a generated `contract.d.ts`, a migration file or a file from `prisma orm init` imports is removed, so those files need no change.

### The platform packages

The platform packages are the packages a database package is built from. Each removed module is still published by one of them, under that package's own name:

- `@prisma/orm-framework`: the contract types, components and general helpers.
- `@prisma/orm-family-sql`, or `@prisma/orm-family-mongo` for MongoDB: the database family's contract, query and migration code.
- `@prisma/orm-target-<database>`, such as `@prisma/orm-target-postgres` or `@prisma/orm-target-mariadb`: the target, adapter and driver of one database.
- `@prisma/orm-toolchain`: the CLI's tooling, such as the migration tools.

A project made by `prisma orm init` in this release lists them in `package.json`, beside its database package. A project created before `8.0.0-rc.26` does not: the change `list-the-platform-packages` of this same release, in the guide from `upgrade-instructions/pending/platform-packages-as-peers/`, tells it to add each one, at the same version as the database package. If your `package.json` lacks them, apply that change first. Otherwise the imports this script writes name packages your project does not list, and the type check at the end reports `TS2307 Cannot find module` for paths that are published.

### What the script writes

The script is this guide's own: `scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts`, next to this `instructions.md`. The extension guide ships a script of the same name that differs in one way: only this application script sends `param`, `isStructuredError` and a default import of `target/pack` or `family/pack` to the database package's own modules. The extension script sends every import to a platform package.

The paths below are under `@prisma/orm-<database>/`, where `<database>` is `postgres`, `sqlite`, `mysql`, `mariadb` or `mongo`. A row that names `x/*` also covers the path `x` with no subpath, for `adapter`, `builder`, `components`, `contract`, `driver`, `family-contract` (SQL databases), `query-ast`, `relational-core`, `schema-ir` and `utils`: `@prisma/orm-postgres/contract` becomes `@prisma/orm-framework/contract`. The database package's own `target` and `family` stay.

| Removed path | Its replacement | Example, before and after |
| --- | --- | --- |
| `param` alone from `relational-core/expression` (SQL databases), and `isStructuredError` alone from `utils/structured-error` | the same name from `@prisma/orm-<database>/runtime`; an import that takes more names goes to the platform package, as the rows below say | `import { param } from '@prisma/orm-mysql/relational-core/expression'` becomes `import { param } from '@prisma/orm-mysql/runtime'` |
| the default alone from `target/pack` or `family/pack`, on PostgreSQL and MongoDB | the same pack, the default export of `@prisma/orm-<database>/target` or `@prisma/orm-<database>/family`. An import that also takes named exports goes to the platform package's `target/pack` or `family/pack`, as it does on SQLite, MySQL and MariaDB, whose database packages have no `target` or `family` of their own | `import pack from '@prisma/orm-postgres/target/pack'` becomes `import pack from '@prisma/orm-postgres/target'` |
| `target/*`, `adapter/*`, `driver/*` | the same path in the database's target package. A MariaDB import goes to `@prisma/orm-target-mariadb` | `@prisma/orm-mariadb/adapter/control` becomes `@prisma/orm-target-mariadb/adapter/control` |
| `components/*`, `contract/*`, `utils/*` | the same path in `@prisma/orm-framework` | `@prisma/orm-postgres/utils/casts` becomes `@prisma/orm-framework/utils/casts` |
| `family-contract/*` | `contract/*` in the family package: the name changes from `family-contract` to `contract` | `@prisma/orm-postgres/family-contract/validators` becomes `@prisma/orm-family-sql/contract/validators`; `@prisma/orm-mongo/family-contract/data-type` becomes `@prisma/orm-family-mongo/contract/data-type` |
| `family/*` | the same path in the family package: `@prisma/orm-family-sql`, or `@prisma/orm-family-mongo` for MongoDB | `@prisma/orm-postgres/family/ir` becomes `@prisma/orm-family-sql/family/ir`; `@prisma/orm-mongo/family/ir` becomes `@prisma/orm-family-mongo/family/ir` |
| `builder/*`, `relational-core/*`, `schema-ir/*` (SQL databases) | the same path in `@prisma/orm-family-sql` | `@prisma/orm-sqlite/relational-core/ast` becomes `@prisma/orm-family-sql/relational-core/ast` |
| `query-ast/*`, `query-builder/*`, `value/*` (MongoDB) | the same path in `@prisma/orm-family-mongo` | `@prisma/orm-mongo/query-ast/control` becomes `@prisma/orm-family-mongo/query-ast/control` |
| `migration-tools/contract-snapshot-store` | the same path in `@prisma/orm-toolchain` | `@prisma/orm-postgres/migration-tools/contract-snapshot-store` becomes `@prisma/orm-toolchain/migration-tools/contract-snapshot-store` |

The script rewrites every string in single quotes, double quotes or backticks with no `${…}` that is exactly a removed path, not only those in an `import`: a `vi.mock('…')`, a `require.resolve('…')` or a dynamic ``import(`…`)`` names the module the same way an import does, and has to follow it. It edits nothing else in a file.

### Run it

Commit your work first, so the script's changes can be reviewed and undone with git. Then run the script from the project root with Node.js 24 or later, which Prisma 8 already requires and which runs a TypeScript file directly by stripping its types:

```sh
node <path-to-this-guide>/scripts/facade-paths-an-application-uses/facade-paths-an-application-uses.ts
```

It walks the project, skipping `node_modules`, `dist`, `build` and folders whose name starts with a dot, and prints each file it changed. A second run changes nothing.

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

### Then change three kinds of import by hand

After the script, these imports name a platform package, which works. An application does not need them, so remove them by hand.

**A general helper** from `utils/*`, such as `blindCast`, `ifDefined` or `SimplifyDeep`, which the script pointed at `@prisma/orm-framework/utils/*`. An application does not need Prisma for these.

- A cast to an ORM input: pass the plain value. The ORM's inputs accept the value a query returns, such as a string for a `Uuid` id.

  ```ts
  // before
  orm.User.where({ id: blindCast<UserId, 'the CLI passes a string'>(userId) });
  // after
  orm.User.where({ id: userId });
  ```

- An optional property:

  ```ts
  // before
  mongo({ contract, url, ...ifDefined('dbName', options.dbName) });
  // after
  mongo({ contract, url, ...(options.dbName === undefined ? {} : { dbName: options.dbName }) });
  ```

- A type made readable with `SimplifyDeep`: name the type itself, `type PostsResponse = Awaited<ReturnType<typeof getPosts>>;`.
- An enum value from a form: narrow it with the enum accessor's `has`. `enums` is the client's `db.enums` (on PostgreSQL `db.enums.<namespace>`, such as `db.enums.public`), or the `enums` of the static context, such as `mongoStatic({ contract }).enums`.

  ```ts
  // before
  setOrderType(blindCast<EnumValues<typeof enums.OrderType>, 'the form emits members'>(value));
  // after
  if (enums.OrderType.has(value)) setOrderType(value);
  ```

**An enum type helper** from `contract/enum-accessor`, which the script pointed at `@prisma/orm-framework/contract/enum-accessor`. Write the unions from the accessor itself:

```ts
// before
type Priority = EnumValues<typeof enums.Priority>;
type PriorityName = EnumMemberNames<typeof enums.Priority>;
// after
type Priority = (typeof enums.Priority.values)[number];
type PriorityName = (typeof enums.Priority.names)[number];
```

**A control stack built by hand** from `adapter/control`, `driver/control` or `target/control`, which the script pointed at the target package. The database package's `control` path gives the assembled client:

```ts
// before: a family, target, adapter and driver from @prisma/orm-postgres/*/control, put together by hand
// after
import { createPostgresControlClient } from '@prisma/orm-postgres/control';
const client = createPostgresControlClient({ connection: process.env['DATABASE_URL'] });
```

### Check the result

Run the script again: it prints nothing once no file holds a removed path. Then run the project's type check, such as `tsc --noEmit`: an import of a path that is no longer published fails with `TS2307 Cannot find module`.
