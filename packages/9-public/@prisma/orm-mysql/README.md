# @prisma/orm-mysql

The package a MySQL application imports Prisma from. It wires the framework, the SQL family, and the MySQL target together.

> **Maturity level: Early Access.** This package is published so that you can try it. It may have known failures, and any new version may change it. At each new release you edit the Prisma lines in your `package.json` by hand, and [Versions and support](https://github.com/prisma/orm/blob/main/docs/oss/versioning.md#a-new-minor-below-ga) shows how. Until release 8.0 it is published as `8.0.0-rc.N`, like every Prisma 8 package, and any of those versions may contain breaking changes.

This package is built from other Prisma packages, the platform packages, and your application lists them beside it in `package.json`. `prisma orm init` writes those lines for you. To add them by hand:

- Until release 8.0, give every `@prisma/orm-*` package the same exact version, such as `8.0.0-rc.25`.
- From release 8.0, use the command below. It is written for release 8.0. For a later release, such as 8.3, write `8.3.0` in place of `8.0.1`.

```sh
pnpm add "@prisma/orm-mysql@~8.0.1-ea.0" "@prisma/orm-framework@~8.0.1" "@prisma/orm-family-sql@~8.0.1" "@prisma/orm-target-mysql@~8.0.1-ea.0" "@prisma/orm-toolchain@~8.0.1"
```

```
@prisma/orm-mysql
├── @prisma/orm-framework    contracts, components
├── @prisma/orm-family-sql   SQL contract and control plane
├── @prisma/orm-target-mysql target descriptor + adapter + driver
└── @prisma/orm-toolchain    ORM command family for the `prisma` CLI, emitter, config loader
```

Keep all of these lines, on the same release. Your code imports only from `@prisma/orm-mysql` and from extensions, never from the other packages. If your package manager prints a peer dependency warning for a Prisma package, or refuses to install, the versions in these lines do not fit together: put them back on one release. [ADR 329](https://github.com/prisma/orm/blob/main/docs/architecture%20docs/adrs/ADR%20329%20-%20An%20application%20lists%20the%20platform%20packages%20and%20our%20packages%20name%20each%20other%20as%20peers.md) explains why they are listed.

In a repository with several applications on different Prisma versions, npm workspaces and Bun with its hoisted linker can give one application two copies of a platform package without a warning. Keep the applications on one Prisma version, or use pnpm, Yarn, or Bun with its isolated linker.

It supports MySQL 8.4 and later. The package covers contracts and migrations (`prisma contract emit`, `prisma migration plan`, `prisma db migrate`, `prisma db verify` and `prisma db sign`) and queries: `mysql({ contract, url })` from `/runtime` runs ORM and SQL builder reads and writes, raw SQL and transactions. MySQL has no `RETURNING`, so an ORM write that returns rows reads them back by key with a `SELECT` in the same transaction. The `mariadb` package writes each value into the statement with its own escaping, so Prisma's code never puts a value into SQL. Row locks such as `FOR UPDATE`, `LATERAL` joins, `RETURNING` and skipping rows that collide with a unique constraint are refused as not supported on MySQL, and so is an update or delete whose filter, or a value it sets, reads the table it writes, which MySQL refuses. A SQL builder `update` reaches this through either; the ORM only through a filter. In the ORM, that is `updateAll`, `deleteAll`, `updateAndCount` and `deleteAndCount` on a variant stored in its own table or filtered through a relation from a model to itself, and an `updateFirst` or `deleteFirst` filtered through such a relation whose filter names a unique key. An `updateFirst` or `deleteFirst` whose filter names no unique key reads the row first and writes it by key, so it runs. Instead, read the keys of the rows, and any values the write takes from the table, with a query first, then update or delete those rows by key with those values (for a variant, one row at a time with `updateFirst` or `deleteFirst`). The filter is checked only when that query runs, so a row another transaction changes in between is still written. MariaDB runs these writes. The ORM cannot create or upsert a row of a variant stored in its own table on MySQL or MariaDB: the call throws `ORM.CAPABILITY_MISSING`. To create one, insert the base row and the variant's row with the SQL query builder in one transaction. Read an auto-increment key between the two inserts with `SELECT LAST_INSERT_ID()` through `tx.raw`; give any other key yourself, because the database does not report it.

`temporal-polyfill` is a required peer dependency. The control plane, such as the `prisma` commands, loads it as a fallback `Temporal` when the runtime has none, and a project that already installs it for its own code has one copy. npm, pnpm and bun install it automatically; with Yarn, add `temporal-polyfill` to your dependencies.

## Entrypoints

| Namespace | Surface |
| --- | --- |
| `/config` | `defineConfig` for `prisma.config.ts` |
| `/contract-types` | the types a generated `contract.d.ts` imports |
| `/contract-builder` | `defineContract` and MySQL contract authoring |
| `/migration`, `/control` | migration planning and the control client |
| `/runtime` | `mysql({ contract, url })`, the query client; `BigNumber`, the value a bare `Decimal` field reads |
| `/static` | `contractFromJson` and the statically composed runtime |
| `/init` | the init contribution `prisma orm init --target @prisma/orm-mysql` writes a project from |

A generated `contract.d.ts` imports every framework, family and target type it names from `/contract-types`, and a generated `migration.ts` imports from `/migration`: the modules this package's `defineConfig` sets as `contract.typesModule` and `migrations.module`. This package also forwards the namespaces of the packages it is built from, so application code imports from this package alone, even though the application lists those packages too:

| Namespace | Forwards |
| --- | --- |
| `/adapter/codec-types`, `/target/codec-ids`, `/target/codec-types`, `/target/migration`, `/target/runtime` | the same paths of `@prisma/orm-target-mysql` |
| `/builder/runtime`, `/builder/types`, `/family/control`, `/orm-client`, `/relational-core/ast` | the same paths of `@prisma/orm-family-sql` |
| `/components/runtime`, `/contract/types` | the same paths of `@prisma/orm-framework` |
| `/family-contract/types` | `@prisma/orm-family-sql/contract/types` |
| `/family-runtime` | `@prisma/orm-family-sql/runtime` |
| `/migration-tools/aggregate`, `/migration-tools/hash`, `/migration-tools/io`, `/migration-tools/spaces`, `/vite-plugin-contract-emit` | the same paths of `@prisma/orm-toolchain` |

These forward; they do not copy. `@prisma/orm-mysql/contract/types` and `@prisma/orm-framework/contract/types` are the same module, so a value made through either is recognised by both, and `instanceof` checks hold across the boundary.

## The CLI

This package ships no bin. The ORM commands run inside the unified `prisma` CLI, which mounts the command family published at `@prisma/orm-toolchain/cli`.

## Responsibilities

Composition only. Every behavior it exposes lives in the platform packages; this package chooses the default combination of them and gives it one name.
