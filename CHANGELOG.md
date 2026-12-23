# Changelog

The rolling, newest-first index of Prisma 8 releases. Each entry mirrors the release's committed notes file under [`docs/releases/`](docs/releases/) (the body of its GitHub Release) under a `## v<version>` header — see [`docs/releases/README.md`](docs/releases/README.md) for the convention and authoring template.

Changelog tracking starts at **v0.12.0**, the first release cut after this convention landed. For **v0.11.0 and earlier**, see the [GitHub Releases](https://github.com/prisma/prisma-next/releases) page — historical notes are not backfilled here.

<!-- New release entries go here, newest first, each mirroring docs/releases/v<version>.md under a `## v<version>` header. -->

## v8.0.1

This is release 8.0, the first stable release of Prisma 8. It is published as `8.0.1`; there is no `8.0.0`. It is the code of `8.0.0-rc.30`, so between those two only package versions change. Every project on a release candidate writes new Prisma entries in `package.json` by hand, as [below](#what-to-write-in-packagejson).

- **A new project:** run `prisma orm init` with `prisma` 8.0.1 or later, which writes the entries for you. See the [docs](https://www.prisma.io/docs/orm).
- **A Prisma 7 application:** follow the [migration guides](https://www.prisma.io/docs/guides/upgrade-prisma-orm), not the steps here.

**Coming from `8.0.0-rc.29` or earlier?** Most projects are, because `8.0.0-rc.30` came out just before this release. Upgrade in this order:

1. Before you change anything, have `8.0.0-rc.29` deployed to every database, with no pending migration left. If you are on an earlier release, follow each guide up to `8.0.0-rc.29` first, in order ([app](https://github.com/prisma/orm/tree/v8.0.1/skills/prisma-8/upgrading/app/upgrades), [extension](https://github.com/prisma/orm/tree/v8.0.1/skills/prisma-8/upgrading/extension/upgrades)). A database that skips this can refuse later migrations.
2. Follow the guide to `8.0.0-rc.30`: the [app guide](https://github.com/prisma/orm/blob/v8.0.1/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/) or the [extension guide](https://github.com/prisma/orm/blob/v8.0.1/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). Install every `@prisma/orm-*` package released with the ORM at exactly `8.0.0-rc.30`, and the `prisma` version whose `@prisma/orm-toolchain` dependency is `8.0.0-rc.30`. If you use Prisma Composer, move it to the version that `prisma` depends on, as [below](#with-prisma-composer). This is the step that changes code. Do not deploy yet.
3. Follow the guide to 8.0: the [app guide](https://github.com/prisma/orm/blob/v8.0.1/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.30-to-8.0/) or the [extension guide](https://github.com/prisma/orm/blob/v8.0.1/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.30-to-8.0/).
4. Deploy, and do for each database what "[Deploy and sign every database](https://github.com/prisma/orm/blob/v8.0.1/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/instructions.md#deploy-and-sign-every-database)" in the guide to `8.0.0-rc.30` says. The commands depend on whether your project keeps migrations.

**Coming from `8.0.0-rc.30`:** do step 3 and deploy. Nothing needs signing, if you did what its guide says at that deploy.

**If you use ParadeDB,** stay on `8.0.0-rc.29` until a ParadeDB extension is published for this release. ParadeDB maintains one, [`@paradedb/prisma-paradedb`](https://github.com/paradedb/prisma-paradedb); it is not one of the packages below.

The breaking changes since `8.0.0-rc.29` are listed in the [v8.0.0-rc.30 release notes](https://github.com/prisma/orm/releases/tag/v8.0.0-rc.30). The `prisma-8` agent skill, which ships inside the Prisma packages, applies the guides for you: ask your agent to upgrade Prisma to 8.0.

The ORM commands of this release need a `prisma` version whose `@prisma/orm-toolchain` dependency is `8.0.1`. The first is published shortly after this release. `pnpm view prisma versions --json` lists the versions, and `pnpm view prisma@<version> dependencies` shows what one depends on. Leave out the versions with `-dev.` in them, which are development builds. If none depends on `8.0.1` yet, wait before you upgrade.

## Maturity levels

Each package now has a [maturity level](https://www.prisma.io/docs/versioning-and-support#maturity-levels), and its version shows it.

- **Generally Available (GA), `8.0.1`:** PostgreSQL, what every database shares, and most extensions: `@prisma/orm-postgres`, `@prisma/orm-target-postgres`, `@prisma/orm-framework`, `@prisma/orm-toolchain`, `@prisma/orm-family-sql`, `@prisma/orm-extension-pgvector`, `@prisma/orm-extension-postgis`, `@prisma/orm-extension-arktype-json`, `@prisma/orm-extension-middleware-cache`, `@prisma/orm-postgres-contrib` and `@prisma/orm-better-auth`. An application built on what is GA upgrades to any later 8.x release with no changes, apart from the [exceptions in the policy](https://www.prisma.io/docs/versioning-and-support#what-may-still-change).
- **Early Access, `8.0.1-ea.0`:** any new version may change the package. These are:
  - MongoDB: `@prisma/orm-mongo`, `@prisma/orm-family-mongo`, `@prisma/orm-target-mongo`
  - MySQL: `@prisma/orm-mysql`, `@prisma/orm-target-mysql`
  - MariaDB: `@prisma/orm-mariadb`, `@prisma/orm-target-mariadb`
  - SQLite: `@prisma/orm-sqlite`, `@prisma/orm-target-sqlite`
  - Supabase: `@prisma/orm-extension-supabase`

A GA package can hold a function that is not finished. Its name starts with `ea_`, `preview_` or `rc_`, and any release may change it. Prisma Composer is not GA: it is at `0.x`, and any release of it may contain breaking changes.

Only the newest release of Prisma 8 receives fixes. The release candidates are no longer maintained. Prisma 7 receives fixes for 18 months after this release.

## What to write in `package.json`

The release candidates were listed at one exact version, which never moves. So write the new entries by hand, then install. In a repository with several packages, change every `package.json` that lists a Prisma package: if one keeps the old versions, both sets are installed side by side, and ORM commands can stop with `CLI.SECOND_PACKAGE_COPY`.

If your entries have a caret, such as `^8.0.0-rc.29`, do not run an update first. It moves the GA packages to `8.0.1` without the steps of the guides, and leaves the Early Access ones on a release candidate, a mix that does not work.

In the examples, `prisma` is a development dependency, and its `8.0.1` stands for the version whose `@prisma/orm-toolchain` dependency is `8.0.1`.

### With PostgreSQL

A caret on every GA package. An ordinary update then moves them all to each later release together.

```jsonc
"@prisma/orm-postgres":        "^8.0.1",
"@prisma/orm-framework":       "^8.0.1",
"@prisma/orm-family-sql":      "^8.0.1",
"@prisma/orm-target-postgres": "^8.0.1",
"@prisma/orm-toolchain":       "^8.0.1",
"prisma":                      "^8.0.1"
```

GA extensions get the same: `@prisma/orm-extension-pgvector`, `@prisma/orm-extension-postgis`, `@prisma/orm-extension-arktype-json`, `@prisma/orm-extension-middleware-cache`, `@prisma/orm-postgres-contrib` and `@prisma/orm-better-auth` are each `"^8.0.1"`.

An Early Access extension gets a tilde, and the other entries keep their carets:

```jsonc
"@prisma/orm-extension-supabase": "~8.0.1-ea.0"
```

### With MongoDB, MySQL, MariaDB or SQLite

A tilde on every entry, the GA packages too: `~8.0.1-ea.0` for an Early Access package and `~8.0.1` for a GA one. No update then moves part of the project to a release its database package cannot follow. At each later release you edit these lines by hand.

```jsonc
// SQLite
"@prisma/orm-sqlite":        "~8.0.1-ea.0",
"@prisma/orm-target-sqlite": "~8.0.1-ea.0",
"@prisma/orm-framework":     "~8.0.1",
"@prisma/orm-family-sql":    "~8.0.1",
"@prisma/orm-toolchain":     "~8.0.1",
"prisma":                    "~8.0.1"
```

| Database | Entries at `~8.0.1-ea.0` | Entries at `~8.0.1` |
| --- | --- | --- |
| MongoDB | `@prisma/orm-mongo`, `@prisma/orm-family-mongo`, `@prisma/orm-target-mongo` | `@prisma/orm-framework`, `@prisma/orm-toolchain`, `prisma` |
| MySQL | `@prisma/orm-mysql`, `@prisma/orm-target-mysql` | `@prisma/orm-framework`, `@prisma/orm-family-sql`, `@prisma/orm-toolchain`, `prisma` |
| MariaDB | `@prisma/orm-mariadb`, `@prisma/orm-target-mariadb`, `@prisma/orm-mysql`, `@prisma/orm-target-mysql` | `@prisma/orm-framework`, `@prisma/orm-family-sql`, `@prisma/orm-toolchain`, `prisma` |
| SQLite | `@prisma/orm-sqlite`, `@prisma/orm-target-sqlite` | `@prisma/orm-framework`, `@prisma/orm-family-sql`, `@prisma/orm-toolchain`, `prisma` |

A GA extension or `@prisma/orm-better-auth` in such a project is `~8.0.1` too.

pnpm writes an exact version for an Early Access package when it adds or updates it. Put the tilde back.

### With Prisma Composer

An application that lists `@prisma/composer`, or a package whose name starts with `@prisma/composer-`, writes every Prisma entry at an exact version, whatever its database, because each `prisma` carries one Composer version and one ORM release:

```jsonc
"@prisma/orm-postgres":          "8.0.1",
"@prisma/orm-framework":         "8.0.1",
"@prisma/orm-family-sql":        "8.0.1",
"@prisma/orm-target-postgres":   "8.0.1",
"@prisma/orm-toolchain":         "8.0.1",
"@prisma/composer":              "0.47.0",  // example: see below
"@prisma/composer-prisma-cloud": "0.47.0",  // example: see below
"prisma":                        "8.0.1"
```

An Early Access package is `"8.0.1-ea.0"`. For the Composer packages, write the Composer version that `prisma` 8.0.1 lists in its dependencies, which `pnpm view prisma@8.0.1 dependencies` shows. `0.47.0` is only an example.

Composer moves in both steps, to `8.0.0-rc.30` and to 8.0: each time, to the version that step's `prisma` depends on. Composer has breaking changes of its own, so before you deploy read its [release notes](https://github.com/prisma/composer/releases) for every version you cross.

### In an extension you maintain

Under `peerDependencies`, a caret on each GA package, `"^8.0.1"`, and a tilde on each Early Access one, `"~8.0.1-ea.0"`. If you use anything of a GA package whose name starts with `ea_`, `preview_` or `rc_`, write a tilde on that package too, `"~8.0.1"`, because the next release may change it. Never write `8.0.0`: no Prisma package has that version, and `~8.0.0-ea.0` accepts old release candidates. In an application on release 8.0, a version of your extension that lists an exact release candidate does not fit: npm refuses the install, and pnpm, Yarn and Bun install it with a peer dependency warning. So publish one built on 8.0. The [extension guide](https://github.com/prisma/orm/blob/v8.0.1/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.30-to-8.0/) has the rest.

## Known problems

None of these is new in this release: `8.0.0-rc.30` has them too. The last two concern packages in Early Access.

- **In a callback, a required field of a variant that shares its base's table is typed as nullable.** So is the result of an operation on it, and `updateAll((b) => ({ flagged: b.severity.ilike('%x%') }))` does not compile when `flagged` is required. An update of such a field accepts an operation's result that can be null, which PostgreSQL then refuses. A later 8.x release will correct this, and that second kind of update then stops compiling.
- **`create()` can compile without a required foreign key.** A callback on any relation of the model is enough for TypeScript, so a row that leaves out another required foreign key compiles, and the database refuses it. Give every required foreign key its value, or a callback on its own relation that creates or connects the row it points to. An `id` without a default can be left out in the same way, so always give it.
- **On a new hosted Supabase project, `prisma db sign` and `prisma db verify` exit with an error** (`MIGRATION.SIGN_SPACES_NOT_SIGNED`, `CONTRACT.SCHEMA_VERIFICATION_FAILED`), because `@prisma/orm-extension-supabase` describes an older version of Supabase's own tables. `db sign` still signs your application when its message says `signed "app"`, which is all this upgrade needs. Let a deploy script that stops on errors allow for this one. Migrations and queries work.
- **On MongoDB, `include()` loses the value of a field that is stored under the relation's name,** such as `authorId String @map("author")` beside a relation named `author`. Give the relation another name in your schema.

## v8.0.0-rc.30

This is the release candidate that release 8.0 is made from. Both ORM clients refuse a filter value that is `undefined`, and refuse a write whose filter has no condition, so a missing value can no longer widen a query. An application declares its own PostgreSQL extensions, in the schema it chooses. Names that were deprecated during the release candidates are gone. The collection of a polymorphic model's variant, such as `db.orm.public.Bug`, now covers only that variant's rows, and no error reports the change. New in this release: text search with pg_trgm, unaccent and fuzzystrmatch, trees with ltree, pgvector's other distances and its indexes, many more PostGIS functions, and index sort order on every SQL database.

The upgrade guides for this release: the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). Each opens with the order to do the steps in. Each breaking change below names the main change ids to look for in the guides, which list the rest.

Every PostgreSQL, MySQL and MariaDB contract that uses a ready-made capability list, such as `postgres18` or `+mysql8_4`, gets a new profile hash. So does an extension's own contract, such as Supabase's. So each existing database is signed once more: `prisma db update` does that by itself for the application (an extension's own signature can stay as it is, and nothing fails because of it), and a project that keeps migrations runs `prisma db sign` in the deploy, as the guides say. Storage hashes change only for the contracts the guides name, so most projects have no migration to write. A PostgreSQL contract must now list the capabilities it requires; one that lists none no longer emits.

The ORM commands of this release need the `prisma` version whose `@prisma/orm-toolchain` dependency is `8.0.0-rc.30`, which is published shortly after this release. The toolchain now requires `@prisma/cli-engine` `0.12.5` exactly.

## Breaking changes

- **Now rejected: a filter value that is `undefined`,** by the compiler where the type shows it and at run time everywhere else, with `ORM.ARGUMENT_INVALID`. It used to be left out, so `where({ id }).deleteAll()` with `id` undefined deleted every row. This holds for filter objects, comparisons such as `eq()` and `in()`, arguments to a contributed method such as pgvector's, and a callback that returns no condition, in the SQL and MongoDB clients. A prepared statement's parameter that is `undefined`, which used to be sent as `NULL`, is refused with `RUNTIME.PREPARE_MISSING_PARAM`. `with()` refuses a function that returns a number, `true` or a non-empty string. Check a required value before the query, put an optional filter in `with()` or `optionalFilters()`, and pass `null` to match rows that have no value. See `undefined-in-filter-objects`, `undefined-in-comparisons`, `callback-returns-a-condition`, `undefined-in-contributed-methods`, `undefined-prepared-parameter`, `with-result-must-be-an-object`, `mongo-undefined-filter-value-is-refused` and `mongo-prepared-parameter-undefined` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31494](https://github.com/prisma/orm/pull/31494), [#31518](https://github.com/prisma/orm/pull/31518), [#31524](https://github.com/prisma/orm/pull/31524), [#31527](https://github.com/prisma/orm/pull/31527))

  Before:

  ```ts
  db.orm.public.Article.where({ tenantId, status }).all(); // status may be undefined
  ```

  After:

  ```ts
  import { optionalFilters } from '@prisma/orm-postgres/orm-client';

  db.orm.public.Article.where({ tenantId }).with(optionalFilters({ status })).all();
  ```

- **Now rejected: a write whose filter has no condition,** with `ORM.WHERE_MISSING`: `updateFirst`, `updateAll`, `updateAndCount`, `deleteFirst`, `deleteAll` and `deleteAndCount`, and `upsert` on MongoDB. `where({})` and `variant(...)` alone are not conditions. To change every row on purpose, write `where(all())`. On MongoDB that does not satisfy `updateFirst`, `deleteFirst` or `upsert`, which need a condition that names the document. A nested `updateFirst` or `deleteFirst` without a `where` now throws the same code. See `write-with-an-empty-filter-is-refused`, `variant-is-not-a-filter`, `nested-missing-where-code` and `mongo-write-with-an-empty-filter-is-refused` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31517](https://github.com/prisma/orm/pull/31517), [#31524](https://github.com/prisma/orm/pull/31524))

  Before:

  ```ts
  await db.orm.public.Session.where({}).deleteAll();
  ```

  After:

  ```ts
  import { all } from '@prisma/orm-postgres/orm-client';

  await db.orm.public.Session.where(all()).deleteAll();
  ```

- **Now rejected: a PostgreSQL contract that does not list the capabilities it requires.** It used to get the newest version's list and the driver's by default, with a warning. A Prisma schema lists them in a `capabilities` block, or its config does, beside the contract path; `defineContract` and `prisma7Schema` take `requiredCapabilities`. The list to add is the one the contract already had, so on its own it changes no hash. Only the source is checked: a stored `contract.json` needs nothing. MySQL, MariaDB and SQLite already refused such a contract. A source that a config builds itself, with `prismaContract(...)` or `prisma7Contract(...)`, is refused too when it has no list, on every SQL database, and `prisma7Contract` without `requiredCapabilities` no longer compiles. An explicit empty list is still accepted there. See `built-source-lists-capabilities` in the app guide. The warning `CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED` and the empty export `postgresAdapterCapabilities` are gone. See `postgres-schema-lists-capabilities`, `postgres-define-contract-lists-capabilities`, `prisma7-schema-lists-capabilities`, `postgres-built-source-lists-capabilities` and `postgres-adapter-capabilities-removed` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). Extension authors: `postgres-define-contract-lists-capabilities`, `missing-capability-list-default-removed` and `create-execution-context-takes-no-driver` in the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31550](https://github.com/prisma/orm/pull/31550), [#31564](https://github.com/prisma/orm/pull/31564))

  Before:

  ```prisma
  // use prisma-8

  model User {
    id Int @id
  }
  ```

  After:

  ```prisma
  // use prisma-8

  capabilities {
    +postgres18
    +postgresDriver
  }

  model User {
    id Int @id
  }
  ```

- **A variant's own collection covers only that variant.** `db.orm.public.Bug` is now the same collection as `db.orm.public.Task.variant('bug')`, with `Task`'s fields and its own. It used to read, update and delete every row of the table that the variants share. For a variant with its own table it covered that table alone; now a create writes both tables and a delete removes both rows. Relations to a variant change in the same way. **Neither the compiler nor an error reports the changed reads and bulk writes,** so check each use before you deploy. A create on `db.orm.public.Bug` now needs the base model's required fields. The type of the collection is `VariantCollection<Contract, 'Bug', 'public'>`, no longer `Collection<Contract, 'Bug'>`. After `variant('bug')`, most errors now have `Bug` in the message and in `meta.model`. In earlier releases a delete, a create, or adding `@@map` to a variant could leave a base row without its variant row, which the variant's collection does not show; the guide has a query that finds them. On MySQL and MariaDB, a variant with its own table cannot be created through the ORM client, because that create needs the capability `db.returning`, which Prisma does not list for these databases: the call is refused with `ORM.CAPABILITY_MISSING`. Do not add the capability to the contract, although the error suggests it. To create a row, insert both rows with the SQL query builder in one transaction; in place of an `upsert()`, look for the row first. See `variant-model-collection-is-its-base-narrowed` and `own-table-variant-missing-row` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). Extension authors: `variant-model-collection-is-its-base-narrowed` and `include-of-a-variant-names-its-base` in the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31565](https://github.com/prisma/orm/pull/31565))

  Before:

  ```ts
  await db.orm.public.Bug.all(); // every row of tasks, features included
  ```

  After, where every row was meant:

  ```ts
  await db.orm.public.Task.all();
  ```

- **Now rejected: a create of a polymorphic row without its variant, or without a field the variant requires.** `create()`, `createAll()`, `createAndCount()` and `upsert()` on the base model, and a nested create, need `variant('bug')`, also when the discriminator has a default (`ORM.VARIANT_REQUIRED`). Through the variant, a missing or `null` required field is refused (`ORM.FIELD_REQUIRED`). Both could store a damaged row. On every model, `create()` no longer compiles without a required key field such as `authorId`, unless the row has a relation callback; the database refused such a row before. An error's `meta.variant` is always the discriminator value, and the model's name is in `meta.variantModel`. On MySQL and MariaDB, a variant with its own table is created with SQL, as the entry above says. See `create-needs-variant`, `variant-create-needs-required-fields`, `create-needs-foreign-key-or-callback` and `error-meta-variant-is-the-discriminator-value` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). To find rows that earlier releases stored with null in a required field, see `shared-table-variant-null-in-required-field` in the app guide. ([#31555](https://github.com/prisma/orm/pull/31555))

  Before:

  ```ts
  await db.orm.public.Task.create({ title: 'Crash', type: 'bug' } as never);
  ```

  After:

  ```ts
  await db.orm.public.Task.variant('bug').create({ title: 'Crash', severity: 'high' });
  ```

- **Now rejected: an extension package that declares its own PostgreSQL extension. The application declares it.** The pgvector, PostGIS and citext packages no longer declare or create the extension they need, so your contract declares it, in the schema you choose. Without the declaration, the first migration that creates a column of its type fails. If the project already has migrations, also add `this.createExtension({ schema: 'public', extension: 'vector' })` to the first one that uses the type, as the guide says; otherwise a new database stops with `type "vector" does not exist`. An extension in Prisma's own schema `prisma` is refused, and a Prisma 7 schema's `extensions` list is now declared where the list says, or in `namespace unbound` when it names no schema, and includes `vector`, `postgis` and `citext`, which changes the storage hash. Extension packages may no longer declare a PostgreSQL extension. ParadeDB users stay on `8.0.0-rc.29` until a ParadeDB extension is published for this release: `@prisma/orm-extension-paradedb` `8.0.0-rc.29` is refused at `contract emit`. ParadeDB maintains its own extension as [`@paradedb/prisma-paradedb`](https://github.com/paradedb/prisma-paradedb). See `declare-extension-for-pack`, `extension-in-prisma-schema` and `prisma7-listed-extension-unbound` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). Extension authors: `pack-declares-no-extension` in the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31495](https://github.com/prisma/orm/pull/31495), [#31502](https://github.com/prisma/orm/pull/31502))

  Before:

  ```prisma
  model Document {
    id        Int                @id
    embedding pgvector.Vector(3)
  }
  ```

  After, for an extension in the schema `public`:

  ```prisma
  extension vector {}

  model Document {
    id        Int                @id
    embedding pgvector.Vector(3)
  }
  ```

- **Now rejected: type names that were renamed during the release candidates.** On PostgreSQL `SmallInt`, `BigIntNumber`, `Numeric`, `UnboundedInt`, `Real`, `VarChar` and `VarBit`, on SQLite `BigIntNumber`, on MongoDB `Int64`, and `sql.String(n)` everywhere no longer resolve, nor do their `type.*` helpers. The guides' script rewrites them; the emitted contract does not change. See `removed-renamed-type-names` and `removed-renamed-type-helpers` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31474](https://github.com/prisma/orm/pull/31474))

  Before:

  ```prisma
  visits SmallInt
  code   VarChar(12)
  ```

  After:

  ```prisma
  visits Int2
  code   Varchar(12)
  ```

- **Now rejected: a `conflictOn` that is not a list of one unique key's field names.** `upsert()` took an object and ignored its values. `createAll()`, `createAndCount()` and nested `create()` already took a list, and now accept only the fields of exactly one unique key. On MySQL and MariaDB, an upsert that could collide on another declared unique index is refused. See `upsert-conflict-on-is-a-list`, `conflict-on-names-one-conflict-target` and `upsert-refuses-another-unique-index` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31498](https://github.com/prisma/orm/pull/31498), [#31500](https://github.com/prisma/orm/pull/31500))

  Before:

  ```ts
  conflictOn: { email: 'ada@example.com' }
  ```

  After:

  ```ts
  conflictOn: ['email']
  ```

- **Now rejected: a create through a filtered collection whose row is outside its `where()`.** `create()`, `createAll()` and `createAndCount()` ignored the filter; a row outside it is now refused with `ORM.ARGUMENT_INVALID` and nothing is written. `upsert()` honors `where()` too. A limit, offset, cursor or `distinct` before these writes is refused. See `creates-honor-where` and `creates-refuse-paging` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31501](https://github.com/prisma/orm/pull/31501))
- **Now rejected: inputs the SQL ORM client and query builder used to ignore.** An unknown column in a callback throws `ORM.COLUMN_UNKNOWN`; `cursor()` without `orderBy()` throws; `.returns()` with an unregistered codec throws; shorthand `where()` on a field that has no equality, such as `Json`, does not compile; an explicit PostgreSQL pool or client must be a `pg.Pool` or `pg.Client`. See `builder-field-reads-refuse-unknown-columns`, `cursor-needs-order-by`, `raw-returns-refuses-unregistered-codec`, `shorthand-where-needs-equality` and `explicit-pool-binding-is-checked` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31470](https://github.com/prisma/orm/pull/31470))
- **Now rejected: `outerFullJoin()` and `outerRightJoin()` without the capability** `db.fullJoin` or `db.rightJoin`. The call is a type error. The ready-made lists contain them where the database has them, and `sqlite3_39` is a new list for SQLite 3.39 and later, which both joins need. The PostgreSQL, MySQL and MariaDB lists change, and with them the profile hash of every contract that uses one. See `capability-lists-gain-outer-joins` and `outer-joins-need-capabilities` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31496](https://github.com/prisma/orm/pull/31496))
- **Now rejected: a `nulls` placement in an index without `db.indexNullsOrder`,** which only the PostgreSQL lists contain. MySQL, MariaDB and SQLite cannot store one, and refuse it at `contract emit`. So does PostgreSQL for `sort(...)` on an index type with no order, such as `gin`. See `postgres-lists-gain-index-nulls-order`, `index-nulls-needs-capability` and `index-type-without-column-order` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31506](https://github.com/prisma/orm/pull/31506))
- **Now rejected: `transaction()` on MySQL, MariaDB and SQLite without `conn.interactiveTransactions`,** as it already did on PostgreSQL. Without it the call is a type error, and is refused at run time with `ORM.CAPABILITY_MISSING`. `prisma orm init` writes the driver's list that contains it; add it if your contract has only the database's. See `transaction-needs-driver-capabilities` and `transaction-needs-a-contract-type-that-requires-it` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31483](https://github.com/prisma/orm/pull/31483))

  Before:

  ```prisma
  capabilities {
    +sqlite3_38
  }
  ```

  After:

  ```prisma
  capabilities {
    +sqlite3_38
    +sqliteDriver
  }
  ```

- **Only `db.close()` closes a client.** `db.runtime()` and `db.connect()` return a `ClientRuntime`, which has no `close()`, `prepare()` or `telemetry()`. Use `db.close()` and `db.prepare()`. See `client-runtime-is-queryable` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31499](https://github.com/prisma/orm/pull/31499))
- **The `lints()` and `budgets()` middleware are removed,** with their `LINT.*` and `BUDGET.*` error codes and the `selectAllIntent` of a select. Nothing replaces them; delete them from `middleware`. See `lints-and-budgets-middleware-removed`, `lint-and-budget-error-codes-removed` and `select-all-intent-removed` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31473](https://github.com/prisma/orm/pull/31473))
- **Now rejected: `.defaultSql()` in a TypeScript contract.** Use `.default(now())`, `.default(autoincrement())` or `` .default(sql`...`) ``. See `remove-default-sql` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31544](https://github.com/prisma/orm/pull/31544))

  Before:

  ```ts
  field.column(textColumn).defaultSql('gen_random_uuid()')
  ```

  After:

  ```ts
  import { sql } from '@prisma/orm-postgres/contract-builder';

  field.column(textColumn).default(sql`gen_random_uuid()`)
  ```

- **On PostgreSQL, the database enforces a variant's required fields.** When a variant shares its base model's table, its required field gets a check constraint, so its contract's storage hash changes and the next migration adds the check. The migration stops before changing anything if a row of the variant has no value. **Now rejected:** a check of your own whose name has the form Prisma gives these. See `required-variant-field-check` and `required-check-name-reserved` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). Extension authors: `check-expression-input-required-in-variants` in the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31520](https://github.com/prisma/orm/pull/31520))
- **After `variant()`, the result has only what you selected, and an update applies both tables' defaults.** `select` and `include` before `variant()` stay in the result's type, so reading a field you did not select no longer compiles; it was `undefined`. An update of a variant with its own table applies the update defaults of both tables, such as a `temporal.UpdatedAt` in each. See `variant-keeps-select-and-include` and `variant-update-applies-both-tables-defaults` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31552](https://github.com/prisma/orm/pull/31552))
- **Now rejected: a `db.fragment` that declares a variant's required field `.optional()`, on that variant.** The column is nullable, but the field is required on the variant, so declare it without `.optional()`. See `fragment-declares-required-variant-field-required` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31565](https://github.com/prisma/orm/pull/31565))
- **Now rejected: a collection class for a variant model.** Register the class for the base model, and reach the variant with `db.orm.public.Bug` or `variant('bug')`. See `variant-collection-class-refused` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31516](https://github.com/prisma/orm/pull/31516))
- **Duplicate names are removed from the citext package.** Use `citext()` in place of `citextColumn()`, and the default export of its `control` entrypoint in place of the named one. See `citext-column-removed` and `citext-extension-descriptor-removed` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31554](https://github.com/prisma/orm/pull/31554))
- **Now rejected: stored files without a `formatVersion`.** A `migration.json`, ref, contract or snapshot that `8.0.0-rc.25` or an earlier release wrote, and that no upgrade script has rewritten, stops commands with `MIGRATION.FORMAT_VERSION_MISSING` or `CONTRACT.FORMAT_VERSION_MISSING`. A project that followed the guide to `8.0.0-rc.26` has nothing to do. See `format-version-0-refused` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31545](https://github.com/prisma/orm/pull/31545))
- **Now rejected: `--from` on `db migrate --dry-run` and `migration status`.** Both always read the database. With `--from` they previewed a database that did not exist, and could refuse a correct deploy. Point `--db` at the database you want to preview; read access to Prisma's own tables is enough. A config without a driver now gives these commands and `migration log` `CONFIG.DRIVER_REQUIRED`. See `dry-run-and-status-take-no-from`, `status-origin-given-unknown-removed` and `missing-driver-is-driver-required` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31522](https://github.com/prisma/orm/pull/31522))

  Before:

  ```sh
  prisma db migrate --dry-run --from staging --to production
  ```

  After:

  ```sh
  prisma db migrate --dry-run --to production --db "$PRODUCTION_READ_URL"
  ```

- **`prisma migration ref set <a> <b>` adds the data changes `<b>` requires to `<a>`,** when `<b>` is a ref. A promotion used to drop them. See `ref-set-promotion-keeps-both-refs-invariants` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31519](https://github.com/prisma/orm/pull/31519))
- **`--json` codes and fields that scripts read changed once more.** Each `prisma orm init` warning and each migration planner warning has a code of its own in place of `CLI.INIT_WARNING`, `CLI.INIT_NOTE` and `MIGRATION.PLANNER_WARNING`, and the `kind` of each conflict in `meta.conflicts` is now a code. A failed ledger read is `CONTRACT.LEDGER_READ_FAILED`. `MIGRATION.NO_INVARIANT_PATH` has a new `meta`, and `migration status` reports `pending` when a database at the ref's contract still lacks data changes. The programmatic `db migrate` result has `signature.storageHash` in place of `signatureHash`. See `init-warnings-have-own-codes`, `planner-warnings-have-own-codes`, `ledger-read-failed-code`, `no-invariant-path-payload`, `status-data-changes-pending` and `control-api-migrate-signature` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31488](https://github.com/prisma/orm/pull/31488), [#31464](https://github.com/prisma/orm/pull/31464), [#31525](https://github.com/prisma/orm/pull/31525))
- **`@prisma/orm-extension-supabase` (Early Access): `.supabase` runs as the role the client logs in as.** With the project's own `postgres` connection string it can now read the `auth` tables with no grants. Writes to `auth.*` through `.supabase` now succeed too: treat it as read-only, and manage users with Supabase's Auth admin API. An application that logs in as another role and granted `service_role` access to them loses those reads. See `supabase-admin-root-login-role` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31486](https://github.com/prisma/orm/pull/31486))
- **The toolchain requires `@prisma/cli-engine` `0.12.5`.** A project or extension that pins the engine itself, directly or through `overrides` or `resolutions`, moves the pin to exactly `0.12.5`. With Yarn, a `package.json` that lists `@prisma/management-api-sdk` at an exact version, as Yarn apps made by create-prisma do, needs the range the new `prisma` lists; the app guide's `yarn-management-api-sdk-range` says why. See `engine-pin-moves-to-0-12-5` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31493](https://github.com/prisma/orm/pull/31493), [#31488](https://github.com/prisma/orm/pull/31488))
- **PostGIS's operations have the names of PostGIS's own functions,** in `fns` and on geometry fields: `contains`, `distance`, `distanceSphere`, `dwithin`, `intersects`, `intersectsBbox` and `within` are now `stContains`, `stDistance`, `stDistanceSphere`, `stDwithin`, `stIntersects`, `stIntersectsBbox` and `stWithin`. The operations that are new in this release have such names from the start. The arguments and the results do not change. See `postgis-operations-named-after-st-functions` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31571](https://github.com/prisma/orm/pull/31571))

  Before:

  ```ts
  db.orm.public.Shop.where((s) => s.location.dwithin(here, 0.01)).all();
  ```

  After:

  ```ts
  db.orm.public.Shop.where((s) => s.location.stDwithin(here, 0.01)).all();
  ```

- **On PostgreSQL, the result of an operation is typed as nullable when it can be null.** `ilike`, full-text search, and the operations of pgvector and PostGIS return null when a value given to them is null, but their types said otherwise, so `row.distance.toFixed(2)` compiled and failed. The operations that are new in this release are typed this way from the start. Handle the null where you read the row. PostGIS's `stDistance`, `stDistanceSphere` and `stDistanceMeters` are nullable for every column, because a distance to an empty geometry is null. `fns.in()` and `fns.notIn()` over a list that can hold null are nullable too. No query and no result changes. See `operation-results-can-be-null` and `in-over-a-list-with-nulls-can-be-null` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). Extension authors: `operation-signatures-state-nullability` in the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31557](https://github.com/prisma/orm/pull/31557))

  Before:

  ```ts
  row.distance.toFixed(2);
  ```

  After:

  ```ts
  row.distance?.toFixed(2) ?? 'no embedding';
  ```

- **What you build from a field in an ORM callback is a field too.** The result of an operation such as `p.title.ilike('%a%')` or `p.title.fullTextHeadline(q)`, a comparison such as `p.views.gt(10)`, and a condition from `fns` now have the comparison methods and operations of their type, so `p.views.gt(10).isNull()` compiles, and an operation's result can be the update value of a field that accepts its type and nullability. No query and no result changes. Code stops compiling where it relied on the old types: a node method, an `AnyExpression` annotation or a node-class cast on such a result; the same on a result of `and`, `or` or `not` over operation results; a variable whose type was inferred from one condition and later holds another; and exact types of conditions in type tests. See `predicate-result-has-no-node-methods` and the entries after it in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). The exported type `ComparisonMethods` takes the contract as its fifth type parameter, in place of the condition's codec id; see `comparison-methods-takes-the-contract` in the extension guide. ([#31404](https://github.com/prisma/orm/pull/31404), by [@SevInf](https://github.com/SevInf))

  Before:

  ```ts
  posts.where((p) => p.title.ilike('%alice%').not());
  ```

  After:

  ```ts
  import { not } from '@prisma/orm-postgres/orm-client';

  posts.where((p) => not(p.title.ilike('%alice%')));
  ```

- **`IncludeExpr` has a required property, `alias`.** Set it in code that builds one by hand. See `include-expr-alias` in the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31563](https://github.com/prisma/orm/pull/31563))
- **For extension and target authors: interface changes.** Control adapters delete signatures; a missing-tables failure is built by `prismaTablesMissingFailure`; the `kind` of a planner conflict is a code; `beforeEncode` always receives `params`; the `createIndex` call's columns, contributed methods and collection state change shape; a SQL target loads contracts with the storage checks. See `control-adapters-delete-signatures`, `missing-tables-runner-failure`, `planner-conflict-kind-is-a-code`, `before-encode-params-required`, `index-call-columns`, `contributed-method-keeps-its-condition` and `sql-target-loads-contract-with-storage-checks` in the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31495](https://github.com/prisma/orm/pull/31495), [#31464](https://github.com/prisma/orm/pull/31464), [#31488](https://github.com/prisma/orm/pull/31488), [#31470](https://github.com/prisma/orm/pull/31470), [#31476](https://github.com/prisma/orm/pull/31476), [#31518](https://github.com/prisma/orm/pull/31518), [#31521](https://github.com/prisma/orm/pull/31521))

## Features
- **Similarity search with pg_trgm:** nine operations on text fields and GIN and GiST trigram indexes, in `@prisma/orm-postgres-contrib/pg_trgm`. ([#31543](https://github.com/prisma/orm/pull/31543))
- **Accent-insensitive and fuzzy search:** `unaccent()`, edit distance and phonetic codes, in `@prisma/orm-postgres-contrib/unaccent` and `/fuzzystrmatch`. ([#31551](https://github.com/prisma/orm/pull/31551))
- **pgvector HNSW and IVFFlat indexes,** with their options and an operator class, declared in the contract and created by migrations. ([#31542](https://github.com/prisma/orm/pull/31542))
- **Trees with ltree:** an `ltree.Ltree` column, queries for everything above or below a node, path patterns and a GiST index, in `@prisma/orm-postgres-contrib/ltree`. ([#31554](https://github.com/prisma/orm/pull/31554))
- **pgvector's other distances:** Euclidean, inner product and taxicab beside cosine, on a field, in `fns` and in `<field>_nearest(vector, { distance: 'l2' })`; vector functions, the `avg` and `sum` aggregates, and half-precision indexes. ([#31549](https://github.com/prisma/orm/pull/31549))
- **PostGIS in metres, nearest first:** `stDistanceMeters` and `stDwithinMeters`, `<field>_nearest(point)`, which a GiST index serves, seven more predicates, measures, constructors and three aggregates. ([#31546](https://github.com/prisma/orm/pull/31546))
- **A variant's own fields work after `variant()`:** in updates, object filters, `groupBy`, `distinct`, `cursor` and aggregates, also for a variant with its own table, whose update writes both tables in one transaction. ([#31552](https://github.com/prisma/orm/pull/31552))
- **A create on a variant takes callbacks for the variant's own relations,** as in `Feature.create({ title, priority, assignee: (a) => a.connect({ id: 1 }) })`. ([#31565](https://github.com/prisma/orm/pull/31565))
- **`upsert()` works on a variant stored in its own table,** on PostgreSQL and SQLite. ([#31553](https://github.com/prisma/orm/pull/31553))
- **`optionalFilters()`** filters on each value that is set and skips each that is `undefined`, for the optional equality filters of a list endpoint. ([#31523](https://github.com/prisma/orm/pull/31523))
- **Index sort order everywhere.** MySQL, MariaDB and SQLite create, read back and verify `DESC` index columns; a TypeScript contract orders a column with `sort(cols.createdAt, { direction: 'desc' })`; and a Prisma 7 schema's `sort:` is read. ([#31476](https://github.com/prisma/orm/pull/31476), [#31506](https://github.com/prisma/orm/pull/31506), [#31475](https://github.com/prisma/orm/pull/31475))
- **`prisma migration ref invariant add` and `delete`** record the data changes a ref requires, in place of editing its file by hand. ([#31519](https://github.com/prisma/orm/pull/31519))
- **Commands remove the signatures of extensions a project no longer has,** so removing an extension that brought its own contract no longer leaves a row that `db verify` reports. ([#31495](https://github.com/prisma/orm/pull/31495))
- **`prisma migration status` shows the database's policies:** how it may be changed, and whether a change may lose data. ([#31464](https://github.com/prisma/orm/pull/31464))
- **Smaller runtime bundles:** code that only migrations need is no longer in PostgreSQL and SQLite application bundles, about 12% less for PostgreSQL. ([#31529](https://github.com/prisma/orm/pull/31529))
- **Full-text ranking and headlines take a nullable column,** and `ilike` takes a pattern that can be null. ([#31557](https://github.com/prisma/orm/pull/31557))

## Bug fixes
- **Now rejected:** polymorphic schemas Prisma cannot store, such as a variant that restates a base field differently, or two variants that give one shared column different types. They failed later, or lost data without an error. Each has its own diagnostic at the line that causes it. See `polymorphic-shapes-refused-at-emit` and `sql-model-refuses-polymorphism-keys` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31521](https://github.com/prisma/orm/pull/31521))
- **Now rejected:** a query that follows a relation into another contract space, which could read the wrong table. Use the foreign key field by value. See `cross-space-relation-not-followed` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31497](https://github.com/prisma/orm/pull/31497))
- **Now rejected:** an `upsert()` through a variant on a key a row of another variant holds, which changed that row. It fails with `ORM.VARIANT_KEY_CONFLICT`. See `variant-upsert-refuses-other-variant-row` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31118](https://github.com/prisma/orm/pull/31118))
- **Now rejected:** a migration that moves a variant to or from a table of its own while it has rows. The plan dropped their values without saying so; the check now stops it and says how to write the move. See `variant-storage-move-check` and `variant-shared-column-field-cleared` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31541](https://github.com/prisma/orm/pull/31541))
- **Now rejected:** a relation callback, in a create or an update, that would store a row as another variant, when a polymorphic model's discriminator is also a foreign key. It throws `ORM.FIELD_IMMUTABLE` and stores nothing. The callback used to overwrite the discriminator with no error, so earlier releases may have stored rows as the wrong variant: `relation-write-keeps-the-variant` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/) says what to do about them. ([#31573](https://github.com/prisma/orm/pull/31573))
- **Creating a variant with its own table could store a wrong value.** When a field of the variant and a field of its base have the same column name, both columns got one of the two values. Each now gets its own. Rows written before are not repaired: the guide has a query that lists the ones to check. See `own-table-create-shared-column-name` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31553](https://github.com/prisma/orm/pull/31553))
- **Now rejected:** a `maxDistance` that is negative or not a number in pgvector's `_nearest`. Leave it out, or pass `Infinity`, for no limit. ([#31549](https://github.com/prisma/orm/pull/31549))
- **Distances accept an expression as an operand.** pgvector's `cosineDistance` and PostGIS's `stDistance` and `stIntersectsBbox` failed on one written in raw SQL, such as `a || b`. ([#31546](https://github.com/prisma/orm/pull/31546), [#31549](https://github.com/prisma/orm/pull/31549))
- **`create()` and `createAll()` on a variant with its own table honor `select` and `include`,** and the row of a `create()` takes relation callbacks. ([#31117](https://github.com/prisma/orm/pull/31117))
- **`prisma db update` leaves the tables and enum types an extension owns alone,** such as PostGIS's `spatial_ref_sys`, which it planned to drop and could not. ([#31548](https://github.com/prisma/orm/pull/31548))
- **`prisma orm init` installs the ORM and `prisma` release that is running it,** not whatever `latest` names, keeps its warnings when it stops with an error, and warns about a pnpm catalog only when pnpm will use it. ([#31482](https://github.com/prisma/orm/pull/31482), [#31488](https://github.com/prisma/orm/pull/31488))
- **`include()` returns the right values when a column has the relation's name.** With `authorId Int @map("author")` beside a relation `author`, `authorId` held the related rows, with no error. The same happened to any column with the name of an included relation, such as a JSON column. A nested `include()` failed on PostgreSQL with `column reference "author" is ambiguous`, and returned `null` for the relation on SQLite. **If your code read such a row and saved the value again, the related rows, or an empty list, may be stored in that column.** This is possible in a JSON column, and on PostgreSQL also in a text or list column. To find such rows, see `include-saved-over-column` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). MongoDB still has this fault. ([#31563](https://github.com/prisma/orm/pull/31563))
- **`select` on a variant returns only the selected fields.** When the variant's own table and the base table each had a column of the same name, selecting one of the two fields returned both. ([#31565](https://github.com/prisma/orm/pull/31565))
- **`prisma orm init` completes under pnpm 11, pnpm 12 and Bun.** Under pnpm it failed with `ERR_PNPM_IGNORED_BUILDS`; it now writes `allowBuilds: { esbuild: false }` to `pnpm-workspace.yaml` before it installs, and says so, unless the project already decides. Under Bun it failed when it emitted the contract. `@prisma/orm-toolchain` no longer installs esbuild. ([#31558](https://github.com/prisma/orm/pull/31558))
- **`prisma orm init` installs a database driver version that Prisma accepts.** Since `mongodb` 8.0.0 was published, it failed for MongoDB in a new npm project with `ERESOLVE`. It now asks for the driver at the range the database package accepts. ([#31562](https://github.com/prisma/orm/pull/31562))
- **Prisma 8 installs in pnpm projects that set `trustPolicy: no-downgrade`.** pnpm refused `@vercel/detect-agent`, which our telemetry uses, because its versions from 1.2.4 on were published without a provenance attestation. We now depend on exactly 1.2.3, which has one. pnpm's default settings were not affected. ([#31572](https://github.com/prisma/orm/pull/31572))
- **Upgrading a pgvector project works:** the script of the `8.0.0-rc.29` guide no longer fails on the package's own migrations, and `db migrate` and `migration status` name the signing step when an upgrade changed only some hashes. ([#31480](https://github.com/prisma/orm/pull/31480), [#31481](https://github.com/prisma/orm/pull/31481))
- **On SQLite, a unique index is created `UNIQUE`,** and introspection reads an index on an expression instead of throwing. A migration that creates an index with `unique: true` could never be applied; add `unique: true` to its `createIndex` call and run the file again. See `sqlite-unique-index-in-migrations` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31476](https://github.com/prisma/orm/pull/31476), [#31477](https://github.com/prisma/orm/pull/31477))
- **On SQLite, a `sql.Char(n)` value is read with the spaces it was stored with.** See `sqlite-char-read-as-stored` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31105](https://github.com/prisma/orm/pull/31105))
- **On PostgreSQL, a planned data migration type-checks as written:** it passes `this.endContract`, where the raw JSON it passed also failed when the migration ran. ([#31271](https://github.com/prisma/orm/pull/31271))
- **`prisma contract infer` writes the `capabilities` block,** and `fns.add` on an `Int` field type-checks in an update. See `contract-infer-lists-capabilities` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.30/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.29-to-8.0.0-rc.30/). ([#31490](https://github.com/prisma/orm/pull/31490))
- **Advice that could not work is corrected** for a failed precheck, a missing data change, and planner refusals. ([#31490](https://github.com/prisma/orm/pull/31490), [#31503](https://github.com/prisma/orm/pull/31503), [#31525](https://github.com/prisma/orm/pull/31525))
- **The advice for a table or schema that has one of the names Prisma uses is correct on SQLite and PostgreSQL.** When a model of your project mapped to such a table, for example `prisma_config` on SQLite or a schema named `prisma` on PostgreSQL, the error told you to rename it by hand. That left the database's recorded contract naming a table that no longer exists. The error now says to rename it through a migration, with the Prisma release the project used before. ([#31566](https://github.com/prisma/orm/pull/31566))

## Changes to undocumented detail

- **Ref files hold their data changes sorted and without duplicates,** and an error's link opens the entry of its code. ([#31519](https://github.com/prisma/orm/pull/31519), [#31490](https://github.com/prisma/orm/pull/31490))
- **A `postgresServerless` client logs `CONTRACT.CAPABILITIES_NOT_PROVIDED` once,** not on each `connect()`. ([#31483](https://github.com/prisma/orm/pull/31483))
- **PostGIS's `stDistance` is sent as `<->`,** not `ST_Distance`, so that an index can serve an order by distance. The values are the same. ([#31546](https://github.com/prisma/orm/pull/31546))
- **When a PostgreSQL role may not create a schema,** the error says which privilege it needs and how to grant it. ([#31547](https://github.com/prisma/orm/pull/31547))
- **A new SQLite database runs one migration of Prisma's own tables,** not two. Existing databases need nothing. ([#31566](https://github.com/prisma/orm/pull/31566))

## Known problems

- **On a new hosted Supabase project, `prisma db sign` and `prisma db verify` exit with an error** (`MIGRATION.SIGN_SPACES_NOT_SIGNED`, `CONTRACT.SCHEMA_VERIFICATION_FAILED`), because `@prisma/orm-extension-supabase` (Early Access) describes an older version of Supabase's own tables. `db sign` still signs your application when its message says `signed "app"`, which is all this upgrade needs. Let a deploy script that stops on errors allow for this one. Migrations and queries work. 8.0.0-rc.29 has the same problem.
- **On MongoDB, `include()` loses the value of a field that is stored under the relation's name.** This release fixes the same fault for SQL databases. ([#31563](https://github.com/prisma/orm/pull/31563))
- **In a callback, a required field of a variant that shares its base's table is typed as nullable,** as in 8.0.0-rc.29. The result of an operation on it is now nullable too, so `updateAll((b, { fns }) => ({ flagged: fns.ilike(b.severity, '%x%') }))` no longer compiles when `flagged` is required: for what to write instead, see `operation-results-can-be-null` in the app guide. And an update of such a field accepts an operation's result that can be null, which PostgreSQL then refuses. A later 8.x release will correct this, and that second kind of update then stops compiling.

## New contributors

- [@semanym](https://github.com/semanym) made their first contribution in [#31271](https://github.com/prisma/orm/pull/31271)

## v8.0.0-rc.29

This release makes the last changes to names, files and output before 8.0 fixes them. The late-binding namespace is `unbound` in every file Prisma writes. A contract written in PSL lists the capabilities it requires in a `capabilities` block, and MySQL, MariaDB and SQLite contracts must list them. The ORM's single-row writes are `updateFirst()` and `deleteFirst()`, and `updateFirst`, `updateAll` and `updateAndCount` can set a column from an expression. A `Decimal` field reads a `BigNumber`. On MySQL, MariaDB and MongoDB, Prisma's own tables move to the names every other database uses. Every ORM command's `--json` prints one envelope with one name per concept, and the platform packages stop publishing the names nothing outside them uses.

The upgrade guides for this release: the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/). Each opens with the order to do the steps in. It matters this time: some steps run with the release you are on now, and every project with `__unbound__` in its files signs each database once, in the deploy that ships the upgrade. Each breaking change below names the change ids to look for in the guides.

The ORM commands of this release need the `prisma` version whose `@prisma/orm-toolchain` dependency is `8.0.0-rc.29`, which is published shortly after this release. The toolchain now requires `@prisma/cli-engine` `0.12.2` exactly.

## Breaking changes

- **The late-binding namespace is `unbound` everywhere.** `contract.json`, `contract.d.ts` and migrations called it `__unbound__`; they now use `unbound`, as PSL already did, which changes the storage hash of every contract that has it. That is every SQLite, MySQL, MariaDB and MongoDB project, and a PostgreSQL project with `namespace unbound` or an extension such as pgvector, PostGIS or citext. Before upgrading, deploy every pending migration with the release you are on. Then run the guide's `unbound-namespace-id` script, which rewrites every stored file and hash, and `prisma contract emit`, and in the deploy run `prisma db sign --no-advance-ref` before `prisma db migrate`, adding `--force` to `db sign` where a database's change policy permits only migrations, as production databases usually do. Without it, `db sign` is refused there after it has already moved Prisma's own tables on MySQL, MariaDB and MongoDB. In PSL, `namespace __unbound__` is now an ordinary namespace. See `unbound-namespace-id` and `psl-namespace-unbound-spelling` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/), and `extension-unbound-namespace-id`, `unbound-namespace-id-constant` and `unbound-psl-namespace-name-removed` in the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/). ([#31427](https://github.com/prisma/orm/pull/31427))

  Before:

  ```ts
  type Input = FieldInputTypes['__unbound__']['Product'];
  ```

  After:

  ```ts
  type Input = FieldInputTypes['unbound']['Product'];
  ```

- **MySQL, MariaDB and SQLite contracts list the capabilities they require.** Nothing is added for them any more, and the list is required. A PSL contract writes it in a `capabilities` block; it can stay in the config's contract entry until Prisma 9.0, but not in both places. Every `db` command now refuses MySQL older than 8.4, MariaDB older than 10.11 and SQLite older than 3.38, so check each database's version before upgrading. `mysqlAdapterCapabilities`, `mariadbAdapterCapabilities` and `sqliteAdapterCapabilities` are removed, and contracts no longer list `db.limit`, `db.orderBy`, `db.foreignKeys` or `db.enums`. For extension authors, components no longer declare what they provide, and `createBinder`, `Binder` and `createMysqlDefineConfig` take capability mixins. See `other-sql-oldest-supported-version-enforced`, `other-sql-contract-lists-required-capabilities` and the entries after it in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/), and the same ids, `components-declare-no-provided-capabilities` and the three `extension-…-capability-…` entries in the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/). ([#31360](https://github.com/prisma/orm/pull/31360), [#31447](https://github.com/prisma/orm/pull/31447))

  Before:

  ```prisma
  // use prisma-8

  model User {
    id Int @id
  }
  ```

  After:

  ```prisma
  // use prisma-8

  capabilities {
    +mysql8_4
    +mysqlDriver
  }

  model User {
    id Int @id
  }
  ```

- **`update()` and `delete()` on an ORM collection are `updateFirst()` and `deleteFirst()`.** They change or remove the first row the filter matches, with the same arguments and results; the old names are removed. Rename them first, then apply the other ORM entries. See `orm-update-first-delete-first` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/). ([#31350](https://github.com/prisma/orm/pull/31350))

  Before:

  ```ts
  await db.orm.public.User.where({ id }).update({ name: 'Ada' });
  ```

  After:

  ```ts
  await db.orm.public.User.where({ id }).updateFirst({ name: 'Ada' });
  ```

- **The ORM's update methods take a callback, and expressions in the object form.** `updateFirst`, and a relation's nested `updateFirst` and `updateAll`, take a callback that returns the values to set, so a column can be set from another column, from `fns` or from raw SQL. A function passed where the object form was meant now writes what it returns, where before it changed nothing; the guides say how to find each such call and ask before keeping it. Field comparisons such as `p.views.gt(100)` return typed conditions rather than syntax-tree nodes, `Condition` and `WhereCallbackResult` take the contract, and a `where` callback must return a condition or a boolean field. See `orm-update-first-delete-first` and the entries after it, through `fns-and-or-typed-by-comparisons`, in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/). ([#31340](https://github.com/prisma/orm/pull/31340), [#31339](https://github.com/prisma/orm/pull/31339), [#31353](https://github.com/prisma/orm/pull/31353))

  Before:

  ```ts
  db.orm.public.Post.where((p) => p.title);
  ```

  After:

  ```ts
  db.orm.public.Post.where((p) => p.title.neq(''));
  ```

- **A `Decimal` field reads and writes a `BigNumber`.** On PostgreSQL, MySQL, MariaDB and MongoDB, a `Decimal` field without `as` now reads and writes a `BigNumber` from `bignumber.js`, imported from the database package, where it read and wrote decimal text. Columns and stored values do not change. Write `Decimal(as: string)` (or `type.Decimal({ as: 'string' })`) to keep text. Taking `BigNumber` changes the field's codec, so plan a migration, which has no operations. SQLite is not affected. See `psl-decimal-reads-a-bignumber`, `ts-decimal-reads-a-bignumber` and `contract-types-list-the-bignumber-aggregates` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/). ([#31366](https://github.com/prisma/orm/pull/31366))

  Before:

  ```prisma
  model Order {
    id    Int     @id
    total Decimal
  }
  ```

  After, to keep reading text:

  ```prisma
  model Order {
    id    Int                @id
    total Decimal(as: string)
  }
  ```

- **On MySQL, MariaDB and MongoDB, Prisma's own records move.** The first command of this release that changes a database copies `_prisma_marker` and `_prisma_ledger` (MySQL and MariaDB) or `_prisma_migrations` (MongoDB) into `prisma_signatures`, `prisma_config` and `prisma_ledger`, then drops the old tables or collection. Move every service that changes a database to this release at once, back up each database, and never roll a deploy back to an earlier release candidate afterwards. The guide lists what the first command stops on, such as a view over the old tables or a table of your own with one of the new names; remove it first. A contract signature no longer carries `contractJson`, `canonicalVersion`, `appTag` or `meta`; read policies from the database config instead. Names that said "Prisma space" say "Prisma contract space", and `CONTRACT.PRISMA_SPACE_BEHIND` is `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND`, without `meta.situation`. See `mysql-prisma-tables-renamed`, `mongo-prisma-collections-renamed`, `contract-signature-fields-removed`, `prisma-contract-space-names`, `prisma-contract-space-behind` and `prisma-contract-space-behind-deploy-sign` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/), and the matching entries of the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/). ([#31321](https://github.com/prisma/orm/pull/31321), [#31429](https://github.com/prisma/orm/pull/31429), [#31434](https://github.com/prisma/orm/pull/31434))
- **`--json` prints one envelope, with one name per concept.** Every Prisma ORM command run with `--json` prints exactly one JSON object on stdout, `{ formatVersion, ok, commandId, exitCode, result, diagnostics, nextActions }`, or `error` when it fails: no event lines and no `{ "kind": "result", "envelope": … }` wrapper. Each command's `result` uses one name per concept, leaves out `ok`, `summary`, `timings` and `null` values, and reports warnings in `diagnostics`. Each result's JSON Schema is published as `@prisma/orm-toolchain/cli/<command>-output.schema.json`. `db migrate --show` is `db migrate --dry-run`. A `db sign` that leaves a contract space unsigned, and an `orm init` that cannot install or emit, now fail with exit code 2. Error `meta` names a contract space, ref and signature the same way, and an error's `docsUrl` that pointed to the old docs domain now points to `https://www.prisma.io/docs/orm/reference/error-reference/<CODE>`. See `json-output-is-one-envelope`, `orm-json-results-renamed`, `db-migrate-show-is-dry-run`, `db-sign-unsigned-space-fails-the-run`, `orm-init-failures-fail-the-run`, `error-meta-one-name-per-concept` and `error-links-move-to-prisma-io` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/). ([#31440](https://github.com/prisma/orm/pull/31440), [#31446](https://github.com/prisma/orm/pull/31446), [#31456](https://github.com/prisma/orm/pull/31456))

  Before:

  ```sh
  prisma migration status --json | tail -n 1 | jq '.envelope.result'
  ```

  After:

  ```sh
  prisma migration status --json | jq '.result'
  ```

- **The toolchain requires `@prisma/cli-engine` `0.12.2`.** A project or extension that pins the engine itself, directly or through `overrides` or `resolutions`, moves the pin to exactly `0.12.2`. See `engine-pin-moves-to-0-12-2` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/). ([#31440](https://github.com/prisma/orm/pull/31440), [#31462](https://github.com/prisma/orm/pull/31462))
- **The platform packages publish only the names that are used outside them.** `@prisma/orm-framework`, `@prisma/orm-family-sql`, `@prisma/orm-target-postgres` and `@prisma/orm-toolchain` no longer publish about 680 names that nothing outside each package imported. A package that is not a database's facade no longer passes on names another package owns, and `Scalars` and `Shape` come only from a database package's `components/runtime`. Each moved name keeps its declaration, so change only the import path; the type check reports each one, and the guides have tables of old path to new path. A removed name with no replacement has none. See `scalars-and-shape-from-components-runtime`, `names-re-exported-from-another-package`, `sql-family-names-an-extension-uses`, `target-postgres-names-an-extension-uses` and `toolchain-names-an-extension-uses` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/), and those entries, `framework-names-an-extension-uses` and `sql-runtime-seam-early-access` in the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/). ([#31361](https://github.com/prisma/orm/pull/31361), [#31426](https://github.com/prisma/orm/pull/31426), [#31431](https://github.com/prisma/orm/pull/31431), [#31435](https://github.com/prisma/orm/pull/31435), [#31439](https://github.com/prisma/orm/pull/31439), [#31448](https://github.com/prisma/orm/pull/31448))

  Before:

  ```ts
  import type { Shape } from '@prisma/orm-postgres/family-contract/types';
  ```

  After:

  ```ts
  import type { Shape } from '@prisma/orm-postgres/components/runtime';
  ```

- **Later 8.x releases can add control policies and query operations.** `ControlPolicy` may gain values, so a `switch` over it needs a `default` that does not treat an unknown policy as `'managed'`; a misspelt policy is now refused when the contract is validated, not at compile time. The query operation registry keeps each operation by its name and the codec it applies to, so two packages may each provide an operation of the same name for different codecs; `contract.d.ts` joins the packages' operation types with `|`, so emit again. A misspelt `fns` function that typed as `never` now fails to compile. See `app-control-policy-may-grow` and `query-operations-by-codec` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/), and `extension-control-policy-may-grow` and `query-operations-by-codec` in the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/). ([#31425](https://github.com/prisma/orm/pull/31425), [#31320](https://github.com/prisma/orm/pull/31320))
- **The MongoDB ORM and query builder type what they return.** After `select(...)`, rows and the results of writes have only the selected fields, so reading another field no longer compiles; before, it compiled and was `undefined`. `findOneAndUpdate()` and `findOneAndDelete()` decode their document, so `ObjectId` fields are hex strings. A variant's own fields can be set through the update methods after `variant(...)`, `fn.toObjectId(...)` no longer throws, and the filter and update operators take BSON values without `MongoParamRef`. `@prisma/orm-mongo` is Early Access. See `mongo-orm-select-narrows-every-row` and the entries after it in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/). ([#31469](https://github.com/prisma/orm/pull/31469))
- **Now rejected:** `prisma contract infer` without consent to replace a contract you edited. It now asks before it replaces the file at its output path, unless the file is the untouched starter contract `prisma orm init` wrote. A run that cannot ask, such as a script or CI, stops with `CLI.CONSENT_REQUIRED`; pass `--confirm <output path>` to agree. `--yes` does not consent. See `contract-infer-asks-before-overwriting` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/). ([#31468](https://github.com/prisma/orm/pull/31468))
- **`prisma contract format` writes LF line endings** when the config names none, as the editor extension does. It used the operating system's line ending, CRLF on Windows. Add `formatter: { newline: 'CRLF' }` to keep CRLF. See `contract-format-writes-lf` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/). ([#31468](https://github.com/prisma/orm/pull/31468))
- **Prisma 8 no longer supports Deno.** Nothing tested Prisma 8 on Deno, and some commands did not work there. Node.js is the supported runtime, and Bun is supported on a best-effort basis. For extension authors, `shebangLineFor` throws `MIGRATION.SCAFFOLD_RUNTIME_UNKNOWN` for `'deno'`. See `drop-deno-shebang` in the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/). ([#31430](https://github.com/prisma/orm/pull/31430))
- **For extension authors: changes to the SQL family's types and the control adapters.** An element of an index's `columns` is `string | { name, direction?, nulls? }`. A hand-written list expression type with `many: true` and no `elementNullable` reads as a list whose elements may be `null`. `SqlControlAdapter` creates no tables and `writeLedgerEntry` receives no contract, and `ControlClient` has a new required `readContract(storageHash)`. On PostgreSQL, a data type's text that names a schema, such as `pdb.vector({length})`, now claims a column of the type in that schema. The SQLite and MySQL targets declare query operation types. See `index-column-shape`, `list-scope-field-element-nullable`, `sql-control-adapter-creates-no-tables`, `sql-ledger-write-takes-no-contract`, `control-client-read-contract`, `type-text-names-its-schema` and `target-package-exports-operation-types` in the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/). ([#31444](https://github.com/prisma/orm/pull/31444), [#31359](https://github.com/prisma/orm/pull/31359), [#31321](https://github.com/prisma/orm/pull/31321), [#31437](https://github.com/prisma/orm/pull/31437), [#31449](https://github.com/prisma/orm/pull/31449), [#31325](https://github.com/prisma/orm/pull/31325))

## Features

- **A PSL contract lists its capabilities in a `capabilities` block**, written as lists such as `+postgres18` and `+postgresDriver`, or as single keys. The language server completes it and `prisma contract print` prints it. `prisma orm init` writes the block into a new PSL contract. ([#31447](https://github.com/prisma/orm/pull/31447), [#31461](https://github.com/prisma/orm/pull/31461))
- **A PostgreSQL password can be a string or an async function, beside `url`,** in the runtime facades and in `db.connection` of `prisma.config.ts`, so an application and the CLI can connect with a short-lived token such as an AWS RDS IAM token. ([#31441](https://github.com/prisma/orm/pull/31441), [#31442](https://github.com/prisma/orm/pull/31442))
- **Index columns carry a sort direction and nulls placement on PostgreSQL.** An index column in a contract can be `{ name, direction: 'desc', nulls: 'first' }`; `db init`, `db update` and migrations create it so, introspection reads it back, and `db verify` reports a difference. The check after `createIndex` checks the ordering too, so run `node migration.ts` again in each migration planned before this release that no database has applied. See `postgres-postcheck-create-index-ordering` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/). ([#31444](https://github.com/prisma/orm/pull/31444))
- **`prisma db init` adds what is missing to an existing database,** even one signed with another contract, and `db init --dry-run` shows what it would do. If the database would need an object changed or removed, it says to use `db update` or a migration instead. ([#31357](https://github.com/prisma/orm/pull/31357))
- **`fns.add`, `subtract`, `multiply` and `divide` in the SQL query builder** on every SQL database, and `integerDivide` on SQLite, MySQL and MariaDB. Emit each SQLite, MySQL and MariaDB contract again to get them in its types. ([#31325](https://github.com/prisma/orm/pull/31325))
- **The `db.ledgerContracts` setting decides whether the database stores the contract of each migration it applies.** Only PostgreSQL stores them. Left unset, nothing changes; `false` stores none; `true` stores every one, and a command refuses a database that cannot store them. An extension can ship the contract each of its migrations ends at, and `prisma contract emit` writes it into the project. See `extension-migrations-ship-end-contracts` in the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/). ([#31437](https://github.com/prisma/orm/pull/31437))

## Bug fixes

- **Now rejected:** `prisma db init`, and `db init --dry-run`, on a database whose change policy permits only migrations. `db init` now follows the policy, as `db update` does; run `prisma db migrate` on such a database. ([#31357](https://github.com/prisma/orm/pull/31357))
- **`prisma db sign` and `db verify` accept a database whose tables have row-level security policies the contract does not map.** A table the contract does not declare was already ignored, but its policies were reported as extra. They now go with their tables. A plan that drops a table which a kept policy on another table uses is refused before anything runs, where before PostgreSQL refused it part-way through. ([#31463](https://github.com/prisma/orm/pull/31463))
- **On PostgreSQL, two extensions' types that share a name in different schemas are told apart,** such as pgvector's `vector` and ParadeDB's `pdb.vector`. `db init` created both and then failed its own check; `db verify` and `contract infer` now name the schema. See `same-named-types-told-apart-by-schema` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/). ([#31449](https://github.com/prisma/orm/pull/31449))
- **On SQLite, MySQL and MariaDB, `prisma db update` leaves Prisma 7's `_prisma_migrations` table alone** instead of planning to drop it. ([#31424](https://github.com/prisma/orm/pull/31424))
- **On MongoDB, a planned migration fills a new required field of more types,** including dates, `ObjectId`s and `Json`, and warns for a type it cannot fill. A migration check whose field path passes through an array looks into the array's elements, as a MongoDB query does. See `mongo-check-paths-cross-arrays` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/). ([#31438](https://github.com/prisma/orm/pull/31438), [#31429](https://github.com/prisma/orm/pull/31429))
- **`prisma orm init` writes exact versions of the ORM and `prisma`,** so an update moves them together and never installs a `prisma` that carries a second copy of the ORM. With npm or Bun it used to save a caret range. A new app, one with no dependencies before init, is an ES module. ([#31451](https://github.com/prisma/orm/pull/31451), [#31454](https://github.com/prisma/orm/pull/31454), [#31468](https://github.com/prisma/orm/pull/31468))
- **A `contract.ts` in a package with `"type": "commonjs"` loads;** `contract emit` used to fail with `CONTRACT.SOURCE_LOAD_FAILED`. A project that runs Prisma 6 beside Prisma 8 gets the `postinstall` it needs to generate the Prisma 6 client; see `prisma6-side-by-side-postinstall` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.29/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.28-to-8.0.0-rc.29/). ([#31468](https://github.com/prisma/orm/pull/31468))
- **The advice a command prints when it stops works as written.** `MIGRATION.HASH_NOT_IN_GRAPH` and `MIGRATION.SIGNATURE_NOT_IN_GRAPH` give exact next steps, including that `db update` moves a database without a reset; a failed apply says when only Prisma's contract space was updated; and the advice when Prisma sets up its own records on a database that already has a table of one of their names applies to that database. ([#31319](https://github.com/prisma/orm/pull/31319), [#31421](https://github.com/prisma/orm/pull/31421), [#31432](https://github.com/prisma/orm/pull/31432), [#31438](https://github.com/prisma/orm/pull/31438), [#31450](https://github.com/prisma/orm/pull/31450))

## Changes to undocumented detail

- **ORM and SQL query types check faster on large contracts.** A query's types no longer pay a cost that grows with the number of models, and what each query accepts and returns is unchanged. ([#31428](https://github.com/prisma/orm/pull/31428), [#31459](https://github.com/prisma/orm/pull/31459))

## v8.0.0-rc.28

This release fixes what upgrading two real projects to 8.0.0-rc.27, and the `prisma` CLI's own check, found in the upgrade instructions, the 8.0.0-rc.25 to 8.0.0-rc.26 upgrade scripts and two CLI messages. It changes nothing an application must do: the upgrade guides from 8.0.0-rc.27 have no entries.

The upgrade guides for this release: the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.28/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.27-to-8.0.0-rc.28/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.28/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.27-to-8.0.0-rc.28/), which have no entries. The 8.0.0-rc.25 to 8.0.0-rc.26 guides are corrected in this release: the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.28/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.28/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/).

A project on 8.0.0-rc.26 or earlier has the upgrade reference of its release installed, whose first step reads an older copy of the guides. Before upgrading such a project, read this release's [`upgrade-app.md`](https://github.com/prisma/orm/blob/v8.0.0-rc.28/skills/prisma-8/references/upgrade-app.md) (or [`upgrade-extension.md`](https://github.com/prisma/orm/blob/v8.0.0-rc.28/skills/prisma-8/references/upgrade-extension.md) for an extension) and follow it from its first step.

The ORM commands of this release need the `prisma` version whose `@prisma/orm-toolchain` dependency is `8.0.0-rc.28`, which is published shortly after this release.

## Fixes

- **An upgrade reads the newest instructions.** The upgrade instructions ship inside the packages, and an agent upgrading from an older release used to read the copy of the first step's release, without the corrections later releases make to it. The upgrade references now have the agent download the newest published release, read every step's guide from it and run its scripts from it, and sync the skill only when the upgrade is done. ([#31346](https://github.com/prisma/orm/pull/31346))
- **The upgrade references run detection patterns with a script.** The `rg --pcre2` command they gave could not run patterns that look back an unbounded distance, as two of 8.0.0-rc.27's do. The skill now has `references/scripts/find-detection-hits.ts`, which finds the same files as Prisma's own detection, and skips a broken link. ([#31346](https://github.com/prisma/orm/pull/31346))
- **`MIGRATION.SIGNATURE_NOT_IN_GRAPH` says when an earlier release migrated the database.** On a database an earlier release migrated, this error used to advise `prisma db update`, which the upgrade guide told readers to ignore. When the database's ledger shows that an earlier release, which computed contract hashes by other rules, migrated it, the error now says so and points to the signing step of the 8.0.0-rc.25 to 8.0.0-rc.26 upgrade guide, which says when and how to sign. It suggests no command. In other cases its advice is as before. ([#31346](https://github.com/prisma/orm/pull/31346))
- **`prisma contract emit` warns about a snapshot it cannot update.** When the migration snapshot of the emitted contract cannot take the emitted capabilities and profile hash, because it cannot be read, fails its content check, is for another target, has no profile or fails validation, emit leaves it as it is and warns with `MIGRATION.CONTRACT_SNAPSHOT_PROFILE_NOT_UPDATED`, naming the snapshot, the reason and what to do. It used to say nothing. ([#31346](https://github.com/prisma/orm/pull/31346))
- **The 8.0.0-rc.25 to 8.0.0-rc.26 scripts:** `contract-hash-inputs` leaves an intermediate contract (a contract beside a data migration's `migration.ts`) as it is and exits 0 when that is all that is left; it refuses a migration snapshot whose mutation-default refs still use the keys from before 8.0.0-rc.13, and gives the command of the 8.0.0-rc.12 to 8.0.0-rc.13 script that renames them. The message of the two scripts that need TypeScript 5 or 6 gives instructions that work, the one that changes nothing in the project first. ([#31346](https://github.com/prisma/orm/pull/31346))
- **The upgrade guides:** the 8.0.0-rc.26 to 8.0.0-rc.27 entry about the boolean codec of a condition says it applies only to MySQL, MariaDB and SQLite projects; the upgrade references say that a step's own guide can tell the reader to take a later release in the same step. ([#31346](https://github.com/prisma/orm/pull/31346))

## v8.0.0-rc.27

This release fixes what upgrading two real projects from 8.0.0-rc.25 to 8.0.0-rc.26 found. A database that a deploy created after the upgrade and migrated to a ref was signed for the wrong capabilities, so `prisma db verify` refused it. pnpm installed several copies of `@prisma/orm-toolchain` in a monorepo, so the `prisma` command refused to run. And the rc.25 to rc.26 upgrade scripts crashed on TypeScript 7 and stopped on one hand-written fixture anywhere in a repository. Upgrade from 8.0.0-rc.25 to this release in one go: follow the rc.25 to rc.26 guide with this release installed, then the rc.26 to rc.27 guide.

The upgrade guides for this release: the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.27/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.26-to-8.0.0-rc.27/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.27/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.26-to-8.0.0-rc.27/). The rc.25 to rc.26 guides are corrected in this release: the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.27/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.27/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/).

The ORM commands of this release need the `prisma` version whose `@prisma/orm-toolchain` dependency is `8.0.0-rc.27`, which is published shortly after this release. `prisma` `8.0.0-rc.37` runs the toolchain of 8.0.0-rc.26.

## Breaking changes

- **A condition from `fns` carries the contract's boolean codec.** `BooleanCodecType` and the ORM client's `FunctionCondition` now take the contract's codec types, so a use without type arguments no longer compiles. On MySQL, MariaDB and SQLite, a condition such as `fns.eq(...)` is typed with the target's boolean codec (`mysql/boolean@1` or `sqlite/boolean@1`) instead of `pg/bool@1`, and a condition selected as a column reads as `true` or `false` (or `null`), where it read as `'1'`/`'0'` on MySQL and MariaDB and `1`/`0` on SQLite. A boolean column is accepted wherever a condition is. `createFunctions` and `createAggregateFunctions` are no longer published; take `fns` from a query callback. See `boolean-codec-type-takes-codec-types`, `function-condition-takes-codec-types`, `condition-codec-on-mysql-and-sqlite`, `projected-condition-reads-as-boolean` and `functions-builders-no-longer-published` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.27/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.26-to-8.0.0-rc.27/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.27/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.26-to-8.0.0-rc.27/). ([#31296](https://github.com/prisma/orm/pull/31296))

## Fixes

- **`prisma contract emit` gives the snapshot of the emitted contract the emitted capabilities.** In 8.0.0-rc.26, the migration snapshot under the emitted contract's storage hash kept the capabilities it was planned with. `prisma db migrate --to <ref>`, which every Composer deploy runs, signed a new database with that snapshot, and `prisma db verify` then failed with `CONTRACT.SIGNATURE_MISMATCH`: "The database is signed for other capabilities". `contract emit` now updates that snapshot's `requiredCapabilities` and `profileHash`, and its `contract.d.ts`, and reports it. Commit the snapshot it updates, and sign each database created on 8.0.0-rc.26 with `prisma db sign --no-advance-ref`. The Vite plugin does not update it. See `app-snapshot-gets-emitted-profile` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.27/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.26-to-8.0.0-rc.27/). ([#31333](https://github.com/prisma/orm/pull/31333))
- **pnpm installs one copy of `@prisma/orm-toolchain`.** The toolchain no longer has `vite` as an optional peer, and depends on `typanion`, which `clipanion` needs. Each had resolved differently in each package of a pnpm workspace, giving one copy of the toolchain per resolution, and `prisma` refused to run beside the second copy with `CLI.SECOND_PACKAGE_COPY`. The Vite plugin keeps its import path, and its types now work with Vite 7 as well as Vite 8. A workspace whose packages resolve different TypeScript versions still gets one copy per version. ([#31333](https://github.com/prisma/orm/pull/31333))
- **The rc.25 to rc.26 upgrade scripts:** the two that read code with TypeScript stop with a clear message on TypeScript 7, which has no compiler API, and say how to run them with TypeScript 5; no script reports an unexpected error as "changed no file". In a git repository, the scripts skip what git ignores, except that the two stored-file scripts still upgrade a migrations folder git ignores. `contract-signature-names` lists the lines of Markdown that name an old code, instead of rewriting them. `stored-files-format-version` checks every file before it writes any. ([#31333](https://github.com/prisma/orm/pull/31333))
- **The rc.25 to rc.26 guides are corrected.** They say which `prisma` version to install, to run the stored-file scripts once per Prisma project folder, not to run a planned `migration.ts` again, how to sign databases in a deploy with a check that signs only a database the upgrade has not reached, the order for an application that CI deploys on every merge, which databases need signing, what read-only checks report during the switch, which type errors clear after `contract emit`, and that a guarded `updateAll()` or `deleteAll()` now runs one statement fewer. ([#31333](https://github.com/prisma/orm/pull/31333))

## v8.0.0-rc.26

This release makes the changes to stored files and names that must land before 8.0. Every contract hash takes a new value, once, by rules that do not change again within Prisma 8, and every stored file names its format version. A contract lists the capabilities it requires, as keys prefixed by who provides them. On PostgreSQL and SQLite, Prisma's own tables move to their final names; MySQL, MariaDB and MongoDB move in a later release candidate. On every database, the contract marker is now the contract signature. The packages publish only the import paths users need, name each other as peer dependencies, and type every set of values that may grow so that a later 8.x release can add one. New in this release: `@prisma/orm-better-auth`, so Better Auth works with Prisma 8, ORM updates that set a column from another column or raw SQL, and commands that change the policies a ref declares.

The upgrade guides for this release: the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). Each opens with the order to do the steps in, which matters this time: some steps run with the release you are on now, and the deploy that ships the upgrade signs every database. Each breaking change below names the change ids to look for in the guides.

The ORM commands of this release need `prisma` `8.0.0-rc.37` or later, which is published shortly after this release. The `prisma` `8.0.0-rc.36` command runs the toolchain of 8.0.0-rc.25 beside this release's packages. Once the guides' scripts have upgraded a project, its commands fail with `CONTRACT.VALIDATION_FAILED` and "The contract file has no format version".

## Breaking changes

- **Every contract hash changes, once.** Each storage, profile and execution hash now covers only its own section of the contract, and no longer the target or the family. From 8.0 these rules do not change within Prisma 8. Before you upgrade, deploy every pending migration to every database with the release you are on. Then, in a release of its own with no new migration, run the `contract-hash-inputs` script from the app guide, which rewrites every hash in the project's stored files, and run `prisma contract emit`. In that release's deploy, run `prisma db sign --no-advance-ref` and then `prisma db migrate` against every database that existed before it. If the emitted contract's storage hash then differs from the one the script printed, the guide's step 4 adds one migration to that release, and the deploy signs each database at the migration before it. Extensions must be upgraded at the same time: an extension built for an earlier release fails to load with `MIGRATION.DESCRIPTOR_HEAD_HASH_MISMATCH`. See `contract-hash-inputs` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31203](https://github.com/prisma/orm/pull/31203))
- **A contract stores its required capabilities as `requiredCapabilities`, a sorted list of keys.** Each key names who provides it: `db.` for the database and `conn.` for the connection. So `sql.returning` is `db.returning`, and `sql.interactiveTransactions` is `conn.interactiveTransactions`. This release refuses a `contract.json` or migration snapshot that still stores `capabilities`, with `CONTRACT.VALIDATION_FAILED`; the `contract-hash-inputs` script rewrites them. Code that reads a contract's capabilities changes too. See `code-reads-required-capabilities` and `required-capabilities-as-list` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/), and `extension-code-reads-required-capabilities` and `required-capabilities-as-list` in the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31263](https://github.com/prisma/orm/pull/31263), [#31316](https://github.com/prisma/orm/pull/31316))

  Before:

  ```ts
  if (contract.capabilities.sql.returning) { /* ... */ }
  ```

  After:

  ```ts
  if (contract.requiredCapabilities.includes('db.returning')) { /* ... */ }
  ```

- **A PostgreSQL contract lists the capabilities it requires.** You write the list where the contract is written, from the lists `postgres15` to `postgres18` and `postgresDriver`. Without it, the contract requires the newest version's list and the driver's, and `prisma contract emit` warns with `CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED`; Prisma 8.0 requires the list. A config built with the core `defineConfig` gets no default, so add the list before you emit. `transaction()` needs `conn.interactiveTransactions`, which `postgresDriver` lists. `prisma db sign`, `db verify`, `db migrate`, `db update` and `db init` now refuse a database that does not provide what the contract requires, and every server older than PostgreSQL 15. Extension authors: descriptors no longer declare capabilities. See `postgres-contract-lists-required-capabilities` and the entries after it in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/), and `extension-contract-lists-required-capabilities` and the entries after it in the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31218](https://github.com/prisma/orm/pull/31218))

  Before:

  ```ts
  orm: defineConfig({
    contract: './prisma/contract.prisma',
  }),
  ```

  After:

  ```ts
  import { defineConfig, postgres18, postgresDriver } from '@prisma/orm-postgres/config';

  orm: defineConfig({
    contract: {
      path: './prisma/contract.prisma',
      requiredCapabilities: [...postgres18, ...postgresDriver],
    },
  }),
  ```

- **On PostgreSQL, Prisma's own tables move to the schema `prisma`.** The `marker` table is replaced by `prisma.signatures`, one row per contract space, and `prisma.config`, which holds the database's policies. The first command of this release that changes a database (`db init`, `db update`, `db migrate` or `db sign`) moves them and keeps every record. After that, only this release may change the database: a release candidate's command would apply every migration again. So move every service, deploy script and pipeline that runs `prisma` against a database to this release at once. Grants, reset scripts and queries that name `prisma_contract` or the `marker` table name the new tables, and a role other than the one that ran the move needs `SELECT` on `prisma.signatures`, and on `prisma.config` where it runs Prisma's commands. The schemas `prisma` and `prisma_contract` can no longer be a namespace of the project's contract. See `prisma-tables-move-to-prisma-schema`, `name-the-prisma-schema`, `rename-a-namespace-named-prisma` and `marker-table-is-signatures` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/), and `name-the-prisma-schema` and `prisma-tables-api-breaks` in the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31234](https://github.com/prisma/orm/pull/31234), [#31287](https://github.com/prisma/orm/pull/31287))
- **On SQLite, Prisma's own tables are `prisma_signatures`, `prisma_config` and `prisma_ledger`.** They replace `_prisma_marker` and `_prisma_ledger`. The first command of this release that changes a database moves the rows, and from then on only this release may change it. See `sqlite-prisma-tables-renamed` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/), and `sqlite-prisma-tables-renamed` and `sqlite-prisma-tables-api-breaks` in the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31317](https://github.com/prisma/orm/pull/31317))
- **The contract marker is now the contract signature.** `prisma db verify --marker-only` is `--signature-only`, nine error codes are renamed (six say `SIGNATURE` where they said `MARKER`, `MIGRATION.MARKER_MISMATCH` and `MIGRATION.MARKER_NOT_IN_HISTORY` are one code, `MIGRATION.SIGNATURE_NOT_IN_GRAPH`, and `MIGRATION.MARKER_CAS_FAILURE` is `MIGRATION.CONCURRENT_CHANGE`), `--json` output says `signature` where it said `marker`, and the client option `verifyMarker` is `verifyContractSignature`. Published names that said `Marker` say `Signature`. A script in the guides makes the renames. See `contract-signature-flag` and the three entries after it in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31297](https://github.com/prisma/orm/pull/31297))
- **The application lists the platform packages.** The database packages and the extensions now name `@prisma/orm-framework`, the family, the target and `@prisma/orm-toolchain` as peer dependencies, so the application gets one copy of each. List them in `package.json` at the same version as the database package. Extension authors move every `@prisma/orm-*` package their shipped code uses to `peerDependencies`. See `list-the-platform-packages` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/) and `prisma-packages-are-peer-dependencies` in the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31204](https://github.com/prisma/orm/pull/31204))

  ```json
  "dependencies": {
    "@prisma/orm-postgres": "8.0.0-rc.26",
    "@prisma/orm-framework": "8.0.0-rc.26",
    "@prisma/orm-family-sql": "8.0.0-rc.26",
    "@prisma/orm-target-postgres": "8.0.0-rc.26",
    "@prisma/orm-toolchain": "8.0.0-rc.26"
  }
  ```

- **The config imports `definePrismaConfig` from `prisma/config`.** `prisma orm init` no longer adds `@prisma/cli-engine` to a project, so the config is made by the engine the `prisma` command runs. Change the import, and remove the `@prisma/cli-engine` line unless the project's own code imports it. See `config-imports-prisma-config` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31253](https://github.com/prisma/orm/pull/31253))
- **The packages publish only the import paths their users need.** The database packages no longer forward the platform packages' paths that no application imports, and the platform packages stop publishing 57 paths that nothing outside them imports, and publish one more under a new name (`utils/internal-error` is `utils/invariant-error`). Published names that said "internal" have new names, such as `InternalError`, now `InvariantError`. Two scripts in the guides rewrite the imports, and list what they cannot change. Extension authors: the parts of `postgres()` that the Supabase extension reuses are now Early Access names, such as `ea_connectWithBinding` from `@prisma/orm-postgres/runtime`. See `facade-paths-an-application-uses` and `platform-paths-an-extension-uses` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/), and `postgres-client-parts-early-access-names` in the extension guide. ([#31256](https://github.com/prisma/orm/pull/31256), [#31276](https://github.com/prisma/orm/pull/31276), [#31241](https://github.com/prisma/orm/pull/31241))
- **Stored files carry a format version.** A `contract.json` and each migration snapshot have `"formatVersion": 1` where they had `"schemaVersion": "1"`, and every `migration.json` and ref file starts with `"formatVersion": 1`. This release still reads a `migration.json` or ref file without it, and changes nothing on disk. `8.0.0` refuses a file without it, so run the `stored-files-format-version` script from the guides before you upgrade to `8.0.0`. See `stored-files-format-version` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31200](https://github.com/prisma/orm/pull/31200))
- **A fragment for any model is made on the client.** `db.orm.fragment(fields, body)` is now `db.fragment(fields, body)`, and `tx.orm.fragment(...)` is `tx.fragment(...)`. `db.orm` holds only the contract's namespaces or models, so one may be named `fragment`. See `fragment-on-the-client` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31259](https://github.com/prisma/orm/pull/31259))

  Before:

  ```ts
  const summary = db.orm.fragment(fields, body);
  ```

  After:

  ```ts
  const summary = db.fragment(fields, body);
  ```

- **Sets of values that may grow say so in their types.** Error codes, activity kinds, column defaults, migration statements, PostGIS geometries and the other sets that a later 8.x release may add a value to gain a catch-all member, `(string & {})` or a member whose `kind` is `FutureCase`. A `switch` that checks every value with `never` needs a `default` branch; assign the value there to `FutureCase` to keep the compiler's check of the values you know. From `8.0.0`, this is what lets a later 8.x release add a value without breaking a build. See `app-middleware-handles-later-activities`, `app-switches-over-later-values` and `app-geometry-may-gain-types` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/), and `extension-middleware-handles-later-activities`, `extension-switches-over-later-values` and `extension-more-open-sets-of-values` in the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31246](https://github.com/prisma/orm/pull/31246), [#31257](https://github.com/prisma/orm/pull/31257), [#31293](https://github.com/prisma/orm/pull/31293), [#31304](https://github.com/prisma/orm/pull/31304))

  Before:

  ```ts
  default: {
    const unreachable: never = columnDefault.kind;
  }
  ```

  After:

  ```ts
  default: {
    const later: FutureCase = columnDefault.kind;
    throw new Error(`Unknown column default ${String(later)}`);
  }
  ```

- **`fns` comparisons on a model field take the field's input type.** In an ORM callback, `fns.eq(p.status, 'NOT_A_MEMBER')` and the other seven `fns` comparisons no longer compile when the value is not of the field's type, as `p.status.eq(...)` already did not. Such a condition matched different rows than its author may have meant, so the guide has an agent report it rather than edit it. See `orm-fns-comparison-takes-field-input-type` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31299](https://github.com/prisma/orm/pull/31299))
- **`updateAll` and `updateAndCount` take no explicit type argument.** They now have two type parameters, because they also take a callback, so a call that passes one, such as `drafts.updateAll<typeof drafts>({ ... })` on `const drafts = db.orm.public.Post.where({ draft: true })`, no longer compiles. Remove the type argument; TypeScript infers both. See `update-all-explicit-type-argument` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31299](https://github.com/prisma/orm/pull/31299))
- **In the SQL builder, a column name that several joined tables share needs its table.** With three or more joined tables, such a name, such as `f.id`, is no longer a top-level field. In 8.0.0-rc.25 it type-checked and silently read the last joined table that has the name, so check results that code produced. The string forms, such as `select('id')`, now throw `ORM.COLUMN_AMBIGUOUS`. See `sql-builder-shared-join-column-name-needs-table` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31150](https://github.com/prisma/orm/pull/31150))
- **Code generic over a prepared declaration handles a list parameter.** `ParamSpec`, the type of each parameter in a prepared declaration, gains `many?: { elementNullable: boolean }`. Code that wraps `prepare`, `prepareQuery` or `delegatingRuntime`, or implements `PrepareMember` or `DelegatingRuntime`, and treats every parameter as one value may no longer type-check. See `prepared-declaration-param-spec-can-be-a-list` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31318](https://github.com/prisma/orm/pull/31318))
- **In the PostgreSQL SQL builder, a list column is typed as a list.** A `String[]` or other scalar list column is refused where one value goes. An ordered comparison of it, such as `fns.gt(f.tags, ['b'])`, is written in raw SQL. A list column on the left of `fns.in` is written as `fns.or(fns.eq(…), fns.eq(…))`, and on the left of `fns.notIn` as `fns.and(fns.ne(…), fns.ne(…))`. A raw expression in a list column's place is declared as a list: `.returns({ codecId: 'pg/text@1', many: { elementNullable: false } })`. `fns.eq` and `fns.ne` still compare a list column with an array. See `sql-builder-list-column-in-a-one-value-position` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31318](https://github.com/prisma/orm/pull/31318))
- **A client created without `log` prints to the console.** Warnings go to `console.warn`, errors to `console.error` and info events to `console.info`; debug events are still dropped. To keep the console silent, pass `log: { info() {}, warn() {}, error() {} }`. `mongo()` now takes `log` too. See `default-logger-console` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31244](https://github.com/prisma/orm/pull/31244))
- **A contract signature that cannot be read only warns.** On its first use of the database, the runtime no longer rejects a query with `CONTRACT.SIGNATURE_READ_FAILED` or `CONTRACT.SIGNATURE_ROW_CORRUPT`. It logs one warning and runs the query. To stop a deploy on such a database, run `prisma db verify`. See `runtime-signature-check-only-warns` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31198](https://github.com/prisma/orm/pull/31198))
- **In CI, `db init` and `db update` no longer advance the `db` ref.** They now follow the rule `db migrate` follows, and say so with `MIGRATION.REF_NOT_ADVANCED_IN_CI`. Pass `--advance-ref db` in a CI job that needs the ref, or the new `--no-advance-ref` to write none and silence the notice. A ref they cannot write is now a warning, and the command exits 0. See `db-init-db-update-ref-rule` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31291](https://github.com/prisma/orm/pull/31291))
- **On MongoDB, a changed stored name is planned as a rename.** When a model, field or enum member keeps its name and only its `@@map`, `@map` or stored value changes, `migration plan` and `db update` rename the collection or field, or replace the value, without asking. A script that passed `--delete` for such a change now fails with `CLI.CONSENT_UNUSED`. Swaps, chains and takeovers of names are refused with `MIGRATION.PLANNING_FAILED`. See `mongo-stored-name-change-is-a-rename` and the entries after it in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31192](https://github.com/prisma/orm/pull/31192))
- **A MongoDB contract refuses a field, relation or enum named `__proto__`.** Such a name used to be left out of the contract, or out of the rows the client read, without an error. Rename it and move the values documents hold under it. A `migration.ts` that the previous release generated with a `__proto__:` key needs that key rewritten as `['__proto__']:` before you run it again. See `mongo-proto-field-and-relation-names-refused` and `migration-ts-proto-key-computed` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31185](https://github.com/prisma/orm/pull/31185))
- **A contract argument is read the same way on every command.** A path to a migration directory now works wherever its name does, and `migration new --from` takes what `migration plan --from` takes. Some error codes change for scripts that match on them: on `migration new --from`, a hash prefix needs six characters or more and an unknown reference is `MIGRATION.REF_NOT_FOUND`; `@db` and `@contract` where a command does not take them are `MIGRATION.REF_WRONG_GRAMMAR`. Programs that call the control API's contract resolvers, such as `resolveContractRef`, pass a new required `migrationDirResolution`. See `contract-argument-one-parser` and `control-api-ref-resolution-takes-migration-dir` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/), and `control-api-ref-resolution-takes-migration-dir` in the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31288](https://github.com/prisma/orm/pull/31288))
- **Each database package's `contract-types` entry exports types only.** Importing a value from it, such as `coreHash`, compiled and then failed when it ran; it now fails to compile. Use `import type` for a type, and import a value from the package's `contract/types` or `family-contract/types` (`family-contract` on MongoDB). See `contract-types-exports-types-only` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/) and the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31266](https://github.com/prisma/orm/pull/31266))
- **Extension authors: data types declare their parameter names, and validators are checked through Standard Schema.** A data type with a parameter schema declares `paramKeys`, and `DataType.params` and an index type's `options` are typed as a Standard Schema, not arktype's `Type`, so a second copy of arktype can no longer skip the check. See `data-type-param-keys` and the entries after it, and `index-type-options-standard-schema`, in the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31314](https://github.com/prisma/orm/pull/31314), [#31261](https://github.com/prisma/orm/pull/31261))
- **Extension authors: commands read a database's policies from its config.** A family's control instance and the SQL and MongoDB control adapters gain `readDatabaseConfig` and `databaseConfigLocation`, and the policy helpers lose "marker" from their names. The MongoDB runner's `checkedPolicies` is `policiesInForce`. See `read-the-database-config`, `policy-helpers-renamed` and `mongo-runner-checked-policies-renamed` in the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31287](https://github.com/prisma/orm/pull/31287), [#31192](https://github.com/prisma/orm/pull/31192))
- **Extension authors: targets use the framework's migration call interface.** `OpFactoryCall` from `@prisma/orm-target-mongo/target`, `MysqlOpFactoryCall` and `SqliteOpFactoryCall` are gone; use `OpFactoryCall` from `@prisma/orm-framework/components/control`. See `extension-migration-calls-use-framework-interface` in the [extension guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31304](https://github.com/prisma/orm/pull/31304))

## Features

- On PostgreSQL, a prepared statement takes a whole list as one parameter, declared with `many`, such as `{ ids: { codecId: 'pg/int8@1', many: { elementNullable: false } } }`. In the SQL builder and the ORM, `in` then renders as `= ANY($1::int8[])` and `notIn` as `<> ALL($1::int8[])`, so one statement serves a list of any length. A list parameter needs `db.scalarList` in the contract's required capabilities; without it, `prepare` fails with `ORM.CAPABILITY_MISSING`, and only PostgreSQL provides it. Raw SQL declares a list with `.returns({ codecId, many: { elementNullable } })`. ([#31318](https://github.com/prisma/orm/pull/31318))
- `@prisma/orm-better-auth` lets Better Auth store its users and sessions through a Prisma 8 client, on PostgreSQL and SQLite: `betterAuth({ database: prismaAdapter(db) })`. Better Auth's `auth generate` adds the models and fields its plugins need to a Prisma schema. ([#31176](https://github.com/prisma/orm/pull/31176), [#31187](https://github.com/prisma/orm/pull/31187))
- `updateAll` and `updateAndCount` take a callback, so an update can set a column from another column, an expression or raw SQL, such as incrementing a counter, without reading the row first. ([#31299](https://github.com/prisma/orm/pull/31299))
- `prisma migration ref policy set` and the commands beside it change the policies a ref declares, so a ref file no longer has to be edited by hand. No error suggests changing a policy any more. ([#31214](https://github.com/prisma/orm/pull/31214))
- A Prisma schema can use an index type an extension adds, such as a ParadeDB index: the SQL `defineConfig` passes the config's extensions to the schema reader. ([#31258](https://github.com/prisma/orm/pull/31258))
- When the config has no database connection, the CLI's advice adds `--db <url>` to the database commands it suggests. ([#31268](https://github.com/prisma/orm/pull/31268))
- From release 8.0, each package's version shows its maturity level, such as `8.3.0` for a Generally Available package and `8.3.0-ea.0` for an Early Access one. Release 8.0 is published as `8.0.1`. ([#31212](https://github.com/prisma/orm/pull/31212))
- Development builds are numbered as the upcoming release, such as `8.0.1-dev.3`, so a range such as `^8.0.0-rc.25` no longer picks one up in place of a release. ([#31251](https://github.com/prisma/orm/pull/31251))
- The upgrade skill looks up the version of the `prisma` CLI, and of Prisma packages published from other repositories, on npm, instead of assuming the ORM's version. ([#31262](https://github.com/prisma/orm/pull/31262))

## Fixes

- On PostgreSQL, a `char(n)` or `bit(n)` parameter that the adapter casts, such as each element of a list or a single value in a select list, is no longer cut to its first character: casts now use `bpchar` and `varbit`. 8.0.0-rc.25 had this defect, so a `char(n)[]` column written with it may hold values cut to one character, and a write of a `bit(n)[]` value failed with an error. Check the `char(n)[]` columns: see `postgres-char-bit-list-values-check` in the [app guide](https://github.com/prisma/orm/blob/v8.0.0-rc.26/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.25-to-8.0.0-rc.26/). ([#31318](https://github.com/prisma/orm/pull/31318))
- On PostgreSQL, a comparison whose operand is itself a condition is now grouped in parentheses. For example, `fns.in(fns.notExists(subquery), [true, false])` rendered `NOT EXISTS (…) IN ($1, $2)`, which PostgreSQL reads as `NOT (EXISTS (…) IN ($1, $2))`. That is always false, where the query meant a condition that is always true. Results such a query gave on 8.0.0-rc.25 may be wrong. ([#31318](https://github.com/prisma/orm/pull/31318))
- `commit()` after a transaction was rolled back or committed rejects with `RUNTIME.TRANSACTION_CLOSED` and sends nothing, also when no timeout is set. ([#31089](https://github.com/prisma/orm/pull/31089))
- On PostgreSQL and SQLite, `deleteAll()` and `updateAll()` with several `.where()` calls send one `DELETE … RETURNING` or `UPDATE … RETURNING` again, and a delete that must read first returns only the rows it deleted. Since 8.0.0-rc.24 they could return a row another connection changed or deleted between two statements. ([#31188](https://github.com/prisma/orm/pull/31188))
- The PostgreSQL driver checks a pooled connection that has been idle for a second or more, and replaces it if it is dead, so a query no longer fails on a connection the server closed. ([#31229](https://github.com/prisma/orm/pull/31229))
- `db migrate` picks the same one of several equally short routes on every machine, whatever its locale. ([#31225](https://github.com/prisma/orm/pull/31225))
- `db migrate` plans a new database in milliseconds, where it ran out of memory when many data migrations provided invariants. ([#31213](https://github.com/prisma/orm/pull/31213))
- Migration advice says to adopt a database that already has tables with `db sign` before `db migrate`, and says correctly whether a ref will move. ([#31284](https://github.com/prisma/orm/pull/31284))
- On PostgreSQL, a role that may not read Prisma's tables is told the grant it needs, not that the database is unsigned or has no migrations. ([#31312](https://github.com/prisma/orm/pull/31312))
- Under pnpm, a project that builds type declarations for a contract builds again: the database packages export every type a contract's inferred type names, including the types an extension's index types and data types name. ([#31260](https://github.com/prisma/orm/pull/31260), [#31283](https://github.com/prisma/orm/pull/31283))
- SQL contract builder errors no longer show the internal name `__unbound__`. ([#31191](https://github.com/prisma/orm/pull/31191))

## Known problems

- `@prisma/orm-extension-paradedb` has no release for 8.0.0-rc.26. It is no longer published from this repository, and moves to a repository of its own. Its 8.0.0-rc.25 release bundles migrations with the old hashes, and this release refuses to load an extension built for an earlier release. An application that uses it stays on 8.0.0-rc.25 until the extension publishes a release for this one. ([#31251](https://github.com/prisma/orm/pull/31251))

## New contributors

- [@rome-xi](https://github.com/rome-xi) made their first contribution in [#31089](https://github.com/prisma/orm/pull/31089)

## v8.0.0-rc.25

A database can now record how it may change and what data it protects, and the CLI refuses a migration or update that breaks those rules. MariaDB gets a client of its own, and MySQL gains the ORM's aggregates. `Int`, `BigInt`, `Float`, `Decimal`, `String`, `Boolean`, `Bytes` and `Json` are convenience types on every database. SQL clients run nested transactions with `tx.transaction(callback)`, and an ORM write inside a transaction is atomic. On PostgreSQL and SQLite, a changed `@@map`, `@map` or enum stored value is planned as a rename. Nested writes gain `onConflict`, variants of a polymorphic model, a `disconnect` that applies its criteria, and `update` and `delete` of one related row. `prisma orm init --target` takes any target package by name.

The upgrade recipes for this hop: the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). Each breaking change below names the change ids to look for in them. The examples write the ORM client as `db.orm.public.<Model>`, the PostgreSQL form; on SQLite, MySQL and MariaDB it is `db.orm.<Model>`. After upgrading, run `prisma contract emit` once: the generated `contract.d.ts` now imports from one module of the target package, SQL contracts record two new capabilities, and MySQL and MariaDB contracts gain aggregate types.

## Breaking changes

- **`pg` and `@types/pg` are peer dependencies.** `@prisma/orm-postgres`, `@prisma/orm-target-postgres` and `@prisma/orm-extension-supabase` no longer install their own copy of `pg` and `@types/pg`. Add `"pg": "^8.22.0"` to your dependencies and `"@types/pg": "^8.20.0"` to your dev dependencies before you install the upgrade. This fixes a `Pool` from your own `pg` not being accepted by the client when the two `@types/pg` versions differed. See `pg-is-a-peer-dependency` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/), and `extension-importing-pg-peers-it` in the extension recipe. ([#31060](https://github.com/prisma/orm/pull/31060))
- **`temporal-polyfill` must be 1.0.8 or later.** Every database package that requires `temporal-polyfill` as a peer dependency now requires `^1.0.8`, where it required `^1.0.4`. A project or extension package that pins an older 1.0.x version updates it. See `temporal-polyfill-peer-range-moves-to-1-0-8` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31045](https://github.com/prisma/orm/pull/31045))
- **PostgreSQL connections no longer set `lc_monetary=C`.** This lets a pooled Prisma Postgres URL connect. If you use `money` columns, run `SHOW lc_monetary` as the application's role, outside Prisma. If it is not `C`, `POSIX` or `en_US`, run `ALTER ROLE <role> SET lc_monetary = 'C'` before you deploy the upgrade; otherwise a `money` read fails with `RUNTIME.LC_MONETARY_NOT_C`. Under a locale with no or three fraction digits, writes made before the change are stored wrong, so make the change first. See `postgres-lc-monetary-not-set` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31081](https://github.com/prisma/orm/pull/31081))
- **The config type is `PrismaConfig`.** The type `defineConfig` returns is renamed from `PrismaNextConfig` to `PrismaConfig`, with no alias. The language server's diagnostic `PRISMA_NEXT_INTERPRETATION_FAILED` is now `PRISMA_INTERPRETATION_FAILED`. See `config-type-renamed-to-prisma-config` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31062](https://github.com/prisma/orm/pull/31062))

  Before:

  ```ts
  import type { PrismaNextConfig } from '@prisma/orm-toolchain/cli/config-types';
  const config: PrismaNextConfig<'sql', 'postgres'> = defineConfig({ /* ... */ });
  ```

  After:

  ```ts
  import type { PrismaConfig } from '@prisma/orm-toolchain/cli/config-types';
  const config: PrismaConfig<'sql', 'postgres'> = defineConfig({ /* ... */ });
  ```

- **Generated files import from the module the target package names.** A generated `contract.d.ts` now imports all its types from one module, such as `@prisma/orm-postgres/contract-types`; run `prisma contract emit` to regenerate it. A config that you assemble from the framework's own `defineConfig`, not a target package's, must set `contract.typesModule` and `migrations.module`, or commands fail with `CONFIG.CONTRACT_TYPES_MODULE_MISSING` and `CONFIG.MIGRATION_MODULE_MISSING`. Control API callers pass `typesModule` to `emit` and `renderContractDts`, and the `projectDir` option is gone. `@prisma/orm-toolchain/publish-surface` and its two sub-entries are removed. Extension authors: the emitter, migration renderer and MySQL config factory take the module names too. See `contract-types-import-from-the-target-package`, `hand-assembled-config-names-generated-file-modules`, `control-api-takes-types-module` and `toolchain-publish-surface-entrypoints-removed` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/), and `target-package-names-generated-file-modules`, `extension-config-names-generated-file-modules`, `family-imports-are-import-requirements`, `migration-renderer-takes-the-migration-module`, `emitter-takes-the-types-module`, `mysql-config-components-carry-family-and-modules`, `control-api-takes-types-module`, `component-type-import-module-is-not-a-literal-type` and `toolchain-publish-surface-entrypoints-removed` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31078](https://github.com/prisma/orm/pull/31078))
- **On PostgreSQL and SQLite, a changed stored name is planned as a rename.** When a model, field or enum member keeps its name and only its `@@map`, `@map` or stored value changes, `migration plan` and `db update` now rename the table or column, or replace the stored value, without asking. A script that passed `--delete` for such a change now fails with `CLI.CONSENT_UNUSED`; remove the flag. To get an empty table under the new name, remove the model in one migration and add it back in the next. Swaps, chains and takeovers of table and column names are refused with `MIGRATION.PLANNING_FAILED`, and so are enum members that swap stored values or take the stored value of a removed member; make them in two migrations: the first moves every name involved to a name nothing uses, and the second moves them to the final names. Chains of enum stored values are planned. A table that still has the lowered name an earlier release gave a model with no `@@map` is renamed to the model name; add `@@map` to keep the old name. MySQL and MongoDB plan these changes as before. See `sql-stored-name-change-is-a-rename`, `sql-stored-name-delete-is-unused`, `sql-stored-name-empty-table`, `sql-stored-name-swaps-refused` and `sql-lowered-table-names-renamed` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). Extension authors who call the SQL family's statement planning see `schema-tables-same-name`, `plan-statements-plans-stored-name-renames`, `subjects-of-calls-storage-renames` and `stored-value-keep-data-edit-removed` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31088](https://github.com/prisma/orm/pull/31088))

  Before:

  ```bash
  prisma migration plan --name move-users --delete User
  ```

  After:

  ```bash
  prisma migration plan --name move-users
  ```

- **`sql.String(n)` is now `sql.Varchar(n)`, and PostgreSQL's `jsonColumn` is `plainJsonColumn`.** `sql.String(n)` still works as a deprecated alias that warns with `PSL_DEPRECATED_SCALAR_NAME`, in PSL and as `type.sql.String(n)` in TypeScript. The PostgreSQL column helper `jsonColumn` is removed; import `plainJsonColumn`. No contract changes. See `psl-renamed-sql-string`, `ts-renamed-sql-string` and `ts-renamed-postgres-json-column-helper` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/), and `ts-postgres-explicit-json-type` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31065](https://github.com/prisma/orm/pull/31065))

  Before:

  ```prisma
  model Label {
    id   Int            @id
    name sql.String(50)
  }
  ```

  After:

  ```prisma
  model Label {
    id   Int             @id
    name sql.Varchar(50)
  }
  ```

- **On MongoDB, `Int64` is now `Int64BigInt`.** `Int64` still works in PSL as a deprecated alias that warns. In a TypeScript contract, `type.Int64()` is removed; write `type.BigInt()` or `type.Int64BigInt()`. No contract changes. See `psl-renamed-mongo-int64` and `ts-removed-mongo-int64-helper` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31067](https://github.com/prisma/orm/pull/31067))

  Before:

  ```prisma
  model Post {
    id    ObjectId @id @map("_id")
    views Int64
  }
  ```

  After:

  ```prisma
  model Post {
    id    ObjectId @id @map("_id")
    views BigInt
  }
  ```

- **On SQLite, `Decimal` and `BigIntNumber` change codec, and integers are checked.** A `Decimal` field now uses its own codec, `sqlite/decimal@1`, and refuses text that is not a decimal. `BigIntNumber` is a deprecated alias of `IntegerNumber`, the name its warning tells you to use. `IntegerNumber`, `BigInt(as: number)` and `Int` are the same type, so write any of them (`type.IntegerNumber()`, `type.BigInt({ as: 'number' })` or `type.Int()` in a TypeScript contract). Both change the contract's storage hash, so re-emit and sign the database: with migrations, `migration plan --from <latest migration>` then `db migrate`; without, `db update`. No column changes. An `Int` field now refuses to write, and fails to read, a number that is not an integer within ±(2^53 − 1). The column helpers `integerColumn`, `bigintColumn` and `jsonColumn` are renamed `integerNumberColumn`, `integerBigIntColumn` and `plainJsonColumn`. The recipe has queries that find rows the new checks refuse. See `sqlite-decimal-codec`, `ts-sqlite-decimal-codec`, `sqlite-bigintnumber-deprecated`, `sqlite-integer-safe-range` and `ts-renamed-sqlite-column-helpers` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31086](https://github.com/prisma/orm/pull/31086))
- **Re-emit MySQL and MariaDB contracts.** The MySQL target now supplies the ORM's aggregates and has codecs for the new convenience types. Run `prisma contract emit` so `contract.d.ts` carries their types; the contract's hashes do not change. Errors from MySQL's shared code no longer carry `meta.target`; read `db.stack.target.targetId` instead. Extension authors: the MySQL driver factories take the target's runtime metadata and its CHECK error numbers, and a hand-written MySQL codec descriptor needs `wrapParameter`. See `re-emit-mysql-contract-for-aggregates`, `mysql-errors-drop-meta-target` and `mysql-reemit-contract` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/), and `mysql-driver-factories-take-the-target` and `mysql-codec-descriptor-wrap-parameter` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31082](https://github.com/prisma/orm/pull/31082), [#31109](https://github.com/prisma/orm/pull/31109))
- **SQL contracts record two include capabilities, and a nullable unique key no longer identifies a row.** Run `prisma contract emit` to record `sql.outerReferencesInDerivedTables` and `sql.jsonAggWithoutTruncation`; a contract that is not re-emitted keeps working. A table whose only unique key has a nullable column now has no row identity, so `update()`, `delete()` and writes followed by `.include(...)` on it fail with `ORM.ROW_IDENTITY_MISSING`. Give such a table a primary key, or make the key's fields required. Extension authors with an SQL adapter report the three include capabilities. See `re-emit-for-include-capabilities` and `nullable-unique-key-is-no-row-identity` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/), and `adapters-report-include-capabilities` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31058](https://github.com/prisma/orm/pull/31058))
- **`contract emit` refuses a TypeScript contract built for another target.** A contract that imports `defineContract` from another target's package, such as SQLite's in a PostgreSQL project, now fails with `CONTRACT.TARGET_MISMATCH`, whose fix names the right module. It used to emit and then fail when the client loaded it. `typescriptContractFromPath` from `@prisma/orm-family-sql/contract-ts/config-types` now takes the target and its `contract-builder` module. See `typescript-contract-for-another-target-refused` and `typescript-contract-from-path-requires-target` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/), and `typescript-contract-from-path-requires-target` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31091](https://github.com/prisma/orm/pull/31091))
- **A TypeScript `hasOne` relation needs a unique key on the target.** `rel.hasOne(Target, { by })` now fails with `CONTRACT.RELATION_INVALID` unless a primary key, unique constraint or unique index without `where` covers exactly the `by` fields. Make them unique, or use `rel.hasMany`. PSL already refused this. See `has-one-key-must-be-unique` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31030](https://github.com/prisma/orm/pull/31030))
- **Single-table variants keep their foreign keys, and refuse uniques and indexes over the whole table.** A relation on a variant that shares its base model's table now stores its foreign key and backing index; both used to be dropped. `@unique`, `@@unique` and most `@@index` without `where:` on such a variant now fail with `PSL_UNSCOPED_INDEX_ON_STI_VARIANT`, whose message gives the partial index to write instead. Re-emit, then plan and apply a migration. See `sti-variant-unscoped-index-refused` and `sti-variant-foreign-keys-stored` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31040](https://github.com/prisma/orm/pull/31040))
- **A PSL schema must be valid UTF-8.** A schema file with bytes in another encoding now fails with `PSL_SCHEMA_READ_FAILED`, naming the file. Before, each bad byte became U+FFFD and the file loaded. Reopen the file in its original encoding, such as Windows-1252, and save it as UTF-8. See `psl-schema-must-be-utf8` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#30202](https://github.com/prisma/orm/pull/30202))
- **SQL builder comparisons check values against the column's type.** In `fns.eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `in` and `notIn`, a value compared with an enum column, or any column whose type is narrower than its codec's, must have the column's type. A misspelled member, a plain `string` or a `string[]` is now a type error. Narrow the value first, or compare through `fns.raw` to match a value the enum no longer lists. See `sql-builder-enum-comparison-values-are-checked` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31019](https://github.com/prisma/orm/pull/31019))
- **Nested relation mutation errors use the general ORM codes.** `ORM.RELATION_MUTATION_INVALID` is now `ORM.ARGUMENT_INVALID`, and `ORM.RELATION_MUTATION_UNSUPPORTED` is now `ORM.OPERATION_UNSUPPORTED`; `meta` is unchanged. `createAll` and `createAndCount` with `onConflict: 'skip'` now refuse, before any statement runs, a row that gives no value for any key the option watches, and a table with no key at all, with `ORM.ARGUMENT_INVALID`. See `relation-mutation-error-codes-merged`, `create-all-skip-refuses-rows-without-conflict-key` and `create-all-skip-refuses-tables-without-keys` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31031](https://github.com/prisma/orm/pull/31031))
- **`disconnect` in `update()` data changed in three ways.** On a relation whose foreign key is required, `r.disconnect()` is now a type error and is refused with `ORM.OPERATION_UNSUPPORTED` (`meta.reason: 'required-foreign-key'`) before any statement runs; use `connect` to another row, or delete. On a many-to-one relation, `r.disconnect(criteria)` now unlinks only when the linked row matches the criteria; it used to ignore them. `r.disconnect([])` now disconnects nothing; it used to act as `r.disconnect()`. See `disconnect-on-required-relation-refused`, `to-one-disconnect-criteria-applied` and `disconnect-empty-criteria-disconnects-nothing` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31072](https://github.com/prisma/orm/pull/31072), [#31095](https://github.com/prisma/orm/pull/31095))
- **A nested create on a polymorphic model names its variant.** In a relation callback whose target is a polymorphic base model, `r.create(data)` no longer compiles. Write `r.variant(value).create(data)` and drop the discriminator field from the data. `create()` on a variant stored in its own table, without the `returning` capability, now names `create()` in its `ORM.CAPABILITY_MISSING` error, not `createAll()`. See `nested-create-on-polymorphic-target-needs-variant` and `variant-create-without-returning-names-create` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31029](https://github.com/prisma/orm/pull/31029))

  Before:

  ```ts
  await db.orm.public.Project.where({ id: 1 }).update({
    tasks: (tasks) => tasks.create({ title: 'Crash on login', type: 'bug' }),
  });
  ```

  After:

  ```ts
  await db.orm.public.Project.where({ id: 1 }).update({
    tasks: (tasks) => tasks.variant('bug').create({ title: 'Crash on login' }),
  });
  ```

- **Inside a transaction, other work on `tx` is refused while an ORM write of several statements runs.** Such a write, for example a create with a nested relation, now runs in a savepoint. Work sent on the same `tx` while it runs, such as a second call in `Promise.all`, rejects with `RUNTIME.TRANSACTION_SUSPENDED`. Await the write before sending the other work. In `Promise.all`, the callback throws while the write still runs, so `db.transaction` rejects with `RUNTIME.TRANSACTION_ROLLBACK_FAILED`, with the `RUNTIME.TRANSACTION_SUSPENDED` error as `cause`; nothing the transaction wrote is kept, and the connection is closed, not returned to the pool. When such a write hits an error that ends the whole transaction, such as a deadlock on MySQL or MariaDB, the write itself now rejects with `RUNTIME.TRANSACTION_ROLLBACK_FAILED` and carries the database's error as `cause`; code that retries on a deadlock reads it from there. See `orm-write-inside-transaction-suspends-tx` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31121](https://github.com/prisma/orm/pull/31121))

  Before:

  ```ts
  await db.transaction(async (tx) => {
    await Promise.all([
      tx.orm.public.Post.create({ title, author: (author) => author.create(user) }),
      tx.execute(plan),
    ]);
  });
  ```

  After:

  ```ts
  await db.transaction(async (tx) => {
    await tx.orm.public.Post.create({ title, author: (author) => author.create(user) });
    await tx.execute(plan);
  });
  ```

- **`update()` data refuses a foreign key together with a callback on its relation.** Data that sets a foreign key the record holds, such as `authorId`, and also has a callback on that relation, such as `author`, is refused with `ORM.ARGUMENT_INVALID` (`meta.problem: 'foreign-key-with-relation-mutation'`) before any statement runs. It used to run, and a `create`, `connect` or `disconnect` callback overwrote the foreign key. Keep one of the two, or make two calls. See `foreign-key-with-relation-callback-refused` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31100](https://github.com/prisma/orm/pull/31100))
- **`__proto__` is refused as a name, and a JSON default with a `__proto__` key changes the storage hash.** A contract now refuses a namespace, model, table, column, field, enum, value object, collection or root named `__proto__` with `CONTRACT.NAME_UNUSABLE_AS_KEY` (`PSL_STORED_NAME_UNSUPPORTED` in a MongoDB schema); before, the entry was dropped or the contract came out wrong. Exceptions: in a MongoDB PSL contract, an enum named `__proto__` is not refused but left out of the contract without an error, together with every field typed by it; and a MongoDB contract does not refuse a relation, a composite type member, a field stored under another name, or a Prisma 6 field with no `@map`, which is left out of the contract or of the rows the client reads. Choose another name. A SQL builder `select` alias `__proto__` is refused with `RUNTIME.AST_INVALID`. A JSON column default that has a `__proto__` key now keeps that key in `contract.json`; re-emit, then plan and apply a migration. See `sql-proto-names-refused`, `mongo-proto-names-refused` and `json-default-proto-key-kept` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31148](https://github.com/prisma/orm/pull/31148), [#31173](https://github.com/prisma/orm/pull/31173))
- **Update data cannot set the discriminator of a polymorphic model.** Setting it is now a type error, and it is refused with `ORM.FIELD_IMMUTABLE`. Before, it changed only the base table and left the variant's rows inconsistent. Remove the discriminator from update data; to move a row to another variant, delete it and create it as that variant. See `update-data-refuses-discriminator` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31068](https://github.com/prisma/orm/pull/31068))
- **`prisma db migrate` advances the `db` ref by default.** After a successful apply, `db migrate` now moves the `db` ref (`migrations/app/refs/db.json`) to the contract the database is at, as `db init` and `db update` do, so the next `migration plan` starts from what was applied. It does so when the connection comes from `prisma.config.ts` and the CLI does not detect CI. With `--db <url>` or in CI it advances nothing, and in CI it says so with `MIGRATION.REF_NOT_ADVANCED_IN_CI`. A deploy that runs `db migrate` from the config outside a CI runner, such as a container entrypoint or a release command, now rewrites that tracked file: pass the new `--no-advance-ref`, or `--db`. Remove `--advance-ref db` from development commands that read the connection from the config. A ref that cannot be written is now the warning `MIGRATION.REF_NOT_WRITTEN` and the command exits 0; it used to fail the command after the migrations had applied. Passing `--advance-ref` and `--no-advance-ref` together is refused with `CLI.ADVANCE_REF_ARG_CONFLICT`. See `db-migrate-advances-db-ref` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31169](https://github.com/prisma/orm/pull/31169))

  Before:

  ```bash
  prisma db migrate --advance-ref db
  ```

  After:

  ```bash
  prisma db migrate
  ```

- **The CLI engine is `@prisma/cli-engine` 0.10.4, and its consent error has one fixed first line.** `@prisma/orm-toolchain` now requires exactly `0.10.4`, up from `0.10.0`; a project that declares `@prisma/cli-engine` itself moves to `0.10.4`. When a command stops because it needs consent it cannot ask for, the first line of `CLI.CONSENT_REQUIRED` is now `This command requires explicit consent, but it was not provided.`, or, under `--yes`, `This command requires explicit consent for which --yes is not sufficient.` It no longer names the subject or quotes the question. The suggested commands, `meta`, the code and the exit code are unchanged, and so is the `why` line of a refused migration or update; the error that `--confirm` answers gains a `why` line that holds the question. A script or test that matched the old first line reads the error's `code`, `why` and `meta` instead. See `engine-pin-moves-to-0-10-4` and `consent-required-summary-is-one-fixed-sentence` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31179](https://github.com/prisma/orm/pull/31179))

  Before:

  ```text
  ✘ [CLI.CONSENT_REQUIRED] "Shop.legacy" needs a statement, and the session is not interactive.
  ```

  After:

  ```text
  ✘ [CLI.CONSENT_REQUIRED] This command requires explicit consent, but it was not provided.
  ```

- **MongoDB plans now ask about, and rewrite, changes inside documents.** A field a value object or embedded model loses, an enum stored value that is removed, and a variant that is removed or whose discriminator value changes are now questions, answered with `--rename`, `--delete` or `--convert`. A script that runs with `--yes` and no statements fails with `CLI.CONSENT_REQUIRED`; add the statements it lists. A new required field inside a value object or embedded model is filled with a temporary value unless `--backfill` names it. See `mongo-nested-removals-are-asked`, `mongo-nested-statements-are-planned` and `mongo-nested-required-field-gets-temporary-value` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31061](https://github.com/prisma/orm/pull/31061))
- **The control API's `migrate` takes the target ref whole.** `MigrateOptions` no longer takes `refHash`, `refInvariants` and `refName`; pass `target: { kind: 'ref', ref: { name, ...entry } }` or `target: { kind: 'hash', hash }`. `DbSignOptions` requires `invocation`. CLI users are not affected. See `migrate-options-ref`, `db-sign-invocation` and `permit-policy-change` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#30926](https://github.com/prisma/orm/pull/30926))
- **Extension authors: migration runners record database policies, and families name access changes.** A target's migration runner writes `databasePolicies` into the marker and checks the policies it was given under its lock. `ControlFamilyInstance` and `SqlControlTargetDescriptor` gain a required `accessChangesOf(operations)`, and `planMigration` and `resolveRecordedPath` take it too; a target with no operation that changes access returns `[]`. See `runner-records-database-policies`, `control-family-access-changes-of` and `aggregate-planner-access-changes-of` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#30926](https://github.com/prisma/orm/pull/30926), [#31087](https://github.com/prisma/orm/pull/31087))
- **Extension authors: transaction contexts have `transaction`, and an activity handle's transaction takes a callback and is always there.** `TransactionContext`, `PostgresTransactionContext`, `MysqlTransactionContext`, `SqliteTransactionContext` and `SupabaseTransactionContext` have a required `transaction(fn)` member, so a context an extension builds by hand needs one. `TransactionSettlementState` gains `closed` and `abandon()`. An activity handle's `transaction(fn, options)` now runs `fn` through `withTransaction` instead of returning a transaction to commit; `SqlRuntimeBase.ownTransaction` is removed; and `rollback()` after a commit rejects with `RUNTIME.TRANSACTION_CLOSED`. An `ActivityHandle` always has `transaction(fn, options)` and a new `inTransaction()` member, so a handle built by hand needs both, and `ActivityRoute.transaction` is never `undefined`. See `transaction-context-has-transaction`, `postgres-transaction-context-has-transaction`, `transaction-settlement-state-has-closed-and-abandon`, `facade-transaction-contexts-have-transaction`, `supabase-transaction-context-has-transaction`, `activity-handle-transaction-takes-callback`, `sql-runtime-base-own-transaction-removed`, `orm-runtime-queryable-transaction-removed`, `rollback-after-commit-rejects`, `activity-handle-transaction-and-in-transaction-required` and `activity-route-transaction-always-defined` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31073](https://github.com/prisma/orm/pull/31073), [#31106](https://github.com/prisma/orm/pull/31106), [#31120](https://github.com/prisma/orm/pull/31120), [#31121](https://github.com/prisma/orm/pull/31121))
- **Extension authors: the relation mutator types take `Writes` and `DeleteDisabled`.** The boolean type parameter `FilteredWritesDisabled` of `RelationMutator`, from `@prisma/orm-family-sql/orm-client`, is replaced by `Writes extends 'many' | 'one' | 'none'`, and the type gains the parameters `NsId`, `ConflictActions` and `DeleteDisabled`. `VariantRelationMutator` is new and takes the same parameters. Code that passes the argument replaces `false` with `'many'`, and `true` with `'one'` or `'none'`. See `relation-mutator-writes-parameter` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31096](https://github.com/prisma/orm/pull/31096), [#31100](https://github.com/prisma/orm/pull/31100))
- **Extension authors: MongoDB ORM collections can be prepared.** A hand-written `MongoCollection` needs a `prepared` member, and its `limit` and `offset` take a placeholder. `MongoPrepareMember` moved to `@prisma/orm-mongo/runtime` and takes the contract. `MongoWhereFilter` values can be placeholders, and `compileMongoQuery` takes no type argument. See `mongo-collection-has-prepared`, `mongo-prepare-member-moved`, `mongo-where-filter-takes-placeholders` and `compile-mongo-query-has-no-row-type` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31054](https://github.com/prisma/orm/pull/31054))

## Features

- A database can record a change policy and a data protection policy. A ref file declares them under `policies`: `change` lists `migrate` (`db migrate`), `reconcile` (`db update`, `db sign`) or both, and `dataProtection` sets `dataLoss` and `accessWidening` to `…-forbidden`, `…-with-consent` or `…-permitted`. `db migrate --to <ref>` and `db update --to <ref>` refuse a ref whose policies differ from the database's with `MIGRATION.POLICY_MISMATCH`, unless `--permit-policy-change` consents to writing them. A command the change policy does not allow fails with `MIGRATION.CHANGE_POLICY_FORBIDS`. A database with no recorded policy behaves as before. ([#30926](https://github.com/prisma/orm/pull/30926))
- Data protection is enforced. Where a setting is `forbidden`, `db update` and `db migrate` refuse an operation that loses data, or one that the target counts as changing who can read or write data, with `MIGRATION.DATA_PROTECTION_FORBIDS`, before anything runs; `--delete`, `--allow` and a typed answer cannot permit it, and `--rename` still applies. `migration plan --to <ref>` refuses to write a migration the ref's policy forbids. Where a setting is `permitted`, `db update` asks nothing about it. The refusal's advice names the policy that refused, says how to plan the change again without losing data, and tells you not to edit an extension's migrations. On PostgreSQL, only two operations count as access changes: disabling row-level security, and dropping a row-level-security policy. Creating a policy does not count, even a permissive one that grants access. Nor does a policy that the same plan or migration drops and creates again, under the same name or generated-name prefix, whatever its new roles, command, `USING`, `WITH CHECK` or permissive setting say, so a replacement that widens access is not refused. A `rawSql` operation is not read either, so SQL in a hand-written migration that disables row-level security or drops a policy is not refused. SQLite, MySQL, MariaDB and MongoDB count no operation as an access change, so `accessWidening: access-widening-forbidden` refuses nothing on them. ([#31087](https://github.com/prisma/orm/pull/31087), [#31131](https://github.com/prisma/orm/pull/31131))
- MariaDB has a client: `mariadb()` from `@prisma/orm-mariadb/runtime` runs ORM reads and writes, takes every option `mysql()` takes, and accepts `mariadb://` and `mysql://` URLs. `@prisma/orm-mariadb/contract-builder` writes MariaDB contracts in TypeScript. On a database that cannot run the ORM's one-query include, such as MariaDB, the ORM loads each include with one query per relation. ([#31058](https://github.com/prisma/orm/pull/31058), [#31082](https://github.com/prisma/orm/pull/31082), [#31091](https://github.com/prisma/orm/pull/31091))
- The ORM's aggregates, `count`, `sum`, `avg`, `min` and `max`, run on MySQL and MariaDB in `aggregate()`, `groupBy()`, `combine()` and scalar includes. ([#31082](https://github.com/prisma/orm/pull/31082))
- `Int`, `BigInt`, `Float`, `Decimal`, `String`, `Boolean`, `Bytes` and `Json` are convenience types on PostgreSQL, MongoDB, SQLite, MySQL and MariaDB. Each chooses one explicit type, and takes options such as `BigInt(as: number)` and `String(storage: text)`. MySQL and MariaDB gain `Float`, `Decimal`, `Boolean`, `Bytes` and `Json`; SQLite gains `Boolean`; MongoDB gains `BigInt`, `Decimal` and `Bytes`. A SQLite `BigInt` field now reads the full 64-bit range. ([#31067](https://github.com/prisma/orm/pull/31067), [#31086](https://github.com/prisma/orm/pull/31086), [#31109](https://github.com/prisma/orm/pull/31109))
- On PostgreSQL, `Json(storage: jsonb)` gives a `jsonb` column; `Json` still gives `json`. `contract infer` and `contract print` write a `jsonb` column as `Json(storage: jsonb)`. ([#31065](https://github.com/prisma/orm/pull/31065))
- SQL clients run nested transactions. Inside `db.transaction(callback)`, `tx.transaction(callback)` runs in a savepoint, to any depth, on PostgreSQL, MySQL, MariaDB, SQLite and Supabase. When the inner callback throws, only its work is rolled back and `tx` stays usable, unless the error ended the whole transaction, as a deadlock does on MySQL and MariaDB; then `tx.transaction(...)` rejects with `RUNTIME.TRANSACTION_ROLLBACK_FAILED`, with the callback's error as `cause`, and `tx` refuses further statements with `RUNTIME.TRANSACTION_CLOSED`. The inner callback receives the same kind of `tx`, with `orm`, `sql` and the other members. While it runs, the outer `tx` refuses statements with `RUNTIME.TRANSACTION_SUSPENDED`. ([#31053](https://github.com/prisma/orm/pull/31053), [#31106](https://github.com/prisma/orm/pull/31106), [#31120](https://github.com/prisma/orm/pull/31120))
- A nested `create` takes `{ onConflict, conflictOn? }`. `onConflict: 'connect'` inserts a row that does not collide and links an existing one that does, on every relation layout. `onConflict: 'skip'` leaves a colliding row as it is, on one-to-many relations. ([#31031](https://github.com/prisma/orm/pull/31031), [#31070](https://github.com/prisma/orm/pull/31070))
- A relation callback can act on one variant of a polymorphic model: `r.variant(value)` has `create`, `connect`, `disconnect`, `where`, `updateAll` and `deleteAll`, each limited to rows of that variant. `create` writes a complete row, including a variant stored in its own table. ([#31029](https://github.com/prisma/orm/pull/31029), [#31034](https://github.com/prisma/orm/pull/31034), [#31095](https://github.com/prisma/orm/pull/31095))
- A relation callback in `update()` data can update or delete one related row. On a to-many relation, `r.where(filter).update(data)` and `r.where(filter).delete()` change the first related row the filter matches. On a to-one relation, `r.update(data)` and `r.delete()` change the linked row, narrowed by `where()` if given. When no related row matches, nothing changes. `delete` is refused on a relation whose foreign key, held by the record, is required. ([#31096](https://github.com/prisma/orm/pull/31096), [#31100](https://github.com/prisma/orm/pull/31100))
- An ORM write of several statements inside `db.transaction(callback)` is atomic: it runs in a savepoint, so a write that fails leaves none of its rows, and on PostgreSQL it no longer aborts the transaction. ([#31121](https://github.com/prisma/orm/pull/31121))
- `poolOptions.max` sets the most connections the pool of `postgres()` and `supabase()` opens; the default stays 10. Set `max: 1` behind a server-side pooler, such as a pooled Prisma Postgres URL. ([#31138](https://github.com/prisma/orm/pull/31138))
- The control API's `DbUpdateSuccess` has `migrationPlan`: the `--from` and `--to` of a `migration plan` that moves the database to the run's target. Its types, `MigrationPlanArguments`, `MigrationPlanArgument` and `MigrationPlanTargetArgument`, are exported, and `databaseStorageHash` is deprecated in its favour. `DbUpdateOptions` takes an optional `emittedContractHash`. ([#31174](https://github.com/prisma/orm/pull/31174))
- A MongoDB ORM read can be prepared once and run many times: the `db.prepare` callback can return `db.orm.<collection>…prepared.all()`, `.first()` or `.firstOrThrow()`, with placeholders in `where`, `limit` and `offset`. ([#31054](https://github.com/prisma/orm/pull/31054))
- A pgvector column can hold vectors of any length: `pgvector.Vector` in PSL, or `vector()` in TypeScript, is PostgreSQL's `vector` type without a dimension, read as `number[]`. ([#30664](https://github.com/prisma/orm/pull/30664))
- `prisma orm init` installs the target package first and writes the project from that package's `init` entrypoint, so the files come from the version you install. The files it writes are unchanged. It reports `CLI.INIT_TARGET_PACKAGE_NOT_INSTALLED`, `CLI.INIT_CONTRIBUTION_UNAVAILABLE` and `CLI.INIT_AUTHORING_UNSUPPORTED` when a package cannot set up a project. Extension authors: a package that adds a target can export an `init` entrypoint typed `InitContribution` from `@prisma/orm-toolchain/cli/init-contribution`; see `target-package-exports-an-init-contribution` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31093](https://github.com/prisma/orm/pull/31093))
- `prisma orm init --target` takes the name of any target package that exports an `init` entrypoint and lists the `prisma-orm-extension` keyword, beside the short names `postgres` and `mongodb`. `--target @prisma/orm-sqlite` and `--target @prisma/orm-mysql` set up SQLite and MySQL projects, and the picker has an entry for another package. The `--json` result gains `package`, and its `target` is the package name for a package with no short name; a script that accepts only `postgres` and `mongodb` there needs a change. See `init-target-takes-a-package-name` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/) and `init-reaches-a-target-package-by-name` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.25/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.24-to-8.0.0-rc.25/). ([#31128](https://github.com/prisma/orm/pull/31128))
- A target package built outside this repository can emit a contract whose `contract.d.ts` compiles, because generated files import from the module the target package names. ([#31078](https://github.com/prisma/orm/pull/31078))
- PSL accepts `/* … */` block comments, as Prisma 6 and 7 do. ([#30795](https://github.com/prisma/orm/pull/30795))
- `MutationUpdateInput`, the type `update()` takes, is exported from the `orm-client` entry, such as `@prisma/orm-postgres/orm-client`, as the docs say. ([#30611](https://github.com/prisma/orm/pull/30611))

## Fixes

- A pooled Prisma Postgres URL connects. ([#31081](https://github.com/prisma/orm/pull/31081))
- With `poolOptions: { max: 1 }`, a transaction and a query sent together as a client's first calls no longer fail with `CONTRACT.MARKER_READ_FAILED` after 20 seconds, and a Supabase client on such a pool can run queries as a signed-in user. ([#31146](https://github.com/prisma/orm/pull/31146))
- A PostgreSQL or MySQL URL that leaves the user or the host blank, such as `postgres://:password@localhost/db`, connects with the driver's default for the blank part. ([#31066](https://github.com/prisma/orm/pull/31066))
- Names that every JavaScript object inherits, such as `constructor`, `toString` and `valueOf`, work as namespace, model, table, column and field names in contracts, the ORM client, the SQL builder, `contract infer` and migration planning. ([#31148](https://github.com/prisma/orm/pull/31148), [#31173](https://github.com/prisma/orm/pull/31173))
- A statement started inside a transaction that has not reached the database when the transaction commits or rolls back is refused with `RUNTIME.TRANSACTION_CLOSED`. Before, it could run on its own after the `ROLLBACK` and be committed. ([#30880](https://github.com/prisma/orm/pull/30880))
- A model whose primary key is also a foreign key to its parent can have an optional one-to-one relation to a child that does the same. `contract emit` used to fail with `CONTRACT.VALIDATION_FAILED`. ([#30710](https://github.com/prisma/orm/pull/30710))
- Tables in an unbound PostgreSQL namespace are found through `search_path` again, instead of being queried as `"__unbound__"."<table>"`. ([#30723](https://github.com/prisma/orm/pull/30723))
- In the SQL builder, a column of the outer query used inside a subquery refers to the outer table, not to the inner table with the same column name. ([#30727](https://github.com/prisma/orm/pull/30727))
- `include` works on a model with more than 50 columns on PostgreSQL, and more than 63 on older SQLite builds. ([#30796](https://github.com/prisma/orm/pull/30796))
- On a collection such as `db.orm.auth.User`, `select`, `distinct`, `distinctOn`, `cursor`, `whereUnique` and `conflictOn` use the fields of that namespace's model when another namespace has a model with the same name. ([#30810](https://github.com/prisma/orm/pull/30810))
- `ilike` and `fullTextMatches` in the SQL builder accept a nullable text column. ([#30598](https://github.com/prisma/orm/pull/30598))
- The MongoDB ORM offers `inc` and `mul` on nullable number fields. ([#30522](https://github.com/prisma/orm/pull/30522))
- A `Date` created in another JavaScript realm, such as a Jest test file, is accepted wherever a value is written. On MongoDB it used to be written as `{}`. ([#30809](https://github.com/prisma/orm/pull/30809))
- A column reference passed to `returnsRow()` in a raw query keeps its codec parameters and array type, so such columns decode correctly. ([#30973](https://github.com/prisma/orm/pull/30973))
- A `where` with tens of thousands of `in` values or `or` branches is built in milliseconds instead of seconds. ([#30870](https://github.com/prisma/orm/pull/30870))
- The SQL runtime computes a statement's fingerprint only when `telemetry()` is read, instead of after every statement. ([#30949](https://github.com/prisma/orm/pull/30949))
- Contract globs such as `./schema/*.prisma` work on Windows. ([#30872](https://github.com/prisma/orm/pull/30872))
- On MySQL, an ORM update or delete whose filter reads the table it writes now fails with `RUNTIME.AST_UNSUPPORTED` and says what to do, instead of the server's error 1093; code that matched error 1093 matches `RUNTIME.AST_UNSUPPORTED`. A contract file whose export is not a contract fails with `CONTRACT.EXPORT_INVALID`, naming the file, instead of crashing. ([#31091](https://github.com/prisma/orm/pull/31091))
- Most `prisma migration plan` commands that the CLI prints now work. Errors, `migration status`, and the advice of `db update`, `db init`, `db sign` and `db migrate` now print the `--from` and `--to` the plan needs for where the database is, and repeat the flags you gave, such as `--config` and `--permit-policy-change`. Before, many of these commands failed with `MIGRATION.PLAN_ORIGIN_UNKNOWN` in a project with no `db` ref, or planned to the emitted contract when you had named a ref. When migrations on disk already lead the database to the target, or the database has not applied all of them and the advice is about one change such as a rename, the message says to apply them first with `db migrate --to <contract>`. When no plan can work, for example when the database's marker names a contract no migration produces, the message gives the reason and prints no command. Advice written by the SQL and MongoDB planners, such as how to fill a new required field, can still leave out `--from`; use the `--from` that `migration status` prints. ([#31130](https://github.com/prisma/orm/pull/31130), [#31174](https://github.com/prisma/orm/pull/31174))
- `prisma orm init` no longer runs a failed pnpm install again with npm; it reports `CLI.INIT_INSTALL_FAILED`. ([#31079](https://github.com/prisma/orm/pull/31079))
- The `prisma-8` skill names published `@prisma/orm-*` packages instead of names that only resolve inside this repository, and no longer mentions packages and features that do not exist. ([#31083](https://github.com/prisma/orm/pull/31083))

## Known problems

None of these problems is new in this release, and none is fixed in it.

- Inside `db.transaction(async (tx) => ...)`, send every query through `tx`. On a PostgreSQL client with a single connection (a connection from `postgresServerless().connect()`, or `postgres()` given one `pg.Client`), a query sent through `db` while the transaction is open runs inside that transaction, and some calls, such as an `update()` of one row, wait and never finish. On a client with `poolOptions: { max: 1 }`, a query through `db` waits for the transaction's connection and fails after `connectionTimeoutMillis`, 20 seconds by default. A client whose pool has more than one connection runs the query outside the transaction.
- A PostgreSQL database whose `prisma_contract.ledger` table was created by a release from before June 2026 lacks the `space`, `migration_name` and `migration_hash` columns that `db migrate` writes. Nothing adds them, so `db migrate` fails on such a database.
- On PostgreSQL and SQLite, a `deleteAll()` that returns its rows sends a `SELECT` and then the `DELETE`, and returns the rows the `SELECT` read, when its collection has two or more filters (each `where()`, `whereUnique()`, `variant()` and method from `using` adds one), is a variant stored in its own table, or is a polymorphic base model with such a variant. Before 8.0.0-rc.24 these sent one `DELETE … RETURNING`; a `deleteAll()` with `.include(...)` has always read its rows first. On PostgreSQL, a row that another connection changes between the two statements so that it no longer matches is returned although it was not deleted. No row is deleted that does not match. It came with 8.0.0-rc.24. Until a release fixes it, only `deleteAndCount()` avoids it in every case; for a model without such a variant and a call without `.include(...)`, one `where()` call with all the conditions also does.

## New contributors

- [@veksa](https://github.com/veksa) made their first contribution in [#29947](https://github.com/prisma/orm/pull/29947)
- [@AbhilashG12](https://github.com/AbhilashG12) made their first contribution in [#30227](https://github.com/prisma/orm/pull/30227)
- [@sarankumar1325](https://github.com/sarankumar1325) made their first contribution in [#30872](https://github.com/prisma/orm/pull/30872)
- [@s-ueno](https://github.com/s-ueno) made their first contribution in [#30880](https://github.com/prisma/orm/pull/30880)
- [@dennishavermans](https://github.com/dennishavermans) made their first contribution in [#30196](https://github.com/prisma/orm/pull/30196)
- [@abd1rahmane](https://github.com/abd1rahmane) made their first contribution in [#31009](https://github.com/prisma/orm/pull/31009)
- [@praveen-kumary](https://github.com/praveen-kumary) made their first contribution in [#30949](https://github.com/prisma/orm/pull/30949)
- [@hassanabrar202](https://github.com/hassanabrar202) made their first contribution in [#31019](https://github.com/prisma/orm/pull/31019)
- [@xgauravyaduvanshii](https://github.com/xgauravyaduvanshii) made their first contribution in [#31060](https://github.com/prisma/orm/pull/31060)
- [@ninglinLiu](https://github.com/ninglinLiu) made their first contribution in [#30981](https://github.com/prisma/orm/pull/30981)
- [@SudeepGowda55](https://github.com/SudeepGowda55) made their first contribution in [#31040](https://github.com/prisma/orm/pull/31040)
- [@Lqm1](https://github.com/Lqm1) made their first contribution in [#30723](https://github.com/prisma/orm/pull/30723)
- [@wh1teee](https://github.com/wh1teee) made their first contribution in [#30973](https://github.com/prisma/orm/pull/30973)
- [@okxint](https://github.com/okxint) made their first contribution in [#30727](https://github.com/prisma/orm/pull/30727)
- [@AboEl3iz](https://github.com/AboEl3iz) made their first contribution in [#30202](https://github.com/prisma/orm/pull/30202)
- [@ryangarber](https://github.com/ryangarber) made their first contribution in [#30664](https://github.com/prisma/orm/pull/30664)
- [@kpostekk](https://github.com/kpostekk) made their first contribution in [#30710](https://github.com/prisma/orm/pull/30710)
- [@zonglinc00-debug](https://github.com/zonglinc00-debug) made their first contribution in [#31066](https://github.com/prisma/orm/pull/31066)

## v8.0.0-rc.24

MongoDB gets the convenience date and time types, and `Date` becomes a calendar date. A MongoDB TypeScript contract names a field's type with `type.X()`, as PSL does, and MongoDB clients can prepare a query. MongoDB plans check documents before a validator change and ask about type changes that can lose values. SQL clients take transaction isolation levels and callback timeouts. The CLI manages MariaDB, and answers Prisma 7 commands such as `prisma migrate dev` with what to run instead. Nested `create()` and `update()` gain arrays of operations and filtered `updateAll` and `deleteAll`, and `db.raw.sql` embeds builder queries.

The upgrade recipes for this hop: the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.24/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.23-to-8.0.0-rc.24/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.24/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.23-to-8.0.0-rc.24/). Each breaking change below names the change ids to look for in them. The app recipe opens with the order to do the steps in. After upgrading, run `prisma contract emit` once, so a contract that an extension such as Supabase stamps with its version matches the installed package (`contract-artifacts-restamp` in the app recipe).

## Breaking changes

- **On MongoDB, `Date` is a calendar date.** `Date` is now stored as a BSON date at midnight UTC and read as a string such as `"2024-02-29"`. `DateTime` is what `Date` was: an instant read as a JavaScript `Date`. `DateTime(as: temporal)`, `Time` and `Duration` are new. Rewrite `Date` to `DateTime` in MongoDB schemas with the script the app recipe ships; the contract does not change. A field you miss still compiles, but `@onCreate(now())` on it then writes today's date at midnight UTC and loses the time. `temporal-polyfill` is now a required peer dependency of `@prisma/orm-mongo` and `@prisma/orm-target-mongo`; a project that installs with Yarn, or with npm and `legacy-peer-deps`, adds it to its dependencies. See `mongo-date-is-a-calendar-date`, `temporal-polyfill-is-a-peer-dependency-of-mongo` and `temporal-polyfill-with-legacy-peer-deps` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.24/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.23-to-8.0.0-rc.24/). ([#30989](https://github.com/prisma/orm/pull/30989))

  Before:

  ```prisma
  model Order {
    id     ObjectId @id @map("_id")
    paidAt Date
  }
  ```

  After:

  ```prisma
  model Order {
    id     ObjectId @id @map("_id")
    paidAt DateTime
  }
  ```

- **A MongoDB TypeScript contract names a field's type with `type.X()`.** `field.objectId()`, `field.string()`, `field.date()`, `field.vector()`, `field.scalar(codecId)` and the other MongoDB field helpers are removed. Write `field.scalar(type.X())`, where `type` comes from the `defineContract` callback, as PSL names the type. The app recipe ships a script that rewrites them; the contract does not change. MongoDB PSL gains `Vector` and `Vector(length)`, and a type that takes no arguments, written with one, such as `String(5)`, is now refused. Extension authors whose extension has its own MongoDB codec add a type constructor under `authoring.type`. See `mongo-fields-take-a-type` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.24/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.23-to-8.0.0-rc.24/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.24/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.23-to-8.0.0-rc.24/). ([#30959](https://github.com/prisma/orm/pull/30959))

  Before:

  ```ts
  fields: {
    _id: field.objectId(),
    embedding: field.vector({ typeParams: { length: 3 } }),
    raw: field.scalar('mongo/bson@1'),
  }
  ```

  After:

  ```ts
  fields: {
    _id: field.scalar(type.ObjectId()),
    embedding: field.scalar(type.Vector(3)),
    raw: field.scalar(type.Bson()),
  }
  ```

- **MongoDB plans rewrite the documents a schema change touches.** A validator change that `migration plan` or `db update` writes now checks every document first, and the apply stops with `MIGRATION.PRECHECK_FAILED` while a document does not fit the new validator. A field type change that can lose values is now a question, answered with `--convert` or `--delete`, as on SQL. A new required field is filled with a temporary value in the documents that lack it, unless `--backfill` names it. Existing `migration.ts` files are unchanged. See `mongo-validator-change-checks-documents`, `mongo-type-change-is-asked` and `mongo-new-required-field-gets-temporary-value` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.24/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.23-to-8.0.0-rc.24/). ([#30970](https://github.com/prisma/orm/pull/30970))
- **MySQL no longer sets every session to READ COMMITTED.** A callback transaction with no isolation level now uses the server or session default. If your code relied on READ COMMITTED, pass `transactionOptions: { isolationLevel: 'ReadCommitted' }` to the MySQL client, or pass it to `transaction(callback, options)`. Transactions the ORM opens for its own writes still use READ COMMITTED. Extension authors forward the isolation options through their SQL transaction wrappers. See `mysql-explicit-isolation-default` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.24/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.23-to-8.0.0-rc.24/) and `forward-sql-transaction-options` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.24/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.23-to-8.0.0-rc.24/). ([#30990](https://github.com/prisma/orm/pull/30990))
- **`@prisma/orm-postgres/migration` no longer exports the free functions `createExtension` and `dataTransform`.** Neither could be called correctly from a `migration.ts`. Call the methods on the migration class instead: `this.createExtension({ extension: 'btree_gist' })` and `this.dataTransform(endContract, name, { check, run })`. The migration's `ops.json` does not change. See `create-extension-not-exported` and `data-transform-not-exported` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.24/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.23-to-8.0.0-rc.24/). ([#30988](https://github.com/prisma/orm/pull/30988))
- **Prisma 7 commands fail with `CLI.V7_COMMAND`.** `prisma generate`, `validate`, `format`, `studio`, `db pull`, `db push`, `db seed`, `db execute` and the six `prisma migrate` commands now fail with `CLI.V7_COMMAND` instead of `CLI.COMMAND_MOVED`, still with exit code 2. The error names the Prisma 8 commands to run instead, or links the CLI docs when Prisma 8 has none, and says how to install Prisma 7's CLI as `@prisma/prisma7` to keep running the old command. The toolchain now requires `@prisma/cli-engine@0.10.0`; a project that depends on it itself moves to `0.10.0`. See `prisma-7-commands-answer-v7-command` and `engine-pin-moves-to-0-10-0` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.24/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.23-to-8.0.0-rc.24/). ([#31027](https://github.com/prisma/orm/pull/31027))
- **The CLI's `--json` output lists planner warnings under `plannerWarnings`.** `db update --json` and `db init --json` list the planner's warnings under `plannerWarnings` instead of `warnings`, as `migration plan --json` does. See `planner-warnings-json-field` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.24/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.23-to-8.0.0-rc.24/). ([#30970](https://github.com/prisma/orm/pull/30970))
- **Raw SQL parts can hold a statement.** The `parts` of `RawExpr` and `RawQueryAst` can now hold a `SelectAst`, `InsertAst`, `UpdateAst` or `DeleteAst`. Code that walks `parts` and treats every non-string part as an expression must handle the four statement kinds. See `raw-parts-hold-statement-asts` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.24/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.23-to-8.0.0-rc.24/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.24/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.23-to-8.0.0-rc.24/). ([#30991](https://github.com/prisma/orm/pull/30991))
- **PostgreSQL: a statement on a `pg` client that lost its connection is refused.** A statement on a pooled connection, on a held connection, and in a transaction or savepoint, including its `BEGIN`, `COMMIT`, `ROLLBACK` and savepoint statements, and before each later step of a cursor, now rejects with `DRIVER.NOT_CONNECTED` and the message "Postgres connection is no longer usable." when its `pg` client lost its connection: the client emitted `error` or `end` after the driver first used it, a driver gave up on it, or `pg` marks it ended or broken. Before, the statement was sent to the client. On a driver given one `pg.Client` that has already lost its connection, a query, and the start of a transaction or held connection, were already refused at 8.0.0-rc.23 with "Postgres connection lost or closed. Create a new client to reconnect.", and still are; the new message comes on a connection or transaction taken before the loss. The driver keeps this state for the client object, so code that recovers a lost connection by patching the same `pg` client, for example by replacing its `query` method, stops working: release the client and take a new one from the pool, or create a new `pg.Client`. ([#31012](https://github.com/prisma/orm/pull/31012))
- **Extension authors: runtime transactions carry an `AbortSignal`.** Runtime connection and activity wrappers take `RuntimeTransactionOptions` and forward them unchanged, and every hand-written `RuntimeTransaction`, test doubles included, exposes a `signal`. See `runtime-transaction-signal` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.24/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.23-to-8.0.0-rc.24/). ([#31012](https://github.com/prisma/orm/pull/31012))
- **Extension authors: `MongoRuntime` and `MongoClient` have `prepare`.** An object typed as either, such as a test double, needs a `prepare` method, and `MongoLimitStage.limit`, `MongoSkipStage.skip` and `MongoValue` can hold a prepared-statement placeholder. See `mongo-runtime-has-prepare` and `mongo-limit-skip-take-placeholders` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.24/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.23-to-8.0.0-rc.24/). ([#30967](https://github.com/prisma/orm/pull/30967))

## Features

- The CLI emits, migrates, verifies and signs against MariaDB, through the new `@prisma/orm-mariadb` package and a `mariadb` target that extends MySQL. ([#30964](https://github.com/prisma/orm/pull/30964))
- SQL clients take a transaction isolation level: set a default with the client's `transactionOptions`, or pass one to `transaction(callback, { isolationLevel })`. `IsolationLevel` is exported from each database's `/runtime` entry. ([#30990](https://github.com/prisma/orm/pull/30990))
- Callback transactions take a `timeout` in milliseconds, as a client default in `transactionOptions` or per call. There is no default timeout. A transaction that runs out of time has its connection destroyed, not returned to the pool. ([#31012](https://github.com/prisma/orm/pull/31012))
- MongoDB clients can prepare a query once and run it many times with `db.prepare(declaration, callback)`, as SQL clients can, including `$skip` and `$limit` counts. ([#30967](https://github.com/prisma/orm/pull/30967))
- `db.raw.sql` embeds a builder query, or a builder mutation after `.returning()`, as a statement, such as `INSERT INTO ... ${query} RETURNING ...`. ([#30991](https://github.com/prisma/orm/pull/30991))
- A relation callback in `create()` or `update()` can return an array of operations, applied in order. ([#31013](https://github.com/prisma/orm/pull/31013))
- Inside `update()`, a relation callback can update or delete the related rows a filter matches, with `where(...).updateAll(...)` and `where(...).deleteAll()`, on one-to-many relations ([#31014](https://github.com/prisma/orm/pull/31014)) and many-to-many relations ([#31016](https://github.com/prisma/orm/pull/31016)).
- On a database with `RETURNING`, `update()` and `delete()` whose condition names one row by its primary key or a unique constraint send the write alone, without first selecting the row's key. Results are unchanged. ([#31026](https://github.com/prisma/orm/pull/31026))
- Nested `create()` and `update()`, and every other SQL ORM write, run through one write graph on every database, so nested writes work the same with and without `RETURNING`. ([#30734](https://github.com/prisma/orm/pull/30734), [#31004](https://github.com/prisma/orm/pull/31004))
- The `contract.d.ts` that a migration snapshot stores under `migrations/snapshots/` is now written on one line, instead of about 1,400. The `contract.d.ts` your code imports is unchanged. ([#30965](https://github.com/prisma/orm/pull/30965))

## Fixes

- The `defineConfig` helpers for PostgreSQL, MongoDB, MySQL and SQLite pass `formatter` through, so `prisma contract format` uses the indent and line endings `prisma.config.ts` sets. ([#30960](https://github.com/prisma/orm/pull/30960))
- `orm init` keeps a `tsconfig.json` on `node16` or `nodenext`, and scaffolds a `db.ts` whose contract import resolves there. ([#30360](https://github.com/prisma/orm/pull/30360))
- `gt`, `lt`, `gte` and `lte` accept a nullable column to compare with. ([#30477](https://github.com/prisma/orm/pull/30477))
- `upsert`'s `update` input takes the fields of a namespaced model whose name another namespace also uses. ([#30407](https://github.com/prisma/orm/pull/30407))
- `fullTextHeadline` refuses word limits that PostgreSQL would refuse when only one of the two limits is given, with `RUNTIME.ARGUMENT_INVALID` when the query is built. ([#30415](https://github.com/prisma/orm/pull/30415))
- `db schema` on MongoDB prints a field with several BSON types as `a | b`. ([#30476](https://github.com/prisma/orm/pull/30476))
- `RUNTIME.DATE_STYLE_NOT_ISO` and `RUNTIME.LC_MONETARY_NOT_C` say whether the write was already committed. ([#30963](https://github.com/prisma/orm/pull/30963))
- The `prisma-8` skill tells agents to declare a relation's back-reference on the other model, since Prisma 8 does not derive it. ([#30483](https://github.com/prisma/orm/pull/30483))
- The rc.20 to rc.21 upgrade guides tell users to re-emit `contract.d.ts` instead of editing it ([#30987](https://github.com/prisma/orm/pull/30987)), and the rc.21 to rc.22 guide gives the fix for a `migration.ts` that calls the free `createExtension` ([#30988](https://github.com/prisma/orm/pull/30988)).

## Known problems

- On PostgreSQL and SQLite, a `deleteAll()` that returns its rows sends a `SELECT` and then the `DELETE`, and returns the rows the `SELECT` read, when its collection has two or more filters (each `where()`, `whereUnique()`, `variant()` and method from `using` adds one), is a variant stored in its own table, or is a polymorphic base model with such a variant. Before 8.0.0-rc.24 these sent one `DELETE … RETURNING`; a `deleteAll()` with `.include(...)` has always read its rows first. On PostgreSQL, a row that another connection changes between the two statements so that it no longer matches is returned although it was not deleted. No row is deleted that does not match. The problem is new in this release. Until a release fixes it, only `deleteAndCount()` avoids it in every case; for a model without such a variant and a call without `.include(...)`, one `where()` call with all the conditions also does.

## v8.0.0-rc.23

MongoDB indexes carry their names, and migrations create and drop each index by its name. On PostgreSQL, `Int`, `BigInt`, `Float`, `Decimal`, `String`, `Boolean` and `Bytes` become convenience types, and SQLite and MySQL get the convenience date and time types. The pgvector, PostGIS, ParadeDB and citext packs find their extension through the search path, so `db sign` adopts a Supabase database. MySQL gets ORM writes. `mongo()` takes extension packs, and `supabase()` takes the options `postgres()` takes. Prisma ORM no longer refuses to start when it is loaded from more than one copy.

The upgrade recipes for this hop: the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.23/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.22-to-8.0.0-rc.23/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.23/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.22-to-8.0.0-rc.23/). Each breaking change below names the change ids to look for in them. The app recipe opens with the order to do the steps in. After upgrading, run `prisma contract emit` once, so a contract that an extension such as Supabase stamps with its version matches the installed package (`contract-artifacts-restamp` in the app recipe).

## Breaking changes

- **MongoDB indexes carry their names.** Every index of a MongoDB contract records the name MongoDB stores it under, so every MongoDB contract with an index gets a new storage hash. An index written without a name is named after its keys, such as `email_1`, the name earlier releases already gave it in the database, so no database changes. Migrations create and drop each index by that name, and an operation id names the index, as in `index.users.create(email_1)`. Two indexes of one collection that would get one name, such as a unique and a sparse index on `email`, are refused; name one of them. A contract read with `prisma6Schema()` names each index as Prisma 6 did, such as `User_email_key`. Run `prisma contract emit`, run the script the app recipe ships to name the indexes of your migration snapshots, then run `prisma db sign` or plan a migration, which has no operations. Extension authors: `MongoIndex`, `MongoSchemaIndex` and their input types take a required `name`, `CreateIndexCall` and `DropIndexCall` take the index's name and options, and code that calls `buildMongoContractFromDefinition` calls `nameIndexes` first. See `mongo-contracts-record-index-names`, `mongo-unnamed-indexes-with-one-name-refused`, `mongo-prisma6-index-names` and `mongo-index-operations-by-name` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.23/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.22-to-8.0.0-rc.23/), and `mongo-index-name-required`, `mongo-index-calls-take-name` and `mongo-build-refusal-index-name-duplicate` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.23/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.22-to-8.0.0-rc.23/). ([#30952](https://github.com/prisma/orm/pull/30952))

  Before:

  ```ts
  createIndex('users', [{ field: 'email', direction: 1 }], { unique: true }),
  ```

  After:

  ```ts
  createIndex('users', [{ field: 'email', direction: 1 }], { name: 'email_1', unique: true }),
  ```

- **The Prisma 6 MongoDB reader keeps indexes as Prisma 6 wrote them.** `prisma6Schema()` no longer merges indexes. Two indexes of one model with the same fields and the same written sort are refused with `PSL.PRISMA6_MONGO_INDEX_ALREADY_EXISTS`, as Prisma 6 refuses them. A unique and a plain index on the same keys that Prisma 6 accepts are both kept, so the contract gets a new storage hash; run `prisma db sign` again. Prisma 8 PSL and TypeScript still merge identical and redundant indexes. Extension authors: the MongoDB contract builder no longer merges indexes, `BuildRefusal` has the kind `indexDuplicate` again, and `mergeRedundantIndexes` merges before building. See `mongo-prisma6-indexes-as-prisma6-reads-them` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.23/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.22-to-8.0.0-rc.23/), and `mongo-build-refusal-index-duplicate-restored` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.23/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.22-to-8.0.0-rc.23/). ([#30921](https://github.com/prisma/orm/pull/30921))

- **The pgvector, PostGIS, ParadeDB and citext packs find their extension through the search path.** Each pack declares its extension in the unbound namespace, so `db sign` and `db verify` accept the extension in any schema on the connection's search path, such as Supabase's `extensions`. A project that composes one of these packs runs `prisma contract emit`, which writes the pack's new migration, and then `prisma db migrate`, which applies it without changing the database. An application may no longer declare an extension that a composed pack declares; remove its own `extension vector {}` block or `extension('vector')` handle. Extension authors: a pack declares its Postgres extension in the unbound namespace, or the configuration is refused with `CONTRACT.PACK_CONTRIBUTION_INVALID`. See `pack-extension-found-on-search-path` and `remove-pack-extension-declaration` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.23/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.22-to-8.0.0-rc.23/), and `pack-declares-extension-unbound` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.23/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.22-to-8.0.0-rc.23/). ([#30956](https://github.com/prisma/orm/pull/30956))

- **`mongo()` and `mongoStatic()` refuse a contract whose extension packs they are not given.** They take an `extensions` option, as `postgres()` does. A MongoDB project whose `prisma.config.ts` composes extension packs passes each pack's runtime descriptor to `mongo({ extensions })` and `mongoStatic({ extensions })`; otherwise they fail with `RUNTIME.MISSING_EXTENSION_PACK`. A MongoDB `contract.json` must have `"target"`; every contract `prisma contract emit` writes has it. Extension authors: `createMongoExecutionContext` checks the contract against the stack, a MongoDB descriptor declares each codec once as a codec descriptor instead of in a `codecs()` slot, and `mongoStandardCodecs` and `buildStandardCodecRegistry` are removed. See `mongo-client-takes-extensions` and `mongo-contract-requires-target` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.23/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.22-to-8.0.0-rc.23/), and `mongo-execution-context-checks-contract-requirements`, `mongo-codecs-declared-once` and `mongo-standard-codecs-removed` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.23/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.22-to-8.0.0-rc.23/). ([#30943](https://github.com/prisma/orm/pull/30943))

  Before:

  ```ts
  export const db = mongo({ contract, url });
  ```

  After:

  ```ts
  import myPack from 'my-mongo-pack/runtime';

  export const db = mongo({ contract, url, extensions: [myPack] });
  ```

- **`supabase()` and `postgres()` check their database input when they are called.** A wrong input fails with `RUNTIME.BINDING_INVALID` at once, not on the first query. Passing both `url` and `pg` to `supabase()` fails; before, `pg` won silently. An empty `url`, or one that is not `postgres://` or `postgresql://`, fails; before, an empty one connected with the `PG*` environment variables or to localhost. `null` as `pg`, `url` or `binding` fails, even beside another input, so leave the option out instead. A `binding` of an unknown kind fails. `supabase()` refuses a `pg.Client` with the message "Supabase takes a pg.Pool or a url, not a pg.Client". See `supabase-one-binding-input` and `postgres-checks-database-input` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.23/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.22-to-8.0.0-rc.23/). ([#30920](https://github.com/prisma/orm/pull/30920))

  Before:

  ```ts
  postgres({ contract, url: process.env['DATABASE_URL'] ?? null });
  ```

  After:

  ```ts
  const url = process.env['DATABASE_URL'];
  postgres({ contract, ...(url === undefined ? {} : { url }) });
  ```

- **On PostgreSQL, seven scalar type names are deprecated, and two column helpers are renamed.** `SmallInt`, `BigIntNumber`, `Numeric`, `UnboundedInt`, `Real`, `VarChar` and `VarBit` still work but report the warning `PSL_DEPRECATED_SCALAR_NAME`. Write the convenience type that gives the same type instead, such as `String(storage: varchar, length: 12)` for `VarChar(12)`; the contract does not change. The same TypeScript helpers, such as `type.VarChar(...)`, are deprecated too. The column helpers `int8Column` and `numericColumn` are renamed `int8BigIntColumn` and `numericStringColumn`, and the old names are removed. Extension authors: `postgresScalarAuthoringTypes`, `postgresNativeAuthoringTypes` and `postgresScalarAndNativeTypeConstructors` are replaced by `postgresScalarTypes` and `postgresExplicitTypes`. See `psl-renamed-postgres-scalar-types`, `ts-renamed-postgres-scalar-helpers` and `ts-renamed-postgres-column-helpers` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.23/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.22-to-8.0.0-rc.23/), and the same ids plus `ts-renamed-postgres-type-groupings` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.23/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.22-to-8.0.0-rc.23/). ([#30942](https://github.com/prisma/orm/pull/30942))

  Before:

  ```prisma
  model Account {
    id     Int          @id
    visits SmallInt
    price  Numeric(10, 2)
    code   VarChar(12)
  }
  ```

  After:

  ```prisma
  model Account {
    id     Int                                  @id
    visits Int(storage: int2)
    price  Decimal(precision: 10, scale: 2)
    code   String(storage: varchar, length: 12)
  }
  ```

- **`temporal-polyfill` is a peer dependency of the MySQL and SQLite packages.** The MySQL and SQLite control planes, such as the `prisma` commands, now import it. npm, pnpm and bun install it for you. A project that installs with Yarn adds `temporal-polyfill` (`^1.0.4`) to its dependencies. A MySQL `DateTime` field now refuses to write a year before 1000 or after 9999 with `RUNTIME.ENCODE_FAILED`. On SQLite, `db verify` reads a database default of `date('now')` as the current date, so it matches only a `Date @default(now())` field. Extension authors: `mysqlCreateNamespace`, `MysqlDatabase`, `sqliteCreateNamespace` and `SqliteUnboundDatabase` move from the target's `/target/control` entry to its `/target/types` entry. See `temporal-polyfill-is-a-peer-dependency-of-mysql`, `mysql-datetime-writes-are-checked` and `temporal-polyfill-is-a-peer-dependency-of-sqlite` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.23/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.22-to-8.0.0-rc.23/), and the same ids plus `mysql-create-namespace-moved-to-target-types` and `sqlite-create-namespace-moved-to-target-types` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.23/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.22-to-8.0.0-rc.23/). ([#30922](https://github.com/prisma/orm/pull/30922), [#30950](https://github.com/prisma/orm/pull/30950))

## Features

- On PostgreSQL, `Int`, `BigInt`, `Float`, `Decimal`, `String`, `Boolean` and `Bytes` are convenience types, as `DateTime` is. Each is named for what a field means, and its optional `storage` argument (and `as`, for `BigInt`) chooses an explicit type named after the database type, such as `Int(storage: int2)` for `Int2` or `BigInt(as: number)` for `Int8Number`. Written bare, each gives the same type as before, so every existing schema emits the same contract. ([#30942](https://github.com/prisma/orm/pull/30942))
- SQLite and MySQL get the convenience types `DateTime`, `Date`, `Time` and `Duration`. `as:` chooses the value the application reads, such as a JavaScript `Date`, a string or a `Temporal` value, and on MySQL `storage:` chooses the column, such as `DateTime(storage: timestamp)`. A bare `DateTime` is the type `DateTime` was before, so every existing SQLite and MySQL contract emits the same. ([#30922](https://github.com/prisma/orm/pull/30922), [#30950](https://github.com/prisma/orm/pull/30950))
- ORM `create`, `update`, `upsert` and `delete` work on MySQL and return the written rows, as on PostgreSQL. MySQL has no `RETURNING`, so the ORM writes and then reads the rows back by their key in the same transaction. ([#30927](https://github.com/prisma/orm/pull/30927))
- Migration statements cover value objects and variants on PostgreSQL and SQLite. `prisma migration plan` and `db update` take `--rename GeoPoint.lat:GeoPoint.latitude`, `--delete GeoPoint.lng` and `--backfill GeoPoint.country` for a value object field, rename or delete an enum value a value object holds, and take `--convert Bug` or `--delete Bug` for a variant whose discriminator value changed or that was removed. Each statement acts on every column that holds the value object. A failed migration's `rowsHoldingValue` detail is now a list of every removal whose check failed. ([#30929](https://github.com/prisma/orm/pull/30929))
- `supabase()` takes the options `postgres()` takes, including `cursor`, which streams rows from a server-side cursor, and `binding`. ([#30920](https://github.com/prisma/orm/pull/30920))
- A Supabase database whose pgvector, PostGIS, ParadeDB or citext extension lives in schema `extensions` adopts Prisma 8 with `prisma contract emit` and `prisma db sign`. ([#30956](https://github.com/prisma/orm/pull/30956))

## Fixes

- Prisma ORM no longer refuses to start when it is loaded from more than one copy. `RUNTIME.MULTIPLE_ORM_COPIES`, added in 8.0.0-rc.22, is removed for now, because a host that loads the ORM in two module instances, such as Prisma Composer's boot wrapper beside the app bundle, cannot satisfy it. A narrower check may return later. Installing one version of every `@prisma/orm-*` package is still required: values made by one copy are not recognised by another. ([#30961](https://github.com/prisma/orm/pull/30961))
- A released Supabase role session resets its role. Before, its connection went back to the pool still running as the session's role, such as `authenticated`, so the next user of that connection ran under that role. ([#30920](https://github.com/prisma/orm/pull/30920))
- On MySQL, stopping a stream early on a large result no longer ends the process with an unhandled rejection. The driver interrupts the statement itself before it closes the connection. ([#30931](https://github.com/prisma/orm/pull/30931))

## v8.0.0-rc.22

On PostgreSQL, `DateTime`, `Date`, `Time` and the new `Duration` are convenience types whose defaults read a JavaScript `Date` or a string, with no `Temporal` polyfill. Value objects move into the storage plane, so changing one is a migration, and Postgres checks value object and discriminator columns. MongoDB's query builder, raw lane, ORM and runtime take an execution context, as SQL's do, and a MongoDB client creates its driver from the execution stack. A contract can declare the Postgres extensions it needs, so `db sign` adopts a database that uses pgvector, PostGIS, ParadeDB or the new citext pack. The Prisma 7 reader now reads every Postgres `@db.*` type Prisma 7 accepts. MySQL gets ORM and SQL builder reads. Prisma ORM refuses to run from two installed copies, and `connect()` on a client is safe to call again.

The upgrade recipes for this hop: the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.22/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.21-to-8.0.0-rc.22/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.22/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.21-to-8.0.0-rc.22/). Each breaking change below names the change ids to look for in them. The app recipe opens with the order to do the steps in. After upgrading, run `prisma contract emit` once, so a contract that an extension such as Supabase stamps with its version matches the installed package (`contract-artifacts-restamp` in the app recipe).

## Breaking changes

- **On PostgreSQL, `DateTime`, `Date` and `Time` are convenience types with new defaults.** Each is named for what a field means and becomes one explicit type, chosen by its optional `as`, `storage` and `precision` arguments. At its default, `DateTime` is a `timestamptz(3)` column read as a JavaScript `Date`, `Date` reads a string such as `"2024-02-29"`, `Time` reads a string such as `"09:30:00"`, and the new `Duration` reads an ISO 8601 duration such as `"P1M"`. Until now the three names read `Temporal` values. To keep a field as it is, rename `DateTime` to `TimestamptzTemporal`, `Date` to `DateTemporal` and `Time` to `TimeTemporal`; in TypeScript, call `type.TimestamptzTemporal(...)`, `type.DateTemporal()` and `type.TimeTemporal(...)`. `temporal.CreatedAt` and `temporal.UpdatedAt` are now built on the new `DateTime`, and their `String` and `JsDate` variants are removed. A contract read by `prisma7Schema(...)` now reads a Prisma 7 `DateTime` field as a `Date`, as Prisma 7 did, so run `prisma db sign` after re-emitting it. On PostgreSQL and MySQL, a column read as a `Date`, such as MySQL's `DateTime`, refuses a default with digits below a millisecond. The rest of this change is PostgreSQL only: SQLite, MySQL and MongoDB keep their date and time types. `contract infer` and `contract print` now write the convenience types: a `timestamptz(3)` column is `DateTime`, a `timestamptz` column `DateTime(precision: 6)`, a `timestamp(3)` column `DateTime(storage: timestamp)`, `date` is `Date`, `time` is `Time` and `interval` is `Duration`. So a contract you infer again reads a `timestamptz` field as a `Date`, where it read an ISO 8601 string, and drops its microseconds; add `as: string`, as in `DateTime(as: string, precision: 6)`, to keep the string. See `psl-date-time-types-are-convenience-types`, `ts-date-time-helpers-are-convenience-types`, `temporal-type-aliases-on-datetime`, `prisma7-schema-reads-dates` and `date-default-below-a-millisecond` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.22/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.21-to-8.0.0-rc.22/). ([#30847](https://github.com/prisma/orm/pull/30847))

  Before:

  ```prisma
  model Event {
    id      Int      @id
    at      DateTime
    day     Date
    opensAt Time(0)
  }
  ```

  After, to keep each field and its contract:

  ```prisma
  model Event {
    id      Int                 @id
    at      TimestamptzTemporal
    day     DateTemporal
    opensAt TimeTemporal(0)
  }
  ```

- **Value objects are storage entities, and Postgres checks their columns.** A contract keeps its value objects at `storage.namespaces.<ns>.entries.valueObject`, and a field names one by its storage coordinate, so changing a value object changes the storage hash and is a migration. On SQL, a discriminator column names a value set of its variants' values, and a discriminator field is typed by those values, such as `'bug' | 'feature'`. On a managed Postgres table, the contract derives a check for each value object column and each discriminator column; the next `migration plan` adds them, and `db migrate` fails on a row that does not fit. A `contract.json` that keeps `valueObjects` in the domain plane is refused with `CONTRACT.VALIDATION_FAILED`. The app recipe ships a script that rewrites every contract, snapshot and migration that names one; run it, then sign each database before you re-emit. Extension authors: `ValueObjectTypesFromDomain` is now `ValueObjectTypesFromStorage`, `FieldTypesFromDomain` takes the storage namespaces as a sixth argument, `ValueObjectFieldType` is renamed `ValueObjectReference`, and a Postgres codec descriptor declares `jsonType`. See `value-objects-in-storage`, `value-object-types-from-storage`, `postgres-value-object-checks` and `discriminator-typed-by-variant-values` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.22/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.21-to-8.0.0-rc.22/), and `mongo-result-shapes-read-storage`, `postgres-check-expression-types-move`, `field-types-read-storage-value-objects`, `value-object-reference-type` and `postgres-codec-json-type` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.22/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.21-to-8.0.0-rc.22/). ([#30869](https://github.com/prisma/orm/pull/30869))

- **MongoDB's query builder, raw lane, ORM and runtime take an execution context.** `mongoQuery`, `mongoRaw` and `mongoOrm` take `{ context }` instead of `{ contract }`, as `sql({ context })` and the SQL ORM do. A context comes from `mongoStatic({ contract })` or `mongo({ contract })`, which validate the contract once. `mongoOrm` takes `{ context, runtime }` and no longer takes `executor`, `enums` or `mutationDefaults`. `createMongoRuntime` takes `{ context, adapter, driver }`. `buildMongoEnums`, `MongoEnumAccessors`, `MongoOrmEnums` and `ORM.MUTATION_DEFAULTS_MISSING` are removed. Extension authors: `createSqlExecutionStack(...)` returns `SqlExecutionStackWithDriver`, whose `driver` is always set, only when given a driver. See `mongo-query-takes-context`, `mongo-orm-takes-context` and `mongo-runtime-takes-adapter` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.22/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.21-to-8.0.0-rc.22/), and the same ids plus `sql-stack-with-driver-requires-driver` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.22/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.21-to-8.0.0-rc.22/). ([#30865](https://github.com/prisma/orm/pull/30865))

  Before:

  ```ts
  import { mongoQuery } from '@prisma/orm-mongo/query-builder';
  const query = mongoQuery({ contract });
  const raw = mongoRaw({ contract });
  ```

  After:

  ```ts
  import mongoStatic from '@prisma/orm-mongo/static';
  const { query, raw } = mongoStatic({ contract });
  ```

- **A MongoDB driver is created from its descriptor.** `createMongoDriver` and `MongoDriverImpl` are no longer exported. Put the runtime driver descriptor, the default export of `@prisma/orm-mongo/driver/runtime`, on the execution stack, create the driver from the stack, and connect it. An application that calls `mongo({ contract, url })` sees no difference. Extension authors: `MongoDriver` gains `connect(binding)`, and code that only sends commands takes the new `MongoQueryable`. See `mongo-driver-from-runtime-descriptor` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.22/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.21-to-8.0.0-rc.22/), and `mongo-driver-from-runtime-descriptor` and `mongo-driver-connect` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.22/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.21-to-8.0.0-rc.22/). ([#30906](https://github.com/prisma/orm/pull/30906))

  Before:

  ```ts
  import { createMongoDriver } from '@prisma/orm-mongo/driver';
  const driver = await createMongoDriver(url, dbName);
  ```

  After:

  ```ts
  import mongoRuntimeDriver from '@prisma/orm-mongo/driver/runtime';
  const stack = createMongoExecutionStack({ target, adapter, driver: mongoRuntimeDriver });
  const driver = stack.driver.create();
  await driver.connect({ kind: 'url', url, dbName });
  ```

- **The pgvector, PostGIS and ParadeDB packs declare their Postgres extension, and `contract emit` writes each pack's files.** Each pack's contract now declares its extension, and its head no longer requires an install invariant. `prisma contract emit` writes each composed pack's head ref, contract snapshot and migrations under `migrations/<space-id>/`, as `migration plan` already did: commit them, then run `prisma db migrate` on each database to move the pack's marker. `db sign` now refuses a contract space whose head requires an invariant its marker does not record, with `MIGRATION.SIGN_INVARIANTS_MISSING`. Extension authors: declare a pack's extension in its contract instead of installing it with `installExtension(...)` and an invariant. See `contract-emit-pins-pack-files` and `packs-declare-their-postgres-extension` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.22/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.21-to-8.0.0-rc.22/), and `declare-postgres-extension-in-pack-contract` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.22/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.21-to-8.0.0-rc.22/). ([#30902](https://github.com/prisma/orm/pull/30902))

- **Prisma ORM refuses to run from two installed copies.** Every command and client now stops with `RUNTIME.MULTIPLE_ORM_COPIES`, naming each copy and where it is, when more than one copy of Prisma ORM is installed. Before, such a project could fail later with an internal error, for example on the first literal default in `contract emit`. Install one version of every `@prisma/orm-*` package and a `prisma` CLI that runs it. See `one-orm-version` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.22/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.21-to-8.0.0-rc.22/). ([#30883](https://github.com/prisma/orm/pull/30883))

- **MongoDB merges identical and redundant indexes in a collection.** A unique and a plain index on the same keys, such as `@unique` and `@@index` on one field, now give one unique index, and identical indexes, which TypeScript and PSL refused before, give one. Before, the contract held both indexes of such a pair and the migration that created them failed with `MIGRATION.PRECHECK_FAILED`. Re-emit the contract, and replace a planned migration that creates both indexes. Extension authors: `BuildRefusal` loses the kind `indexDuplicate`, and `indexLookupKey`, `MONGO_INDEX_OPTION_KEYS`, `MongoIndexOptionKey` and `canonicalize` move from `@prisma/orm-family-mongo/schema-ir` to `@prisma/orm-family-mongo/contract`. See `mongo-merged-redundant-indexes` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.22/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.21-to-8.0.0-rc.22/), and `mongo-build-refusal-index-duplicate-removed` and `mongo-index-lookup-key-moved` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.22/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.21-to-8.0.0-rc.22/). ([#30894](https://github.com/prisma/orm/pull/30894))

## Features

- `connect()` without options on a `postgres()`, `sqlite()`, `mysql()` or `mongo()` client is safe to call again: it waits for a connection in progress, or resolves with the runtime the client's queries already use. `connect(options)` on a bound client still rejects with `DRIVER.ALREADY_CONNECTED`, now with the message `<Target> client is already bound`. See `client-connect-safe-to-call-again` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.22/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.21-to-8.0.0-rc.22/). ([#30899](https://github.com/prisma/orm/pull/30899))
- A Postgres contract can declare the extensions it needs, with `extension pg_trgm {}` in PSL or `extension('pg_trgm')` in TypeScript, at the top level or in a namespace. `db verify` checks them, the planner creates them, and `contract infer` and `contract print` write them. The Prisma 7 reader reads the datasource `extensions` list, so a Prisma 7 database that uses pgvector, PostGIS or ParadeDB adopts Prisma 8 with `contract emit` and `db sign`. ([#30902](https://github.com/prisma/orm/pull/30902))
- A new package, `@prisma/orm-postgres-contrib`, holds a `citext` extension pack: the PSL type `citext.Citext`, which compares case-insensitively. The Prisma 7 reader reads `@db.Citext` as `citext.Citext` when the config composes the pack, and refuses it with `PSL.PRISMA7_EXTENSION_PACK_MISSING`, naming the import to add, when it does not. Every Postgres `@db.*` type Prisma 7 accepts is now read. ([#30904](https://github.com/prisma/orm/pull/30904))
- PostgreSQL gains the types `Xml`, `Oid` and `Money`, and the Prisma 7 reader reads `@db.Bit`, `@db.VarBit`, `@db.Xml`, `@db.Oid` and `@db.Money`. The Postgres driver sets `lc_monetary=C` on every connection and writes `money` through `numeric`, so `money` reads and writes the same value in any locale. ([#30900](https://github.com/prisma/orm/pull/30900))
- MySQL gets ORM and SQL builder reads, including nested and ordered includes, through `@prisma/orm-mysql/runtime` and `@prisma/orm-mysql/static`. The MySQL drivers run on the `mariadb` package, which writes each value into the statement with its own escaping, so Prisma's code never puts a value into SQL and each statement takes one round trip. ([#30863](https://github.com/prisma/orm/pull/30863), [#30893](https://github.com/prisma/orm/pull/30893), [#30918](https://github.com/prisma/orm/pull/30918))
- Prisma's extension packages list the npm keyword `prisma-orm-extension`, so a search for it finds them next to community extensions. ([#30892](https://github.com/prisma/orm/pull/30892))

## Fixes

- On PostgreSQL, the `now` generator of a timestamp column read as a `Date` or a `Temporal` value rounds the time down to the column's precision, so the value a create returns is the value PostgreSQL stores. Before, a `timestamp(0)` column could store a time one second after the write. Re-emit the contract; only the execution hash changes. See `date-now-takes-column-precision` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.22/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.21-to-8.0.0-rc.22/). ([#30847](https://github.com/prisma/orm/pull/30847))
- The diagnostic for a Prisma 7 `@db.*` attribute in a Prisma 8 schema suggests the constructor Prisma 8 renamed it to, such as `String` for `@db.Text`, instead of a type that does not exist. ([#30909](https://github.com/prisma/orm/pull/30909))

## v8.0.0-rc.21

`migration plan` and `db update` can rename or delete an enum value on Postgres and SQLite, and update the rows that hold it. MongoDB contracts written in TypeScript, PSL or Prisma 6 now build through one builder and follow the same rules. A closed client's members report the failure through the promise or result they return. MySQL gets its first public packages, which can plan and apply migrations. PostgreSQL's date and time types now name the kind of value they read, and the text date and time types read ISO 8601 on every server. Field presets are removed: each is written with a type constructor or type alias that stores the same contract. When a database is at a contract outside the migration graph, `db migrate` explains why and gives recoveries that work, none of which resets the database. The upgrade guides for rc.18 and rc.19 now work on real projects.

The upgrade recipes for this hop: the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.21/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.20-to-8.0.0-rc.21/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.21/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.20-to-8.0.0-rc.21/). Each breaking change below names the change ids to look for in them. After upgrading, run `prisma contract emit` once, so a contract that an extension such as Supabase stamps with its version matches the installed package (`contract-artifacts-restamp` in the app recipe).

## Breaking changes

- **A client member that returns a promise or a result rejects instead of throwing at the call.** On `postgres()`, `sqlite()`, a `supabase()` role-bound client and a transaction, `query`, `execute`, `prepare`, `transaction`, ORM calls and a prepared statement's `query` and `execute` now report a closed client, a failed connection or an ended transaction through what they return. The promise rejects, or the result rejects when it is awaited or read. Error codes and messages do not change. So `.catch(handle)` and `Promise.allSettled` now see the error, but a `try`/`catch` around a call without `await` no longer catches it: add `await`. `db.runtime()` still throws at the call, and so does a mistake in the call itself. Extension authors: `lazyActivitySource` and `delegatingActivitySource` now reject from `startActivity` and `planContentHash` when their source throws. See `client-members-reject-instead-of-throwing` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.21/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.20-to-8.0.0-rc.21/), and `client-members-reject-instead-of-throwing` and `lazy-activity-source-rejects` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.21/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.20-to-8.0.0-rc.21/). ([#30840](https://github.com/prisma/orm/pull/30840))

  Before:

  ```ts
  try {
    db.transaction(work); // threw at the call after close(), so the catch ran
  } catch (error) {
    handle(error);
  }
  ```

  After:

  ```ts
  try {
    await db.transaction(work); // the returned promise rejects; await it to catch the error
  } catch (error) {
    handle(error);
  }
  ```

- **Removing an enum value is now asked about, like removing a model or a field.** On Postgres and SQLite, when the contract removes an enum member or changes the value it stores, `migration plan` and `db update` ask what the change means and rewrite the rows that hold the old value. A script that runs without a terminal fails with `CLI.CONSENT_REQUIRED` until you answer with `--rename Status.ARCHIVED:Status.RETIRED` or `--delete Status.ARCHIVED`. Before, Postgres failed at apply when a row held the old value, and SQLite planned nothing. Native Postgres enums (`pg.enum(...)`) are unchanged. Extension authors: renames and migration subjects gain an `enumValue` kind, and three optional fields let a target say how to keep the data a removed value would lose. See `removed-enum-value-questions` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.21/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.20-to-8.0.0-rc.21/), and `enum-value-rename-statement` and `rows-holding-value-and-keep-data-edit` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.21/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.20-to-8.0.0-rc.21/). ([#30849](https://github.com/prisma/orm/pull/30849))

- **MongoDB contract type names and `mongoContract` options change.** `mongoContract(schemaPath, options)` now requires `options.target`, the MongoDB target pack; a config written with `defineConfig` from `@prisma/orm-mongo/config` needs no change. The type of the object you pass to `defineContract` is renamed from `ContractDefinition` to `ContractInput`, as in SQL. `MongoModelDefinition` is removed: write `ContractModel<MongoModelStorage>`. Extension authors: `loadContractSource` no longer takes `onWarning` and returns `{ contract, warnings }`, and a failed emit carries `sourceWarnings`. See `mongo-contract-target-option`, `mongo-contract-input` and `mongo-model-definition-removed` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.21/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.20-to-8.0.0-rc.21/), and the same ids plus `contract-source-warnings` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.21/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.20-to-8.0.0-rc.21/). ([#30846](https://github.com/prisma/orm/pull/30846))

  Before:

  ```ts
  import type { ContractDefinition } from '@prisma/orm-mongo/contract-builder';

  const contract = mongoContract('./prisma/schema.prisma');
  ```

  After:

  ```ts
  import type { ContractInput } from '@prisma/orm-mongo/contract-builder';
  import mongoTargetPack from '@prisma/orm-mongo/target/pack';

  const contract = mongoContract('./prisma/schema.prisma', { target: mongoTargetPack });
  ```

- **Every MongoDB contract source applies the same rules, so some contracts are now refused.** `defineContract` now refuses what PSL refused: a discriminator that is optional, a list or not text; a variant value the discriminator cannot hold; a listed variant no model declares; and a variant stored in another collection than its base. Every source refuses an index MongoDB would refuse, a value object field typed by an undeclared enum, and a variant field that overwrites or restates a base field differently. PSL also refuses a duplicate index in one collection. Some contracts are newly accepted, such as an optional field that a type alias or generator fills. A Prisma 6 schema with two identical indexes in one collection now gives one index, so its storage hash changes: run `prisma contract emit`, then `prisma db sign`. See `mongo-ts-polymorphism-rules`, `mongo-index-shape-rules`, `mongo-value-object-enum-check`, `mongo-newly-accepted` and `mongo-prisma6-merged-indexes` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.21/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.20-to-8.0.0-rc.21/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.21/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.20-to-8.0.0-rc.21/). ([#30846](https://github.com/prisma/orm/pull/30846))

- **`close()` closes the client's runtime even when you passed in the pool, and a SQLite file that cannot be opened is a connection error.** When you pass your own `pg.Pool` or `pg.Client` to `postgres()` or `supabase()`, `close()` now also closes the client's runtime, so a runtime captured with `db.runtime()` before `close()` refuses new work. Your pool or client stays open; end it yourself. A SQLite database file that cannot be opened, such as a missing directory or a file that is not a database, is now a `SqlConnectionError` instead of a `SqlQueryError`. See `close-ends-the-client-not-your-pool` and `sqlite-open-failure-is-a-connection-error` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.21/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.20-to-8.0.0-rc.21/). ([#30833](https://github.com/prisma/orm/pull/30833))

- **Each target names where its contract markers live.** `verifyContractSpaces` takes a required `markerLocation`. Extension authors: `SqlControlAdapter`, `MongoControlAdapter` and `ControlFamilyInstance` gain a required `markerLocation`, `SqlControlAdapter` gains an optional `holdMarkerLock`, and `SqlPlanTargetDetails.schema` is optional, with SQLite operations no longer carrying `schema: 'main'`. See `verify-contract-spaces-marker-location` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.21/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.20-to-8.0.0-rc.21/), and `verify-contract-spaces-marker-location`, `control-adapter-marker-location`, `control-adapter-hold-marker-lock` and `plan-target-details-schema-optional` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.21/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.20-to-8.0.0-rc.21/). ([#30841](https://github.com/prisma/orm/pull/30841))

- **PostgreSQL date and time types that read more than one kind of value are renamed.** In PSL, `Timestamptz` becomes `TimestamptzTemporal`, `Timestamp` becomes `TimestampTemporal` and `Interval` becomes `IntervalParts`; the old names are errors. In TypeScript, `type.Timestamptz(...)`, `type.Timestamp(...)` and `type.Interval(...)` are renamed the same way, and `intervalColumn(...)` becomes `intervalPartsColumn(...)`. Each new name reads the same value with the same codec, so the contract and its hashes do not change. `@db.Timestamp` and `@db.Timestamptz` in a Prisma 7 schema are not affected. An `IntervalParts(p)` column is now typed as `PgInterval`, the `{ months, days, micros }` object it reads, instead of a string. The string types `Timestamp`, `Timestamptz`, `Time` and `Interval` are no longer exported from `@prisma/orm-postgres/target/codec-types`, so remove them from imports, including those in migration snapshots' `contract.d.ts`. `Temporal` fields are now typed with the `temporal-spec` package instead of a global declaration; a type test that compares a field with the global `Temporal.Instant` imports `Temporal` from `temporal-spec`. See `psl-temporal-type-renames`, `ts-temporal-type-helpers-renamed`, `interval-with-precision-typed-as-parts`, `branded-time-types-removed`, `temporal-types-from-temporal-spec` and `contract-types-list-new-aggregates` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.21/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.20-to-8.0.0-rc.21/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.21/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.20-to-8.0.0-rc.21/). ([#30834](https://github.com/prisma/orm/pull/30834))

  Before:

  ```prisma
  model Event {
    id   Int            @id
    at   Timestamptz(3)
    span Interval
  }
  ```

  After:

  ```prisma
  model Event {
    id   Int                    @id
    at   TimestamptzTemporal(3)
    span IntervalParts
  }
  ```

- **PostgreSQL text date and time values are ISO 8601, and every connection must use `DateStyle=ISO`.** `TimestamptzString`, `TimestampString`, `DateString`, `TimeString` and `Timetz` read and write ISO 8601, the form the contract stores, instead of the text PostgreSQL prints in the session's time zone and date style. A `TimestamptzString` that read `2024-01-01 01:00:00+01` on a server in `Europe/Berlin` now reads `2024-01-01T00:00:00Z` on every server. A literal default or enum member on these types must be written in that form, or `contract emit` refuses it with `CONTRACT.DEFAULT_INVALID`. Their `now()` values round down to the column's precision, so the execution hash changes where such a column has a `now()` generator. The PostgreSQL driver ensures `DateStyle=ISO` on every connection, including a `pg.Pool` or `pg.Client` you pass in; a connection that prints another style makes every date and time read fail with `RUNTIME.DATE_STYLE_NOT_ISO`. Extension authors: a target can declare `sessionSettings`, and a driver receives them as the second argument of `create` or in its connect options and must ensure them on every connection. See `iso-string-date-time-values` and `date-style-iso-required` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.21/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.20-to-8.0.0-rc.21/), and `driver-ensures-target-session-settings` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.21/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.20-to-8.0.0-rc.21/). ([#30834](https://github.com/prisma/orm/pull/30834))

  Before:

  ```ts
  scheduledAt: field.column(timestamptzStringColumn).default('2024-01-15 10:30:00+00'),
  ```

  After:

  ```ts
  scheduledAt: field.column(timestamptzStringColumn).default('2024-01-15T10:30:00Z'),
  ```

- **A Prisma 7 schema's `@default(now())` is filled by the client on create.** A contract from `prisma7Schema(...)` now reads `@default(now())` as `@default(now()) @onCreate(now())`, so a create through Prisma 8 writes the current time in UTC, as Prisma 7's client did, instead of leaving the column to the database's clock in the session's time zone. Re-emit the contract and commit it: only the execution hash changes, so no migration and no `db sign` is needed. The reader also refuses two schemas Prisma 7 refuses: `now()` on a field that is not a date or time, and a function default other than `dbgenerated` on a list field. See `prisma7-schema-now-default-writes-on-create` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.21/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.20-to-8.0.0-rc.21/). ([#30834](https://github.com/prisma/orm/pull/30834))

- **The control API checks a database's marker against the migration graph itself.** `refuseMarkerOutsideGraph` is no longer exported from `@prisma/orm-toolchain/cli/control-api`: the control client's `migrate` and `executeMigrateShowPlan` now check the marker of every contract space and fail with `MIGRATION.MARKER_MISMATCH` when it is outside the space's migration graph. `executeMigrateShowPlan` takes a required `invocation`, `{ cwd, configPath, dbGiven }`, as `migrate` does. The error's `meta` no longer has `reachableHashes`; it has `spaceId`, `markerHash`, `targetHash`, and `lastGraphHash` and `missingMigrations` when the database's ledger shows them. Projects that only run the `prisma` CLI are not affected. See `refuse-marker-outside-graph-removed`, `execute-migrate-show-plan-requires-invocation` and `marker-mismatch-meta` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.21/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.20-to-8.0.0-rc.21/). ([#30866](https://github.com/prisma/orm/pull/30866))

  Before:

  ```ts
  const refusal = refuseMarkerOutsideGraph({ markerHash, graph });
  if (refusal) return notOk(refusal);
  const plan = await executeMigrateShowPlan({ ...options });
  ```

  After:

  ```ts
  const plan = await executeMigrateShowPlan({ ...options, invocation });
  if (!plan.ok && plan.failure.code === 'MIGRATION.MARKER_MISMATCH') {
    // plan.failure.meta: spaceId, markerHash, targetHash, lastGraphHash?, missingMigrations?
  }
  ```

- **Field presets are removed; each is written with a type constructor or type alias that stores the same contract.** A field preset set a field's column, identity and generated values in one call, such as `id.uuidv4String()` and `temporal.createdAt()` in PSL, or `field.id.uuidv4String()`, `field.text()` and `field.temporal.createdAt()` in TypeScript. Every preset, and `field.generated(...)` with the `uuidv4()`, `ulid()` and other helpers of `@prisma/orm-framework/ids`, is removed. PSL refuses a preset with `PSL_UNRESOLVED_REFERENCE` and a message that gives the exact rewrite; TypeScript reports a missing property, and an emit of a contract that was not type-checked fails with `CONTRACT.FIELD_HELPER_UNKNOWN`. The replacement stores the same contract with the same hashes, so nothing is re-emitted, signed or migrated. MongoDB's `field.date()`, `field.string()` and other codec helpers are not presets and stay. Extension authors: the `authoring.field` namespace, the `fieldPreset` kind, the `option`, `number` and `object` argument kinds and the helpers that built presets are removed, a pack that still contributes `authoring.field` is refused with `CONTRACT.PACK_CONTRIBUTION_INVALID`, and `PSL_PRESET_ON_VARIANT_FIELD` and `PSL_PRESET_CONFLICT` are renamed `PSL_GENERATOR_ON_VARIANT_FIELD` and `PSL_GENERATOR_CONFLICT`. See `psl-field-presets-removed`, `ts-field-presets-removed` and `ts-field-generated-removed` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.21/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.20-to-8.0.0-rc.21/), and `authoring-field-namespace-removed`, `argument-kinds-removed`, `preset-builders-removed`, `preset-diagnostics-removed` and `field-presets-in-extension-code` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.21/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.20-to-8.0.0-rc.21/). ([#30845](https://github.com/prisma/orm/pull/30845))

  Before:

  ```prisma
  model Post {
    id        id.ulid()
    authorId  ulid()
    createdAt temporal.createdAt()
  }
  ```

  After:

  ```prisma
  model Post {
    id        Ulid @id @onCreate(ulid())
    authorId  Ulid
    createdAt temporal.CreatedAt
  }
  ```

## Features

- `migration plan` and `db update` can rename or delete an enum value on Postgres and SQLite. `--rename Status.ARCHIVED:Status.RETIRED` changes the stored value in every column and list that holds it, and `--delete Status.ARCHIVED` sets it to NULL in optional columns and takes it out of lists. On a required column that still holds the value, the apply stops before changing anything and says how to keep the data. `migration.ts` gains `this.replaceStoredValue` and `this.removeStoredValue`. ([#30849](https://github.com/prisma/orm/pull/30849))
- MySQL has its first public packages, `@prisma/orm-mysql` and `@prisma/orm-target-mysql`, as an early preview. They can emit a contract, and `migration plan`, `db migrate`, `db verify` and `db sign` work against MySQL 8.4 for creating and dropping tables, columns, indexes, unique constraints and foreign keys. Other schema changes are refused with a message that they are not supported on MySQL yet, and queries are not available yet. The new `prisma-8-demo-mysql` example shows the workflow. ([#30841](https://github.com/prisma/orm/pull/30841), [#30856](https://github.com/prisma/orm/pull/30856))
- A failed migration on a target whose schema changes cannot be rolled back, such as MySQL or MongoDB, says which contract space failed and what stayed applied. Running `db migrate` again skips what was applied and finishes the rest. ([#30841](https://github.com/prisma/orm/pull/30841))
- A contract source's warnings now reach `contract emit`, `contract print` and the control client even when the source then fails. Before, they were dropped. ([#30846](https://github.com/prisma/orm/pull/30846))
- PostgreSQL has three new explicit date and time types: `TimestampJsDate(p?)` reads a `timestamp` column as a JavaScript `Date`, `TimestampInstant(p?)` reads it as a `Temporal.Instant`, both as UTC, and `IntervalString(p?)` reads an `interval` as an ISO 8601 duration such as `P1Y2M`. `DateTemporal` and `TimeTemporal` are added as the explicit names of what `Date` and `Time` read today. An enum on `TimestampString`, `TimestamptzString` or `Timetz` is now allowed. ([#30834](https://github.com/prisma/orm/pull/30834))
- Every SQL target has a type alias for each generated identifier's column: `sql.UuidString`, `sql.Ulid`, `sql.Nanoid`, `sql.Cuid2` and `sql.Ksuid`, which Postgres also names at the top level, such as `Ulid`. In TypeScript they are `type.sql.Ulid()` and, on Postgres, `type.Ulid()`. Every SQL target also has `sql.Char(n)`, which SQLite had no way to write before. `@prisma/orm-postgres/contract-builder` exports `type` beside `field` and `gen`, so a query fragment declares a field as `field.column(type.TimestamptzTemporal())`. See `identifier-type-aliases`, `sqlite-sql-char` and `postgres-contract-builder-exports-type` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.21/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.20-to-8.0.0-rc.21/). ([#30845](https://github.com/prisma/orm/pull/30845))

## Fixes

- When a database's marker names a contract that no migration starts or ends at, for example after a migration it applied was deleted or planned again, `db migrate` fails with `MIGRATION.MARKER_MISMATCH` and now says why: the last contract of the migration graph the database reached, and the migrations it applied after that which are no longer on disk or were planned again. Its next actions give two recoveries that work: `db update`, for a database whose migration history does not need to be kept, and new migrations, for one that changes only through migrations, such as production. Before, it suggested `migration plan --from` and `migration ref set`, which the CLI refuses. `db migrate`, `db migrate --show` and the control API now make this check for every contract space and return the same error, and no error, document or skill recommends resetting a database. ([#30866](https://github.com/prisma/orm/pull/30866))
- The upgrade guides and scripts for rc.18 → rc.19 and rc.19 → rc.20 now work on real projects, so users who upgrade from rc.18 or rc.19 get working guides through `prisma skills sync`. The main fixes: ([#30855](https://github.com/prisma/orm/pull/30855))
  - Every script skips hidden directories, such as `.next/` and other worktrees.
  - `contract-from-json` moves a client call whose result is destructured.
  - `remove-nocheck` rewrites stored PostgreSQL defaults into the rc.19 form, and takes `--default` for a default it cannot convert.
  - Both guides say how to recover a database that is behind on migrations: `prisma db sign --contract <last applied migration>`, then `prisma db migrate`.
  - Detection patterns no longer stall on large generated files.
- On SQLite, a SQL builder or ORM query with parameters in a join or derived table and also in `WHERE`, or in `GROUP BY` and also in `HAVING` or `ORDER BY`, bound its values to the wrong placeholders and returned wrong rows. Each value now binds to its own numbered placeholder. ([#30853](https://github.com/prisma/orm/pull/30853))
- The Postgres driver recognizes a lost connection from the error's code and the driver's own state, not from its message. Errors such as SQLSTATE class `08`, `57P01`–`57P05`, `EPIPE` and `EAI_AGAIN` are now connection errors. For a `pg.Client` you pass in, two queries arriving at once share one connection attempt, and a failed connection attempt is reported on every later use instead of hanging. ([#30833](https://github.com/prisma/orm/pull/30833))
- Postgres messages about contract markers named the table `_prisma_marker`; they now name `prisma_contract.marker`, where the markers are. SQLite messages that name an object say `user` where they said `main.user`. ([#30841](https://github.com/prisma/orm/pull/30841))
- `Temporal` fields were typed `any` in a project without a `Temporal` polyfill's global declarations. They are now typed through the `temporal-spec` package. ([#30834](https://github.com/prisma/orm/pull/30834))
- In a PSL schema with relations, a field whose type does not resolve was dropped, and the contract build then failed with an unrelated relation error such as `CONTRACT.RELATION_INVALID`. The build now stops first and reports the field's own diagnostic. On SQLite, an unknown bare type name such as `Ulid` suggests the name in a namespace: `Did you mean sql.Ulid?`. ([#30845](https://github.com/prisma/orm/pull/30845))

## v8.0.0-rc.20

ORM commands run on `@prisma/cli-engine` 0.9.0, so a piped command prints tab-separated data lines and JSON needs `--json`. A type alias in PSL can set `@default`, `@onCreate` and `@onUpdate`, and the contract stores each column's real type instead of the alias name. Postgres migrations can rename, move and remove namespaces, and can change a relation's actions or a primary key. A failed migration check now names the object it expected.

The upgrade recipes for this hop: the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.20/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.19-to-8.0.0-rc.20/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.20/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.19-to-8.0.0-rc.20/). Each breaking change below names the change ids to look for in them.

## Breaking changes

- **A piped ORM command prints data lines, not JSON, unless you pass `--json`.** The ORM toolchain now requires `@prisma/cli-engine` 0.9.0, up from 0.7.0, the engine the `prisma` CLI ships since 8.0.0-rc.25. This engine picks the output format from flags only. When stdout is a pipe, a file, `$(…)`, a CI log or an agent, a command used to print JSON. It now prints the human output on stderr and plain data lines on stdout. Add `--json` to every script, CI step or program that reads JSON from `prisma contract …`, `prisma db …`, `prisma migration …` or `prisma orm init`. A project that depends on `@prisma/cli-engine` itself moves to `0.9.0`. Data lines are a stable interface: fields are tab-separated in a documented order, and new fields are only added at the end. For example, `migration list` prints space, name, from, to and operation count, one line per migration. `db init`, `db update`, `db verify`, `db schema` and `migration ref delete` print nothing on stdout; read their exit code, or pass `--json`. See `piped-output-needs-json` and `engine-pin-moves-to-0-9-0` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.20/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.19-to-8.0.0-rc.20/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.20/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.19-to-8.0.0-rc.20/). ([#30835](https://github.com/prisma/orm/pull/30835))

  Before:

  ```sh
  prisma migration status | jq '.envelope.result'
  ```

  After:

  ```sh
  prisma migration status --json | jq '.envelope.result'
  prisma migration list | cut -f2   # or read the data lines: one migration name per line
  ```

- **The contract stores a column's type, not the type alias it was written with.** A column typed by a `types {}` alias now stores the alias's codec and parameters itself, and the contract no longer has the alias in `storage.types`. Every contract that uses an alias gets a new storage hash. A stored contract whose columns still name an alias in `typeRef` no longer loads. Run the app recipe's script, which rewrites stored contracts and migration snapshots, then run `prisma contract emit`, then `prisma db sign` against every database. The database does not change. In the TypeScript builder, the `types` key is removed and `field.namedType(...)` takes only an enum: write an alias as a constant `field.column(type.VarChar(64))`. The Supabase extension's contract changes hash for the same reason, so sign a Supabase database too. See `stored-contracts-expand-type-aliases`, `ts-types-key-removed` and `supabase-contract-expanded` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.20/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.19-to-8.0.0-rc.20/). Extension authors run the same script from the package root and re-emit the bundled contract. A contract space that registers a database type writes it under `databaseTypes` instead of `types`. `ColumnTypeDescriptor.typeRef`, `StorageColumn.typeRef` and `ExecutionContext.types` are removed. See `stored-contracts-expand-type-aliases`, `types-key-is-database-types` and `column-type-ref-removed` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.20/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.19-to-8.0.0-rc.20/). ([#30819](https://github.com/prisma/orm/pull/30819))

  Before:

  ```ts
  const types = { Embedding1536: type.pgvector.Vector(1536) } as const;
  const Post = model('Post', {
    fields: { embedding: field.namedType(types.Embedding1536).optional() },
  });
  return { types, models: { Post } };
  ```

  After:

  ```ts
  const Embedding1536 = field.column(type.pgvector.Vector(1536));
  const Post = model('Post', {
    fields: { embedding: Embedding1536.optional() },
  });
  return { models: { Post } };
  ```

- **A SQL builder insert must include every column the database requires.** In `db.sql.<namespace>.<table>.insert(rows)`, leaving out a column that is not nullable and has no default is now a type error that names the column. Such an insert used to compile and then fail in the database. A value typed `T | undefined` for such a column is an error too; check it before the insert. In ORM `create` and `upsert`, a field that is not nullable, has no default and generates a value only on update, such as one with `@onUpdate(...)` and no `@onCreate(...)`, is now required. See `sql-builder-insert-required-columns` and `orm-create-on-update-only-field` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.20/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.19-to-8.0.0-rc.20/), and `sql-builder-insert-required-columns` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.20/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.19-to-8.0.0-rc.20/). ([#30830](https://github.com/prisma/orm/pull/30830))

  Before:

  ```ts
  // User.displayName is `String` with no default; this compiled, then failed in the database
  db.sql.public.user.insert([{ email: 'admin@example.com', kind: 'admin' }]);
  ```

  After:

  ```ts
  db.sql.public.user.insert([{ email: 'admin@example.com', kind: 'admin', displayName: 'Admin' }]);
  ```

- **MongoDB enum members and discriminator values are written in the syntax of their data type.** A MongoDB PSL enum member is read as a value of its codec's data type, as on SQL, so a quoted member is text. A quoted member on a type that does not take text is refused with `PSL_VALUE_TYPE_INCOMPATIBLE`: write numbers, `NaN` and the infinities unquoted, and dates and binary values with their tags. An Int32 or Int64 member written with a fraction, such as `1.0`, is refused; write `1`. A `@@discriminator` field must be required and hold one value, on SQL and MongoDB alike. When an enum types a discriminator, each `@@base` value must be one of its members. A value the receiving type refuses now reports `PSL_VALUE_REFUSED`. A Decimal128 value with leading zeros in `contract.json`, such as `"007.5"`, is refused when the contract loads; re-emit the contract. See `mongo-quoted-enum-members`, `mongo-integer-enum-members-with-a-fraction`, `discriminator-optional-or-list`, `discriminator-base-value-not-a-member`, `psl-value-refused-code` and `decimal128-spelling` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.20/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.19-to-8.0.0-rc.20/). Extension authors: `AuthoringEntityContext` takes `dataTypes` in place of `dataTypeLookup`, the `readWrittenValueForCodec` hook is removed, and an enum block needs `writtenValues`. See `entity-context-data-types` and `enum-block-members-written-values` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.20/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.19-to-8.0.0-rc.20/). ([#30832](https://github.com/prisma/orm/pull/30832))

  Before:

  ```prisma
  enum Ratio {
    @@type("mongo/double@1")
    Unknown = "NaN"
    Half    = 0.5
  }
  ```

  After:

  ```prisma
  enum Ratio {
    @@type("mongo/double@1")
    Unknown = NaN
    Half    = 0.5
  }
  ```

- **Supabase runs every role operation through `forRole(binding)`, and its `pg` option takes a pool only.** `SupabaseRuntime` no longer has `queryWithRole`, `executeWithRole`, `preparedQueryWithRole` or `preparedExecuteWithRole`. Call `runtime.forRole(binding)` once and use its `query`, `execute` and `connection` members. The `pg` option of `supabase()` takes a `pg.Pool`; a `pg.Client` fails with `SUPABASE.CONFIG_INVALID`. `db.close()` does not end a pool you pass in. `RoleBoundDb`, `ServiceRoleDb` and the transaction context gain `enums` and `nativeEnums`, so test doubles of them must add those members. After `db.close()`, a query on any role-bound client rejects with `DRIVER.NOT_CONNECTED` "Runtime is closed", and `close()` waits for open role transactions. See `supabase-for-role-replaces-with-role-methods`, `supabase-role-types-gain-members`, `supabase-pg-takes-a-pool` and `supabase-close-waits-for-work` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.20/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.19-to-8.0.0-rc.20/). Extension authors: `SqlRuntimeBase.acquireRawConnection()` now follows the close rule of `connection()`, and a runtime that shares its driver is built with `ownsDriver: false`. See `supabase-for-role-replaces-with-role-methods`, `supabase-role-types-gain-members`, `supabase-pg-takes-a-pool` and `raw-connection-obeys-close` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.20/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.19-to-8.0.0-rc.20/). ([#30828](https://github.com/prisma/orm/pull/30828))

  Before:

  ```ts
  const rows = await runtime.queryWithRole(plan, { role: 'anon' }).toArray();
  const db = await supabase({ contract, pg: new Client({ connectionString }), jwtSecret });
  ```

  After:

  ```ts
  const rows = await runtime.forRole({ role: 'anon' }).query(plan).toArray();
  const db = await supabase({ contract, pg: new Pool({ connectionString }), jwtSecret });
  ```

- **A removed Postgres namespace is asked about, and `accessWidening` is renamed `accessChanges`.** When the contract no longer declares a namespace, `migration plan` and `db update` now ask about each model in it, as for any removed model. They used to leave its tables in place without a word. Answer with `--rename <old>:<new>` if you renamed it, or `--delete <namespace>` to drop its tables and the schema. A run without a terminal fails with `CLI.CONSENT_REQUIRED` until you answer. The list of operations that change who can read or write a model's data is now `accessChanges`, in `db update --dry-run --json` and the control API, and the option `acceptAccessWidening` is now `acceptAccessChanges`. The question ends with "who can read and write its data" in place of "its rows". See `removed-namespace-questions` and `access-changes-rename` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.20/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.19-to-8.0.0-rc.20/). Extension authors: `SchemaTables` gains `hasNamespace`, `SchemaOwnership` gains `namespaceDeclaringSpaces`, and a resolved rename can name a namespace. See `access-changes-rename`, `statement-planning-target-namespaces`, `schema-ownership-namespace-spaces` and `namespace-rename-statement` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.20/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.19-to-8.0.0-rc.20/). ([#30823](https://github.com/prisma/orm/pull/30823))

  Before:

  ```ts
  const result = await client.dbUpdate({ contract, mode: 'apply', migrationsDir, acceptAccessWidening: true });
  if (result.ok) console.log(result.value.accessWidening);
  ```

  After:

  ```ts
  const result = await client.dbUpdate({ contract, mode: 'apply', migrationsDir, acceptAccessChanges: true });
  if (result.ok) console.log(result.value.accessChanges);
  ```

- **`db verify --json` and `db sign --json` report schema differences in `meta.schemaIssues`.** The `CONTRACT.SCHEMA_VERIFICATION_FAILED` diagnostic carried label strings in `meta.issues`. It now carries issue objects in `meta.schemaIssues`, the same key and shape as `MIGRATION.SCHEMA_VERIFY_FAILED`. Each issue has a `path`, and `expected` and `actual`. A failed apply also lists each way out as a separate entry in `nextActions`, and some entries change kind. See `schema-verification-failed-schema-issues` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.20/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.19-to-8.0.0-rc.20/). ([#30814](https://github.com/prisma/orm/pull/30814))

## Features

- A type alias in PSL can set `@default`, `@onCreate` and `@onUpdate`, and each field typed by it gets them, such as `types { UpdatedAt = TimestampString(3) @onCreate(now()) @onUpdate(now()) }`. Postgres, SQLite and MongoDB provide `temporal.CreatedAt` and `temporal.UpdatedAt`, and Postgres also has `String` and `JsDate` variants. MongoDB schemas can now use aliases. The TypeScript builder has a `type.*` helper for every type PSL can write, such as `type.VarChar(64)`. ([#30819](https://github.com/prisma/orm/pull/30819))
- Postgres migrations can rename and move namespaces. `--rename billing:finance` renames the schema, and `--rename public.Invoice:billing.Invoice` moves a table into another schema with its rows, constraints, indexes and policies. `migration.ts` gains `this.renameSchema`, `this.setTableSchema` and `this.dropSchema`. ([#30823](https://github.com/prisma/orm/pull/30823))
- `prisma migration plan` can change a relation's `onDelete` or `onUpdate`, and can change or remove a primary key, on Postgres. It drops the foreign key or primary key and adds it back, dropping and restoring every foreign key that points at an old primary key. It used to refuse both changes with `MIGRATION.PLANNING_FAILED`. ([#30774](https://github.com/prisma/orm/pull/30774))
- Prisma 7's `prisma migrate dev`, `deploy`, `status`, `diff`, `reset` and `resolve` exit with `CLI.COMMAND_MOVED` and name the Prisma 8 command to use. ([#30774](https://github.com/prisma/orm/pull/30774))
- A failed migration check names the object it expected, such as `the database already has table "user"`, in place of a generic sentence. Each check can carry an `expectation` in `ops.json`, and a check you write in a `rawSql` operation can carry one too. Migrations already written keep their hashes and the generic sentence. ([#30814](https://github.com/prisma/orm/pull/30814))
- A failed apply reports `meta.databaseUnchanged`, and its message says whether the database changed. On MongoDB, which has no transaction around a migration, it says so once anything was written. ([#30814](https://github.com/prisma/orm/pull/30814))
- A MongoDB discriminator may be a type alias of `String`. ([#30832](https://github.com/prisma/orm/pull/30832))

## Fixes

- A Supabase client's internal runtime for Supabase's own tables is now closed by `db.close()`, so its queries after close reject with "Runtime is closed" instead of a driver error you could not act on. ([#30828](https://github.com/prisma/orm/pull/30828))
- In the TypeScript builder, passing `undefined` to skip a preset argument no longer loses the arguments after it, so `field.temporal.timestamptz(undefined, 'now')` types correctly. ([#30830](https://github.com/prisma/orm/pull/30830))
- `db migrate` no longer says a failed apply changed nothing on MongoDB when operations before the failure stayed applied. ([#30814](https://github.com/prisma/orm/pull/30814))

## v8.0.0-rc.19

`@default` now means a database default, and values the client generates are written `@onCreate(...)` and `@onUpdate(...)`. Every default is stored in one form owned by its column's data type, so date, time and bytes defaults are written with tags. Clients take the contract as a typed value, can render any plan as SQL without a database, and run each ORM call as one activity that middleware and the cache can see. A column of any database type can be declared with ``Raw(sql`...`)``, and Prisma 7 schemas with `Unsupported(...)` fields now load.

The upgrade recipes for this hop: the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.19/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.18-to-8.0.0-rc.19/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.19/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.18-to-8.0.0-rc.19/). Each breaking change below names the change ids to look for in them.

## Breaking changes

- **Client generators are written `@onCreate(...)` and `@onUpdate(...)`, and `@default` means a database default.** `@default(uuid())`, `@default(cuid(2))`, `@default(ulid())` and `@default(nanoid())` are refused with `PSL_GENERATOR_IN_DEFAULT`. Write `@onCreate(uuid())` and so on instead. The app recipe ships a script that rewrites your Prisma 8 schema files. The contract does not change, so there is nothing to re-emit, sign or migrate. `@default(now())` and `@default(autoincrement())` are unchanged. `contract print` now writes generated values as `@onCreate(...)` and `@onUpdate(...)`. See `client-functions-move-from-default-to-on-create` and `contract-print-writes-generator-attributes` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.19/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.18-to-8.0.0-rc.19/). ([#30780](https://github.com/prisma/orm/pull/30780))

  Before:

  ```prisma
  model Post {
    id   String @id @default(uuid(7))
    slug String @default(nanoid(12))
  }
  ```

  After:

  ```prisma
  model Post {
    id   String @id @onCreate(uuid(7))
    slug String @onCreate(nanoid(12))
  }
  ```

- **A client takes the contract as a typed value.** The `contractJson` option and the type argument on the client call are removed from `postgres()`, `postgresServerless()`, `sqlite()`, `supabase()`, `mongo()`, `postgresStatic()`, `sqliteStatic()`, `mongoStatic()` and `mongoQuery()`. Turn the emitted JSON into a value once with `contractFromJson<Contract>(contractJson)` from the facade's `/static` entry, and pass `{ contract }`. The app recipe ships a script that moves your source files; move test files by hand. The `*OptionsWithContract` and `*OptionsWithContractJson` types are replaced by `PostgresOptions<Contract>` and the matching types of the other facades. See `client-takes-contract-value` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.19/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.18-to-8.0.0-rc.19/). ([#30748](https://github.com/prisma/orm/pull/30748))

  Before:

  ```ts
  export const db = postgres<Contract>({ contractJson, url: process.env['DATABASE_URL']! });
  ```

  After:

  ```ts
  import { contractFromJson } from '@prisma/orm-postgres/static';

  export const contract = contractFromJson<Contract>(contractJson);
  export const db = postgres({ contract, url: process.env['DATABASE_URL']! });
  ```

- **Date, time, interval and bytes defaults are written with tags, and each default has one stored form.** `contract emit` refuses a quoted date, time, interval or bytes default and names the tag to write. A `bytea` default takes hexadecimal, not base64. A PostgreSQL contract that stores a default in another form than its column's type gives, such as `"1.5"` on `numeric(10,2)`, is refused by the CLI: run `prisma contract emit`, then `prisma db sign`. On SQLite, datetime and JSON columns get their own data types; run the app recipe's script before the next CLI command, because the CLI refuses the old contract. Reading a value that its column's type cannot hold now throws `RUNTIME.DECODE_FAILED`. A SQLite `DateTime` text with no UTC offset is read as UTC. Run `prisma db sign` against every database after the upgrade. See `date-time-interval-and-bytes-defaults-use-tags`, `sqlite-contracts-name-datetime-and-json-data-types`, `postgres-defaults-stored-in-another-spelling`, `prisma7-datetime-default-finer-than-column`, `stored-values-a-column-type-does-not-hold`, `sqlite-datetime-without-offset-read-as-utc`, `text-array-min-max-return-arrays` and `sign-databases-after-data-type-values` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.19/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.18-to-8.0.0-rc.19/). ([#30750](https://github.com/prisma/orm/pull/30750))

  Before:

  ```prisma
  at      DateTime @default("2024-01-01T00:00:00Z")
  day     Date     @default("2024-03-15")
  payload Bytes    @default("AQID")
  ```

  After:

  ```prisma
  at      DateTime @default(timestamptz`2024-01-01T00:00:00Z`)
  day     Date     @default(date`2024-03-15`)
  payload Bytes    @default(bytea`\x010203`)
  ```

- **`@noCheck` is removed, and a list that allows null elements is written `T?[]`.** A stored contract with a `noCheck` key no longer loads. First run the app recipe's script, which rewrites stored contracts and migration snapshots, then run `prisma db sign` against every database. Then replace `T[] @noCheck(elementNotNull)` with `T?[]` and delete `@noCheck(membership)`; in TypeScript, use `.many({ elementsNullable: true })`. A contract read from a Prisma 7 schema now types list elements as `T | null`, and the Supabase extension's four `text[]` columns allow null elements; both change the storage hash, so sign your databases. See `stored-contracts-drop-nocheck`, `psl-nocheck-removed`, `ts-nocheck-method-removed`, `prisma7-lists-allow-null-elements` and `supabase-contract-lists-allow-null-elements` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.19/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.18-to-8.0.0-rc.19/). Extension authors run the same script from the extension package root, then re-emit the bundled contract; see `stored-contracts-drop-nocheck`, `psl-nocheck-removed` and `ts-nocheck-method-removed` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.19/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.18-to-8.0.0-rc.19/). ([#30741](https://github.com/prisma/orm/pull/30741))

  Before:

  ```prisma
  tags String[] @noCheck(elementNotNull)
  ```

  After:

  ```prisma
  tags String?[]
  ```

- **Type-constructor arguments are values.** A quoted number, such as `VarChar("255")` or `Timestamp("3")`, is refused with `PSL_VALUE_TYPE_INCOMPATIBLE`; write the number without quotes. On Postgres a whole number written with a fraction, such as `VarChar(255.0)`, is refused too, and so is a number the type cannot hold. The same applies to a field preset's precision, such as `temporal.timestamp("3")`. See `type-constructor-arguments-are-values` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.19/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.18-to-8.0.0-rc.19/). ([#30801](https://github.com/prisma/orm/pull/30801))

  Before:

  ```prisma
  name VarChar("255")
  ```

  After:

  ```prisma
  name VarChar(255)
  ```

- **Enum members are values of their data type.** A PSL enum member is read as a value of the enum codec's data type, as a `@default` is. A quoted member is refused on a codec whose type is not text, such as `pg/numeric@1` or `pg/int8@1`; write numbers unquoted and dates and times with their tag. Enums typed by `pg/jsonb@1`, `pg/timetz@1`, `pg/enum@1`, `arktype/json@1`, `pg/vector@1` or `pg/geometry@1` are refused; use a text enum, or a native enum instead of `pg/enum@1`. Members of a `pg/numeric@1`, `pg/interval@1` or `mongo/decimal128@1` enum compare as values, so `0.5` and `0.50` are duplicates. Columns of more enum codecs are now typed as the union of their members; re-emit the contract. See `psl-enum-members-read-by-the-cast-rule`, `more-codecs-refused-for-enums`, `enum-members-compare-by-their-data-type` and `enum-columns-typed-by-member-literals` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.19/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.18-to-8.0.0-rc.19/). ([#30790](https://github.com/prisma/orm/pull/30790))

  Before:

  ```prisma
  enum Ratio {
    @@type("pg/numeric@1")
    Half  = "0.5"
  }
  ```

  After:

  ```prisma
  enum Ratio {
    @@type("pg/numeric@1")
    Half  = 0.5
  }
  ```

- **Generator arguments are checked, and a generator must fit its column.** An argument `uuid`, `cuid` or `nanoid` does not take, such as `uuid(5)`, is now refused, in Prisma 8 PSL with `PSL_INVALID_GENERATOR_ARGUMENT` and in a Prisma 7 schema with `PSL.PRISMA7_UNKNOWN_DEFAULT`; it used to be read as something else. A number with a fraction, such as `nanoid(8.0)`, is refused too. A generator on a Postgres column too short for what it writes, such as `VarChar(5) @onCreate(uuid())`, is refused when the contract is built instead of failing at the first insert. A SQL `@@discriminator` that is not text has a new message. See `prisma7-default-function-arguments-checked`, `generator-function-argument-diagnostics`, `generator-function-argument-with-fraction`, `generator-fits-column` and `discriminator-must-be-text` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.19/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.18-to-8.0.0-rc.19/). ([#30792](https://github.com/prisma/orm/pull/30792))

- **Re-emit `contract.d.ts`, and expect more precise types from `defineContract`.** `prisma contract emit` writes field and column types as generics applied to the contract, so a SQL `contract.d.ts` emitted by an earlier release no longer compiles; re-emit it. A contract built with `defineContract` now gets the same ORM types as an emitted one: typed `include` rows, aggregates, query operations, parameterized types such as `Varchar<50>`, index names in `where` and `orderBy` callbacks, unique keys in `whereUnique`, and its enums. A Mongo `defineContract` contract types lists and value objects as `readonly`, and its factory form no longer types every field as `never`. Casts that only worked because a type was `unknown` or `never` may now fail to compile. See `typescript-contract-include-row-types`, `typescript-contract-aggregates-and-operations`, `typescript-contract-parameterized-output-types`, `typescript-contract-index-references`, `typescript-contract-storage-and-domain-types`, `typescript-contract-enums-in-domain`, `emitted-contract-types-from-generics`, `emitted-field-types-from-shared-generic`, `mongo-define-contract-readonly-rows`, `mongo-define-contract-factory-field-types`, `value-object-enum-fields-narrow` and `mongo-update-accessors-take-input-types` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.19/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.18-to-8.0.0-rc.19/). ([#30709](https://github.com/prisma/orm/pull/30709), [#30747](https://github.com/prisma/orm/pull/30747))

- **A MongoDB field keeps its schema name in code.** A field declared `id ObjectId @id @map("_id")` is the field `id` in the contract, in ORM rows and in `where`, `select`, `orderBy` and write data, where it was `_id`. The contract records the stored name in `model.storage.fields`, and a contract without it is refused with `CONTRACT.VALIDATION_FAILED`. Run `prisma contract emit`, then the app recipe's script, which rewrites migration snapshots. Storage hashes do not change. `--rename` and `--delete` name fields by their schema names. `@map` on a field of a composite type is now refused, because it was always ignored. In the TypeScript builder, set a stored name with `.mongo({ field: '_id' })`. See `mongo-contracts-record-stored-field-names`, `mongo-orm-uses-field-names`, `mongo-statements-name-fields`, `mongo-composite-field-map-refused` and `mongo-typescript-stored-field-names` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.19/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.18-to-8.0.0-rc.19/). ([#30779](https://github.com/prisma/orm/pull/30779))

  Before:

  ```ts
  await db.orm.users.where({ _id: user._id }).update({ name: 'Ada' });
  ```

  After:

  ```ts
  await db.orm.users.where({ id: user.id }).update({ name: 'Ada' });
  ```

- **MongoDB contracts written in TypeScript get a collection validator.** A `defineContract` contract now gets the same closed `$jsonSchema` validator as a PSL contract, and its storage hash changes once. `defineContract` refuses what a validator cannot describe, such as an `_id` that can hold an array or null. MongoDB does not check existing documents when a validator is added, so fix documents the validator would refuse, then apply it with `prisma db update`, or with `prisma migration plan` and `prisma db migrate`. A collection shared by several models now gets a validator that accepts each of them; apply it the same way. See `mongo-typescript-contract-validator` and `mongo-shared-collection-validator` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.19/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.18-to-8.0.0-rc.19/). ([#30773](https://github.com/prisma/orm/pull/30773))

- **Each SQL ORM call is one `orm-call` activity, and ORM annotations live on it.** The statements an ORM call sends carry no user annotations, so a middleware that reads an annotation from a statement plan finds nothing; read it in `activityStarted` from the `orm-call` activity. The cache middleware caches an annotated ORM read as a whole, keyed by `cacheAnnotation({ key })` or by the call's content hash; `deriveKey` applies only to SQL builder queries. If your `deriveKey` separates tenants or users, give each annotated ORM read a tenant-prefixed `key`, or one tenant's cached ORM read can be served to another. A custom cache store holds `CachedValue` instead of `CachedRows`. A hand-built object passed to `orm()` that copies only `query` and `execute` now fails with `ORM.ACTIVITY_SOURCE_MISSING`. An ORM call still pending at `close()` now completes instead of rejecting. See `orm-annotations-on-the-call`, `cached-orm-reads-key-on-the-call`, `cache-store-holds-cached-values`, `orm-needs-a-runtime-queryable` and `close-lets-open-orm-calls-finish` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.19/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.18-to-8.0.0-rc.19/). ([#30749](https://github.com/prisma/orm/pull/30749))

  Before:

  ```ts
  async beforeEncode(plan) {
    const actor = auditAnnotation.read(plan);
    if (actor) log(actor);
  },
  ```

  After:

  ```ts
  async activityStarted(activity) {
    if (activity.kind !== 'orm-call') return;
    const actor = auditAnnotation.read(activity);
    if (actor) log(actor);
  },
  ```

- **Migration checks require the full effect of an operation, so plan unapplied migrations again.** The runner skips an operation only when its checks show the whole effect is already in place. On PostgreSQL, SQLite and MongoDB these checks now compare the full definition, not just a name. An `ops.json` written by an earlier release keeps its old checks: run `migration.ts` again for each migration that is not applied yet. On PostgreSQL, `this.setDefault` no longer takes `operationClass`; delete the option. Widening an `autoincrement()` column now also widens its sequence; for a migration already applied, run `ALTER SEQUENCE … AS bigint` yourself. `this.alterColumnType` with `using` on a column that already has the new type is refused; write the conversion as a `dataTransform`. See `setdefault-operation-class-derived`, `setdefault-has-no-postcheck`, the `postgres-postcheck-*` entries, `postgres-alter-column-type-unchanged-refused`, `postgres-autoincrement-sequence-follows-column-type`, `sqlite-postchecks-check-full-definition` and `mongo-postchecks-check-full-definition` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.19/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.18-to-8.0.0-rc.19/). ([#30752](https://github.com/prisma/orm/pull/30752))

- **A failed migration reports the runner's own error code.** `MIGRATION.RUNNER_FAILED` no longer exists. A failed apply reports codes such as `MIGRATION.SCHEMA_VERIFY_FAILED`, `MIGRATION.PRECHECK_FAILED` or `MIGRATION.POSTCHECK_FAILED`, with typed `meta.schemaIssues` and `meta.failedCheck`. On a control client, `dbInit`, `dbUpdate` and `migrate` take a required `invocation` option, and their failures are `CliStructuredError`s. See `runner-failures-report-own-codes` and `control-client-apply-takes-invocation` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.19/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.18-to-8.0.0-rc.19/). ([#30791](https://github.com/prisma/orm/pull/30791))

- **`prisma db schema --json` names a column's type `typeText`.** It holds the type as the database reports it, such as `integer`, in place of `nativeType`, and `resolvedNativeType` is gone. The tree output shows the same text. `CONTRACT.DEFAULT_INVALID` carries `meta.typeText` instead of `meta.nativeType`. See `db-schema-json-names-type-text` and `default-invalid-meta-type-text` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.19/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.18-to-8.0.0-rc.19/). ([#30777](https://github.com/prisma/orm/pull/30777))

- **String timestamp columns are filled with text.** The Postgres `temporal.*String` presets, and every `@updatedAt` field a `prisma7Schema(...)` contract reads, now fill the column with text instead of a `Date`. Re-emit the contract; only the execution hash changes. The `pg/timestamp-string@1` and `pg/timestamptz-string@1` codecs refuse a `Date` at runtime with `RUNTIME.ENCODE_FAILED`. See `string-timestamp-presets-write-text` and `string-timestamp-codecs-take-text-only` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.19/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.18-to-8.0.0-rc.19/). ([#30742](https://github.com/prisma/orm/pull/30742))

- **`using` is a reserved member of every ORM collection.** A custom collection class with its own member named `using` no longer compiles; rename it. See `orm-collection-member-using-reserved` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.19/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.18-to-8.0.0-rc.19/). ([#30717](https://github.com/prisma/orm/pull/30717))

- **Objects that implement client or transaction types need the new members.** Clients and transactions gain `query`, `execute`, `toSql` and other members (see Features). Code that only uses these types needs no change. Code that builds its own object of one of them, such as a test double, must add the new members. `supabase()` now creates its pool on the first query. See `client-query-and-to-sql` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.19/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.18-to-8.0.0-rc.19/) and `transaction-query-members` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.19/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.18-to-8.0.0-rc.19/). ([#30802](https://github.com/prisma/orm/pull/30802), [#30789](https://github.com/prisma/orm/pull/30789))

- **Extension authors: activities, codecs and generator functions.** `RuntimeActivity` is renamed `Activity` and now includes client activities, which an extension starts with `startActivityOn`; queryables and transactions carry an activity source. A codec implements `toWire`, `fromWire`, `toDataTypeValue` and `fromDataTypeValue` instead of `encode`, `decode`, `encodeJson` and `decodeJson`, and a data type's `read` replaces `toCanonicalForm`. A default function can no longer generate a value in the client; contribute a generator function instead, and stop registering the identifier generators the SQL family now registers. A SQL target declares the `uuid`, `cuid` and `nanoid` signatures with `sqlIntegerArgumentGeneratorFunctions`. See `runtime-activity-is-activity`, `activity-includes-client-activities`, `start-a-client-activity`, `runtime-connections-carry-an-activity-source`, `begin-transaction-on-takes-a-parent`, `transaction-activity-takes-a-parent`, `orm-runtime-objects-carry-an-activity-source`, `orm-annotations-on-the-call`, `cache-store-holds-cached-values`, `queryable-carries-the-activity-source`, `codecs-read-wire-and-data-type-values`, `data-types-own-parameter-limits`, `json-helpers-renamed`, `stored-form-helpers-renamed`, `projections-read-by-from-wire`, `empty-result-json-renamed-empty-result-wire`, `default-functions-lower-to-database-defaults-only`, `applicable-codec-ids-and-build-phases-removed`, `sql-family-registers-identifier-generators`, `sql-target-declares-integer-argument-generators`, `generator-signature-from-data-types`, `generator-function-field-length`, `build-contract-definition-takes-lookups`, `arg-binding-spec-label`, `one-of-refuses-data-type-value` and `text-data-types` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.19/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.18-to-8.0.0-rc.19/). ([#30706](https://github.com/prisma/orm/pull/30706), [#30749](https://github.com/prisma/orm/pull/30749), [#30750](https://github.com/prisma/orm/pull/30750), [#30780](https://github.com/prisma/orm/pull/30780), [#30742](https://github.com/prisma/orm/pull/30742), [#30792](https://github.com/prisma/orm/pull/30792))

- **Extension authors: type constructors, column types, contract types and MongoDB.** A type constructor's value argument is declared `{ kind: 'value', dataType }`, and the `string`, `boolean` and `stringArray` kinds are removed. Columns are compared by data type, so the type-name normalisers and `SqlTypeLookups` and `MongoTypeLookups` are removed, schema IR columns have `typeText`, and the Postgres and SQLite control adapters take the stack's data types. A codec whose output type depends on its type parameters declares a type function instead of `renderOutputType`, and `FieldTypesFromDomain` moves to `@prisma/orm-framework/contract/types`. A MongoDB model's storage records each field's stored name, and `deriveJsonSchema` is replaced by `deriveCollectionValidators`. See `value-arguments-name-a-data-type`, `value-argument-types-in-typescript`, `psl-and-print-helpers-take-data-types`, `composed-helpers-take-no-data-type-lookup`, `helper-codec-invariants`, `type-lookups-one-framework-type`, `type-name-normalisers-removed`, `introspected-type-text`, `schema-ir-column-type-text`, `default-resolver-takes-the-column`, `alter-type-postcheck-by-data-type`, `control-adapters-take-declared-data-types`, `resolved-sql-type-carries-the-data-type`, `typescript-contract-pack-type-slots`, `parameterized-output-types-declared-once`, `psl-interpreter-contract-capabilities`, `field-types-expression-removed`, `field-types-generic-moved`, `resolve-field-value-set-renamed`, `mongo-parameterized-output-types`, `family-codec-templates-render-no-literals`, `enum-block-written-values`, `mongo-model-storage-fields`, `mongo-validator-derivation-moves-to-mongo-contract`, `mongo-derive-json-schema-replaced-by-derive-collection-validators` and `aggregate-operation-using-reserved` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.19/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.18-to-8.0.0-rc.19/). The app-facing changes above also apply to extensions that build clients, write migrations or ship contracts. ([#30801](https://github.com/prisma/orm/pull/30801), [#30777](https://github.com/prisma/orm/pull/30777), [#30709](https://github.com/prisma/orm/pull/30709), [#30747](https://github.com/prisma/orm/pull/30747), [#30790](https://github.com/prisma/orm/pull/30790), [#30779](https://github.com/prisma/orm/pull/30779), [#30733](https://github.com/prisma/orm/pull/30733), [#30773](https://github.com/prisma/orm/pull/30773), [#30717](https://github.com/prisma/orm/pull/30717))

## Features

- `@onCreate(fn())` and `@onUpdate(fn())` set the values the client generates, and each function resolves for the column's codec: `uuid()` works on `String`, `VarChar(n)`, `Char(n)` and `Uuid`. A column may have both a database `@default` and a generator. The TypeScript builder has `.onCreate(gen.uuid(7))` and `.onUpdate(gen.now())`. ([#30780](https://github.com/prisma/orm/pull/30780))
- Every Postgres date and time type has a `now()` generator, including `date`, `time` and `timetz`, so `@updatedAt` works on `@db.Date`, `@db.Time` and `@db.Timetz`. A generator on an optional field generates a value the client leaves out and stores an explicit `null`. ([#30742](https://github.com/prisma/orm/pull/30742))
- ``Raw(sql`ltree`)`` declares a column of a database type no data type in the stack knows, on Postgres and SQLite. Migrations create it from the text, `db verify` compares that text with the database, and the ORM reads and writes its values as `unknown`. The TypeScript builder has ``type.Raw(sql`...`)`` and ``rawColumn(sql`...`)``. ([#30745](https://github.com/prisma/orm/pull/30745), [#30801](https://github.com/prisma/orm/pull/30801))
- A Prisma 7 schema with `Unsupported(...)` fields now loads through `prisma7Schema()`. Each such field becomes a raw column with no field on the model, as in Prisma 7's client. ([#30788](https://github.com/prisma/orm/pull/30788))
- A Prisma 7 schema with `@updatedAt` beside `@default(now())`, or with a generator on an optional field, now loads, signs and verifies against the database Prisma 7 built. ([#30742](https://github.com/prisma/orm/pull/30742))
- A client can be created with no database. `db.toSql(plan)` renders any plan as `{ sql, params }`, and `db.query(plan)` and `db.execute(plan)` run a plan directly. `postgres()`, `postgresServerless()`, `sqlite()` and `supabase()` take `mode: 'strict' | 'permissive'`. ([#30802](https://github.com/prisma/orm/pull/30802))
- Every SQL client takes custom collection classes as the `collections` option, and uses them on `db.orm`, on every transaction's `tx.orm`, on serverless connections and on Supabase role-bound clients. ([#30776](https://github.com/prisma/orm/pull/30776))
- A transaction offers the client's query members (`sql`, `orm`, `raw`, `prepare`, `query`, `execute`) on every SQL client. A Supabase role-bound client gains `prepare`, and SQLite's `db.orm` gains `fragment`. ([#30789](https://github.com/prisma/orm/pull/30789))
- Packages contribute collection methods computed from a model, under `using`. The Postgres package adds a search method for each full-text index, such as `db.orm.public.Post.using.post_search(query)`, and pgvector adds a nearest-neighbour search for each vector field. The methods chain with `where`, `orderBy` and `limit`. ([#30717](https://github.com/prisma/orm/pull/30717))
- Middleware sees each SQL ORM call as one `orm-call` activity, with its statements as children, and can answer the whole call through `intercept.onActivity`. The cache middleware uses this to cache an annotated ORM read as a whole, so a cache hit sends no statement. ([#30706](https://github.com/prisma/orm/pull/30706), [#30749](https://github.com/prisma/orm/pull/30749))
- ORM filters and writes take each field's input type, so a `Varchar<50>`, `Char<36>` or `Numeric<10, 2>` field accepts a plain string in `where`, `create`, `update` and the other write methods. ([#30709](https://github.com/prisma/orm/pull/30709))
- A `pg.enum` column can name a `native_enum` declared in another namespace, such as `pg.enum(auth.OrderStatus)`. ([#30721](https://github.com/prisma/orm/pull/30721))
- `prisma contract infer` reads each column's type from the data types of the configured target and extensions. It writes the shortest matching type constructor, and when columns have types no pack declares, it fails once and lists every one of them instead of writing a schema that cannot emit. New `Bit`, `VarBit` and `Interval` type constructors let those columns infer. ([#30735](https://github.com/prisma/orm/pull/30735))
- `prisma db verify` and the migration planner compare column types as data types with their parameters, so `numeric(10)` matches `numeric(10,0)`. A database column of a type no configured pack declares gets a message that says so. ([#30777](https://github.com/prisma/orm/pull/30777))
- A SQL `@@discriminator` field may be a `Char(n)` or `VarChar(n)` column on Postgres, or a `sql.String(n)` column on SQLite. ([#30792](https://github.com/prisma/orm/pull/30792))

## Fixes

- A hand-written `setDefault` that changes an existing default is applied instead of skipped, and the runner no longer skips an operation because an object of the same name but another definition exists. ([#30752](https://github.com/prisma/orm/pull/30752))
- Widening a Postgres `autoincrement()` column from `int4` to `int8` now also widens its sequence, which used to stop at 2147483647. ([#30752](https://github.com/prisma/orm/pull/30752))
- When a raw SQL default fails the schema check because the database stores it in another form, the error shows both texts and the `sql` literal to write. ([#30740](https://github.com/prisma/orm/pull/30740))
- The MongoDB ORM's typed `where` accepts `null`, an empty list and a whole list on list fields, and `null` on a nullable field. A `null` filter on a list field matches only a null or missing list, not a list that holds a null item. ([#30769](https://github.com/prisma/orm/pull/30769))
- A MongoDB PSL contract with a composite type that contains itself now emits, where it failed with `Maximum call stack size exceeded`. ([#30733](https://github.com/prisma/orm/pull/30733))
- A MongoDB collection that stores several unrelated models gets a validator that accepts all of them, where it described only the last model. ([#30773](https://github.com/prisma/orm/pull/30773))
- An enum field inside a value object is typed by its enum's members, as an enum field of a model is. ([#30747](https://github.com/prisma/orm/pull/30747))
- The language server no longer leaves an unhandled rejection when it removes a file watcher after the editor connection has closed. ([#30787](https://github.com/prisma/orm/pull/30787))
- A cache store's `get` and `unset` take optional fields, so code that calls a store directly passes only the fields it needs, where it had to pass `undefined` for the others. `cache.invalidate` and `cacheAnnotation` accept `undefined` for their optional fields under `exactOptionalPropertyTypes`. Stores written against the old shape still fit. ([#30822](https://github.com/prisma/orm/pull/30822))

## v8.0.0-rc.18

Raw SQL in a contract is now always a `sql` literal or value, a full-text index can span several weighted fields and is searched from the ORM by naming it, and middleware observes each statement and transaction as an activity. PSL gains mixins, the SQL ORM gains `whereUnique` and `firstOrThrow`, and MongoDB migrations carry out `--rename`.

The upgrade recipes for this hop: the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.18/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.17-to-8.0.0-rc.18/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.18/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.17-to-8.0.0-rc.18/). Each breaking change below names the change ids to look for in them.

## Breaking changes

- **Raw SQL in a contract is a `sql` literal.** In PSL, `@@index(where:)`, `@@index(expression:)`, `@@fullTextIndex(where:)`, `@@check(expression:)` and a policy's `using` and `withCheck` take a `sql` literal, and a quoted string is refused with `PSL_VALUE_TYPE_INCOMPATIBLE`. The app recipe ships a script that rewrites every `.prisma` file. In a TypeScript contract the same fields take a `sql` value, and a string does not compile; migration files keep strings. A text with shared indentation, blank lines at its ends or CRLF line breaks is stored as its canonical text, which changes the storage hash once. See `raw-sql-is-a-sql-literal`, `builder-raw-sql-is-a-sql-value`, `psl-storage-hash-may-change-once` and `ts-storage-hash-may-change-once` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.18/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.17-to-8.0.0-rc.18/). ([#30550](https://github.com/prisma/orm/pull/30550), [#30558](https://github.com/prisma/orm/pull/30558))

  Before:

  ```prisma
  @@index([email], where: "(archived_at IS NULL)", name: "users_email_active")
  ```

  After:

  ```prisma
  @@index([email], where: sql`(archived_at IS NULL)`, name: "users_email_active")
  ```

- **Middleware hooks are activity hooks.** The runtime runs every statement and transaction as an activity. `beforeQuery` and `beforeExecute` become `beforeEncode`; `interceptQuery` and `interceptExecute` become `intercept.onQuery` and `intercept.onExecute`; `afterQuery` and `afterExecute` become `activityEnded`; `afterTransaction` becomes `activityFinalized`. `RuntimeMiddlewareContext` is now `ActivityContext`, and `ctx.planExecutionId` is replaced by `activity.id`. `activityEnded` also fires for a statement the caller stopped reading and for one that failed before it ran, so a metrics middleware checks `result.outcome`. See `middleware-hooks-are-activity-hooks` and `every-started-statement-is-ended-and-finalized` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.18/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.17-to-8.0.0-rc.18/), and `statement-runners-replace-middleware-runners` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.18/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.17-to-8.0.0-rc.18/). ([#30703](https://github.com/prisma/orm/pull/30703))

  Before:

  ```ts
  async afterQuery(plan, result, ctx) {
    if (result.latencyMs > 250) ctx.log.warn({ sql: plan.sql, rowCount: result.rowCount });
  },
  ```

  After:

  ```ts
  async beforeEncode(plan, ctx) {
    ctx.state(statementSql)['sql'] = plan.sql;
  },
  async activityEnded(activity, result, ctx) {
    if (result.kind !== 'statement' || result.latencyMs <= 250) return;
    ctx.log.warn({
      sql: ctx.state(statementSql)['sql'],
      ...(result.returns === 'rows' ? { rowCount: result.rowCount } : {}),
    });
  },
  ```

- **A full-text index is stored as data.** `@@fullTextIndex` and `fullTextIndex` store an index of type `fullText` with its columns, weight groups and language, not a SQL expression. The schema source does not change, but the index's generated name and the storage hash do: re-emit the contract and run `prisma migration plan`, which renames the index in place. Avoid `db update` for a large index, because it drops and rebuilds it. See `re-emit-contracts-with-a-full-text-index` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.18/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.17-to-8.0.0-rc.18/) and `render-full-text-index-document-takes-a-definition` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.18/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.17-to-8.0.0-rc.18/). ([#30562](https://github.com/prisma/orm/pull/30562))

  Before:

  ```json
  { "expression": "to_tsvector('english', \"title\")", "name": "post_title_search_724b05e5", "type": "gin" }
  ```

  After:

  ```json
  { "columns": ["title"], "name": "post_title_search_e0dd1131", "options": { "language": "english", "weightGroups": [["title"]] }, "type": "fullText" }
  ```

- **A base model lists its variants by discriminator value.** In `contract.json` and `contract.d.ts`, a polymorphic base's `variants` is keyed by discriminator value, and each entry names the variant model and its namespace. A contract in the previous form is refused with `CONTRACT.VALIDATION_FAILED`. Re-emit the contract and rewrite `variants` in the snapshots under `migrations/snapshots/`; the storage hash does not change. See `re-emit-contracts-with-polymorphic-models` and `read-variants-by-discriminator-value` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.18/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.17-to-8.0.0-rc.18/). ([#30696](https://github.com/prisma/orm/pull/30696))

  Before:

  ```json
  "variants": { "Bug": { "value": "bug" }, "Feature": { "value": "feature" } }
  ```

  After:

  ```json
  "variants": { "bug": { "model": "Bug", "namespace": "public" }, "feature": { "model": "Feature", "namespace": "public" } }
  ```

- **The SQL ORM client accepts only field names.** Every name passed to the SQL ORM client must be a field of the model, or of the variant the collection is narrowed to; any other name, including a column name that differs from its field name, throws `ORM.FIELD_UNKNOWN`. Rows no longer carry a column no field maps. See `orm-refuses-names-that-are-not-fields` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.18/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.17-to-8.0.0-rc.18/). ([#30667](https://github.com/prisma/orm/pull/30667))

  Before:

  ```ts
  await db.orm.Post.where({ user_id: 1 }).all();
  ```

  After:

  ```ts
  await db.orm.Post.where({ userId: 1 }).all();
  ```

- **The query fragment types are renamed, and a fragment is made from the model's root collection.** `Fragment` is now `QueryFragment` and `FieldFragment` is now `DeclaredFieldsFragment`. `collection.fragment(body)` throws `ORM.ARGUMENT_INVALID` on a collection with chained calls, which it used to ignore; chain on the collection directly, or move the calls into the fragment's body. See `fragment-types-are-renamed` and `fragment-is-made-from-the-root-collection` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.18/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.17-to-8.0.0-rc.18/). ([#30652](https://github.com/prisma/orm/pull/30652), [#30673](https://github.com/prisma/orm/pull/30673))

  Before:

  ```ts
  const recentSummary = db.orm.public.Post.orderBy((p) => p.id.desc()).fragment((posts) =>
    posts.select('id', 'title'),
  );
  ```

  After:

  ```ts
  const recentSummary = db.orm.public.Post.fragment((posts) =>
    posts.orderBy((p) => p.id.desc()).select('id', 'title'),
  );
  ```

- **`migration plan` asks before a lossy type change, and writes placeholders only when asked.** On Postgres and SQLite, a type change that can lose values fails with `CLI.CONSENT_REQUIRED` where nobody can answer, until `--convert <Model.field>` (write the conversion yourself) or `--delete <Model.field>` (accept the database's cast) answers it. A new required field gets a temporary value in existing rows; pass `--backfill <Model.field>` to fill them yourself. In a hand-written Postgres `migration.ts`, `alterColumnType` takes `type` and `using` directly instead of an `options` object. See `lossy-type-changes-ask`, `placeholders-only-when-asked` and `postgres-alter-column-type-plain-options` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.18/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.17-to-8.0.0-rc.18/). ([#30695](https://github.com/prisma/orm/pull/30695))

- **Removing a field from a MongoDB model asks first.** The plan now removes the field from every document that holds it, and `migration plan` and `db update` ask about it; add `--delete <Model>.<field>`, or `--rename` if the field was renamed, to scripts and CI. A MongoDB plan's preview writes `db.getCollection("users")` where it wrote `db.users`, and `node migration.ts` uses the config that owns the migration. See `mongo-removed-field-asks`, `mongo-preview-get-collection` and `migration-ts-finds-its-config` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.18/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.17-to-8.0.0-rc.18/). ([#30691](https://github.com/prisma/orm/pull/30691))

- **A Prisma 7 schema's `@ignore` and `@@ignore` objects stay in the contract.** `prisma7Schema()` keeps their columns, tables, keys and indexes in storage, so a schema that uses them gets a new storage hash, and a schema that loaded only because they were dropped can be refused. Emit the contract, then sign each database, or plan a migration first if Prisma 8 already manages your migrations. See `prisma7-ignore-keeps-storage` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.18/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.17-to-8.0.0-rc.18/). ([#30672](https://github.com/prisma/orm/pull/30672))

- **Top-level PSL declarations belong to the default namespace.** A top-level declaration and one inside `namespace public { … }` on Postgres share one set of names, so the same name declared both ways is `PSL_DUPLICATE_DECLARATION`, and a top-level declaration cannot be named like the default namespace (`public`, or `unbound` on SQLite and MongoDB). See `psl-default-namespace-duplicate-declaration` and `psl-default-namespace-name-is-reserved` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.18/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.17-to-8.0.0-rc.18/). ([#30700](https://github.com/prisma/orm/pull/30700))

- **Stricter types for TypeScript contracts and the SQL ORM.** A contract built with `defineContract` types its namespaces with exactly the keys it has at runtime, and its ORM rows with each field's codec type instead of `unknown`. A model with no fields has no keys, so reading or writing one fails to compile; generic update code types its data as `ScalarUpdateInput`. `conflictOn`, `connect` and `disconnect` no longer accept `null` for a nullable unique column, and `prepared.all` and `prepared.aggregate` must be called on the `prepared` object. See `typescript-contract-namespace-keys`, `model-with-no-fields-has-no-keys`, `generic-update-data-uses-update-input-type`, `unique-criterion-rejects-null` and `prepared-all-and-aggregate-need-their-receiver` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.18/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.17-to-8.0.0-rc.18/). ([#30663](https://github.com/prisma/orm/pull/30663), [#30705](https://github.com/prisma/orm/pull/30705), [#30670](https://github.com/prisma/orm/pull/30670))

- **`db.nativeEnums` lists native enum types only.** A domain enum (`enum` block or `enumType()`) is no longer listed there; read it through `db.enums`, which holds its values as a query returns them. See `native-enums-leave-out-domain-enums` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.18/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.17-to-8.0.0-rc.18/). ([#30661](https://github.com/prisma/orm/pull/30661))

- **A MongoDB enum member must be written as its codec stores it.** A member that your own codec stores as a value it reads back differently is refused, with a message that says what to write. The built-in MongoDB codecs are not affected. See `mongo-enum-member-written-as-stored` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.18/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.17-to-8.0.0-rc.18/). ([#30711](https://github.com/prisma/orm/pull/30711))

- **Extension authors: SQL ORM collection state, MongoDB migration operations and the PSL symbol table changed.** `CollectionState` requires `tables`, built with `createCollectionTables`, and names a variant by its discriminator value. The MongoDB DDL alphabet gains `RenameCollectionCommand`, and `MongoDataTransformOperation` is now `MongoDmlOperation`. `buildSymbolTable` requires `defaultNamespaceId`, and the symbol table places top-level declarations in its default namespace. See `collection-state-carries-tables`, `sql-orm-state-names-a-variant-by-value`, `mongo-ddl-rename-collection`, `mongo-dml-operations` and `symbol-table-has-no-top-level` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.18/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.17-to-8.0.0-rc.18/). ([#30646](https://github.com/prisma/orm/pull/30646), [#30696](https://github.com/prisma/orm/pull/30696), [#30691](https://github.com/prisma/orm/pull/30691), [#30700](https://github.com/prisma/orm/pull/30700))

## Features

- PSL mixins: declare shared fields, attributes or enum members once with `model mixin`, `enum mixin` or the mixin form of another block, and include them with `+Name`. The language server completes, navigates to, hovers, renames and colours them. ([#30675](https://github.com/prisma/orm/pull/30675), [#30694](https://github.com/prisma/orm/pull/30694), [#30679](https://github.com/prisma/orm/pull/30679), [#30681](https://github.com/prisma/orm/pull/30681))
- A Postgres full-text index can cover several fields in weight groups, strongest first: `@@fullTextIndex([[title, subtitle], body], name: "post_search")`. ([#30562](https://github.com/prisma/orm/pull/30562))
- ORM `where` and `orderBy` callbacks receive `{ fns, indexes }` as a second argument, so a query can search a weighted full-text index by naming it: `fns.fullTextMatches(indexes.post_search, q)` and `fns.fullTextRank(indexes.post_search, q)`. ([#30676](https://github.com/prisma/orm/pull/30676))
- `whereUnique` on SQL ORM collections addresses at most one record by a unique key; a many-record call after it, such as `all()` or `limit()`, is a compile error. ([#30670](https://github.com/prisma/orm/pull/30670))
- `firstOrThrow()` on SQL and MongoDB ORM collections and on the SQL prepared view reads one row with `LIMIT 1` and rejects with `RUNTIME.NO_ROWS` when nothing matches. ([#30644](https://github.com/prisma/orm/pull/30644))
- On MongoDB, `migration plan` and `db update` carry out `--rename`: a model rename renames its collection and keeps its documents, indexes and validator, and a field rename renames the field in every document. ([#30691](https://github.com/prisma/orm/pull/30691))
- `postgres()`, `postgresServerless()`, `sqlite()` and `supabase()` take a `log` option, so lint warnings, contract-marker warnings and errors swallowed from middleware hooks reach your logger. ([#30707](https://github.com/prisma/orm/pull/30707))
- A polymorphic base can have variants in other namespaces: `@@base(a.Task, "chore")`. ([#30696](https://github.com/prisma/orm/pull/30696))
- The `sql` tag interpolates other `sql` values, so predicates compose as `` sql`${owner} AND deleted_at IS NULL` `` instead of joined strings. ([#30558](https://github.com/prisma/orm/pull/30558))
- `prisma migration plan` writes a contract's raw SQL into `migration.ts` as `sql` values, as a TypeScript contract writes it. ([#30677](https://github.com/prisma/orm/pull/30677))
- The PSL language server renames symbols, and go-to-definition, hover, find references and rename work on the entity name inside a type-constructor argument, such as `OrderStatus` in `pg.enum(OrderStatus)`. ([#30633](https://github.com/prisma/orm/pull/30633), [#30659](https://github.com/prisma/orm/pull/30659))

## Fixes

- `prisma db verify --strict` passes on a database Prisma 7 built, and `prisma contract infer` no longer prints a model for Prisma 7's `_prisma_migrations` table. ([#30671](https://github.com/prisma/orm/pull/30671))
- A repeated `db update` on a MongoDB database with a time-series collection no longer fails with "Cannot change immutable collection option 'timeseries'". ([#30691](https://github.com/prisma/orm/pull/30691))
- The `budgets()` middleware enforces `maxRows` on the rows a query returns; the check never ran before, so a read over the limit now fails with `BUDGET.ROWS_EXCEEDED`. ([#30703](https://github.com/prisma/orm/pull/30703))
- `update({})` resolves the first matching row and `updateAll({})` yields the matching rows, where they returned `null` and no rows. ([#30680](https://github.com/prisma/orm/pull/30680))
- Two enum members are refused as duplicates only when their stored values are equal, so dates a millisecond apart and distinct object members are accepted. ([#30661](https://github.com/prisma/orm/pull/30661))
- A migration that makes a field required while rows have no value for it fails with a summary that counts those rows and names the fix. ([#30695](https://github.com/prisma/orm/pull/30695))

## v8.0.0-rc.17

Migrations no longer lose data without being told to: `prisma migration plan` and `prisma db update` ask about each model or field a plan would drop, answered with `--delete` or with the new `--rename`, which keeps the rows. The ORM client gains row locks, `apply` and `scope` are renamed to `with` and `fragment`, and `db.enums` holds each member as a query returns it.

The upgrade recipes for this hop: the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.17/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.16-to-8.0.0-rc.17/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.17/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.16-to-8.0.0-rc.17/). Each breaking change below names the change ids to look for in them.

## Breaking changes

- **`--confirm` no longer consents to data loss.** `prisma migration plan` and `prisma db update` ask one question for each model, field or table a plan would lose data from, before they write or apply anything. Answer with `--delete <subject>` to let the data go, or `--rename <old>:<new>` to keep it. `db update` also asks before an operation that widens who can read or write a model's rows, such as dropping a row-level-security policy, answered with `--allow <Model>`. Where nobody can answer, the command fails with `CLI.CONSENT_REQUIRED`, whose `nextActions` give the flags. Replace each `--confirm` in scripts and CI. See `migration-plan-refuses-data-loss` and `db-update-confirm-no-longer-consents` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.17/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.16-to-8.0.0-rc.17/). ([#30648](https://github.com/prisma/orm/pull/30648))

  Before:

  ```bash
  prisma db update --confirm appdb
  ```

  After:

  ```bash
  prisma db update --delete Legacy --rename User.name:User.fullName
  ```

- **`destructive` now means data loss.** Dropping an index, a constraint, a check, a default or a native enum type, Postgres `setNotNull`, and type changes that keep every value are now `widening` operations, and no longer ask for consent. A `migration.ts` no database has applied yet writes a different `ops.json` and `migrationHash` when run again. See `non-data-drops-are-widening` and `destructive-means-data-loss` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.17/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.16-to-8.0.0-rc.17/). ([#30638](https://github.com/prisma/orm/pull/30638), [#30648](https://github.com/prisma/orm/pull/30648))

- **The control API answers questions through a callback.** `executeMigrationPlanCommand`, `executeDbUpdate` and the control client's `dbUpdate` require an `answerQuestions` callback, and lose `consent`. `acceptDataLoss: true` no longer covers access widening; pass `acceptAccessWidening: true` too. The errors `MIGRATION.DESTRUCTIVE_CHANGES` and `MIGRATION.CONSENT_PLAN_MISMATCH` are no longer raised. See `control-api-answer-questions` and `consent-errors-removed` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.17/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.16-to-8.0.0-rc.17/). ([#30648](https://github.com/prisma/orm/pull/30648))

- **The collection method `apply` is now `with`, and `scope` is now `fragment`.** A reusable function from a collection to a collection is a query fragment, made with `db.orm.fragment(...)` or `collection.fragment(...)` and run with `collection.with(...)`. The types `Scope`, `FieldScope` and `ScopeFacts` are now `Fragment`, `FieldFragment` and `FragmentFacts`. This applies to the SQL ORM client only. See `collection-apply-is-now-with` and `orm-scope-is-now-fragment` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.17/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.16-to-8.0.0-rc.17/). ([#30635](https://github.com/prisma/orm/pull/30635), [#30647](https://github.com/prisma/orm/pull/30647))

  Before:

  ```ts
  const postSummary = db.orm.public.Post.scope((posts) => posts.select('id', 'title').include('user'));
  const posts = await db.orm.public.Post.apply(notDeleted).apply(postSummary).all();
  ```

  After:

  ```ts
  const postSummary = db.orm.public.Post.fragment((posts) => posts.select('id', 'title').include('user'));
  const posts = await db.orm.public.Post.with(notDeleted).with(postSummary).all();
  ```

- **`db.enums` holds each member as a query returns it.** A member whose codec stores another form in `contract.json` changes: a bigint member is a `bigint`, a date member a `Date` or a Temporal value, a byte member a `Uint8Array`, and a NaN or infinite float member a number. `has()`, `nameOf()` and `ordinalOf()` now find a value read from the database. Remove conversions your code applied to these members, and re-emit the contract. Code that builds the MongoDB ORM itself with `mongoOrm()` or `createMongoCollection()` must pass the enum accessors. See `db-enums-members-hold-read-values` and `mongo-orm-takes-enum-accessors` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.17/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.16-to-8.0.0-rc.17/). ([#30628](https://github.com/prisma/orm/pull/30628))

  Before:

  ```ts
  // Level is @@type("pg/int8@1") with Low = "1"
  db.enums.public.Level.members.Low; // "1"
  ```

  After:

  ```ts
  db.enums.public.Level.members.Low; // 1n
  ```

- **Enum members and values must be written as the database stores them.** A Postgres `numeric` or `inet` enum member written in a form Postgres prints differently, such as `"01.5"` or `"10.0.0.1/32"`, is refused, and the message says what to write. Enums can no longer use codecs whose values never equal a member: `pg/timestamp-string@1`, `pg/timestamptz-string@1`, `pg/bytea@1`, `pg/tsquery@1`, `pg/json@1`, and on MongoDB `mongo/json@1` and `mongo/bson@1`, plus PSL enums on BSON types the collection validator cannot list. See `ts-enum-members-written-as-stored`, `psl-enum-members-written-as-stored`, `enum-codecs-refused`, `enum-json-codec-refused` and `psl-enum-bson-types-refused` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.17/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.16-to-8.0.0-rc.17/). ([#30628](https://github.com/prisma/orm/pull/30628))

  Before:

  ```prisma
  enum Ratio {
    @@type("pg/numeric@1")
    Half = "01.5"
  }
  ```

  After:

  ```prisma
  enum Ratio {
    @@type("pg/numeric@1")
    Half = "1.5"
  }
  ```

- **Contracts from a Prisma 7 schema state the constraint names Prisma 7 chose.** `prisma7Schema(...)` now writes the name of each primary key and foreign key whose Prisma 7 name differs from the one Prisma 8 derives. A contract with such a constraint gets a new storage hash: re-emit, then sign the database, plan a migration or run `db update`, depending on who manages it. See `prisma7-schema-states-constraint-names` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.17/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.16-to-8.0.0-rc.17/). ([#30606](https://github.com/prisma/orm/pull/30606))

- **The CHECK constraint on an enum list column compares in the column's own type.** The constraint's expression and name change, so re-emit and apply a migration that replaces it. See `enum-list-check-compares-in-column-type` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.17/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.16-to-8.0.0-rc.17/). ([#30628](https://github.com/prisma/orm/pull/30628))

- **Each foreign key in `contract.json` names the index that backs it.** A new `index` field on each foreign key says whether an index, the primary key or a unique constraint serves its lookups, so every SQL contract with a foreign key gets a new storage hash. Re-emit, then follow `migration plan`'s advice: write an empty migration with `prisma migration new --from <hash>`, or run `prisma db sign` on a database you manage with `db init` or `db update`. Two related changes can alter your database: a partial index, or an index with a non-default `type` or `options`, no longer counts as a relation's backing index, so `migration plan` creates one beside it; and an unnamed `@@index` on exactly the columns of a unique constraint or the primary key is left out of the contract, so `migration plan` drops it. To keep the database as it is, write `index: "<name>"` on the relation, or give the plain index a `name`. See `foreign-keys-name-their-backing-index`, `partial-or-typed-index-no-longer-backs-a-foreign-key` and `unnamed-index-on-unique-columns-left-out` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.17/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.16-to-8.0.0-rc.17/). ([#30561](https://github.com/prisma/orm/pull/30561))

  ```prisma
  author User @relation(fields: [authorId], references: [id], index: "post_author_live")
  ```

- **MongoDB PSL writes an index's sort direction as `sort(field, direction)`.** The old `field(sort: Desc)` form is no longer accepted in `@@index`, `@@unique` and `@@textIndex`. The database index does not change. See `mongo-index-sort-function` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.17/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.16-to-8.0.0-rc.17/). ([#30636](https://github.com/prisma/orm/pull/30636))

  Before:

  ```prisma
  @@index([createdAt(sort: Desc), authorId])
  ```

  After:

  ```prisma
  @@index([sort(createdAt, Desc), authorId])
  ```

- **Extension authors: migration planners take statements and report what they lose.** A planner's `plan(...)` takes required `statements` and `origin`, and its success result carries `appliedStatements`, `dataLoss` and `accessWidening`. `ControlFamilyInstance` requires `storageNameOf`. `plannerSuccess` takes `appliedStatements` and the subjects lists. See the planner entries in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.17/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.16-to-8.0.0-rc.17/). ([#30638](https://github.com/prisma/orm/pull/30638), [#30648](https://github.com/prisma/orm/pull/30648))

- **Extension authors: enum accessors read members through codecs.** `buildNamespacedEnums()` and `buildEnumsMapForNamespace()` take a codec lookup. A codec an enum may use must declare the `equality` trait, and can refuse enums with `enumRefusal`. `decodeJsonIntegerText` refuses leading zeros and negative zero. A target facade's `defineContract` carries an `Enums` type parameter. `CollectionState` has a required `locking` key. See the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.17/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.16-to-8.0.0-rc.17/). ([#30628](https://github.com/prisma/orm/pull/30628), [#30555](https://github.com/prisma/orm/pull/30555))

- **Extension authors: foreign keys name their backing index.** Regenerate bundled SQL contracts that have a foreign key; their storage hash changes. A bundled relation with `index: false` whose model has a key or index starting with its columns names it with `index: "<name>"`. `materializeForeignKeysAndIndexes()` takes one object, and `backingIndexColumnKeys()`, `isBackedByColumnKeys()` and `BackingIndexCandidates` are removed. See the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.17/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.16-to-8.0.0-rc.17/). ([#30561](https://github.com/prisma/orm/pull/30561))

## Features

- `prisma migration plan` and `prisma db update` accept `--rename <old>:<new>`, repeatable, to rename a model or a field and keep its rows instead of dropping and creating its table or column. On MongoDB, renames are refused in this release. ([#30638](https://github.com/prisma/orm/pull/30638))
- ORM collections lock the rows a read selects with `forUpdate()`, `forNoKeyUpdate()`, `forShare()` and `forKeyShare()`, each with optional `nowait` or `skipLocked`. Re-emit the contract to pick up the capabilities they need. ([#30555](https://github.com/prisma/orm/pull/30555))
- Giving an existing integer column `@default(autoincrement())` now plans a sequence that starts past the column's current maximum, where it used to plan nothing. ([#30606](https://github.com/prisma/orm/pull/30606))
- A relation can name the index, unique constraint or primary key that backs its foreign key with `index: "<name>"`, so no extra index is created. `prisma contract emit` warns when two named indexes of a table are identical (`PN_INDEX_DUPLICATE`), or when a named plain index has the same columns as a unique constraint or the primary key (`PN_INDEX_REDUNDANT`). ([#30561](https://github.com/prisma/orm/pull/30561))

## Fixes

- When a contract change needs no database change, `prisma migration plan` explains why and names the command to run next, instead of suggesting `db verify --schema-only`. ([#30639](https://github.com/prisma/orm/pull/30639))
- Dropping a constraint of a table with a long name no longer fails: Prisma 8 derives the name Postgres stores for it. ([#30606](https://github.com/prisma/orm/pull/30606))
- An `inet` enum list column takes host addresses such as `127.0.0.1`; its CHECK constraint refused every one. ([#30628](https://github.com/prisma/orm/pull/30628))
- A `numeric` default with a leading zero, or an `inet` default in a form Postgres prints differently, is stored as Postgres prints it, so `db init`, `db update` and `db migrate` apply it instead of failing schema verification. ([#30628](https://github.com/prisma/orm/pull/30628))
- The MongoDB ORM accepts writes of enum values whose stored form is not the value, such as bigint and date members. ([#30628](https://github.com/prisma/orm/pull/30628))

## v8.0.0-rc.16

This release moves the toolchain to `@prisma/cli-engine` 0.6.3, which shares one ArkType copy with the Prisma ORM packages. With engine 0.6.2, a fresh Bun install could resolve two ArkType copies, and `prisma orm init` and `prisma contract emit` then failed on a valid contract. A `@default` that PSL refuses is now reported at the written value, with a message that says what to write instead.

The upgrade recipes for this hop: the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.16/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.15-to-8.0.0-rc.16/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.16/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.15-to-8.0.0-rc.16/). Each breaking change below names the change id to look for in them.

## Breaking changes

- **The toolchain requires `@prisma/cli-engine` 0.6.3.** A project or extension that pins `@prisma/cli-engine` itself must move the pin from `0.6.2` to `0.6.3`. The engine's commands and output do not change: its only change is that it accepts ArkType `^2.2.7` instead of exactly `2.2.3`. See `engine-pin-moves-to-0-6-3` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.16/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.15-to-8.0.0-rc.16/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.16/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.15-to-8.0.0-rc.16/). ([#30632](https://github.com/prisma/orm/pull/30632))

- **`@default` diagnostics point at the written value and say what to write.** `PSL_VALUE_TYPE_INCOMPATIBLE` and `PSL_INVALID_LITERAL` from `@default` now point at the written value, or at the list element they name, not at the whole attribute. A refusal starts with what to write instead: `count Int @default([1])` now reports `Expected a number; got a list`, where it reported `pg/int4 has no cast from a list; it casts from pg/int2`. A wrong argument to a default function, such as `@default(uuid(5))`, is reported at that argument. The codes do not change, and schemas and contracts do not change; only code that asserts a diagnostic's text or location must change. See `default-refusals-point-at-the-written-value`, `default-refusals-say-what-to-write` and `function-call-arguments-keep-their-diagnostics` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.16/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.15-to-8.0.0-rc.16/). ([#30539](https://github.com/prisma/orm/pull/30539))

- **Extension authors: the stack's data types travel as one `dataTypes` pair.** `ControlStack`, `ContractSourceContext`, the PSL interpreter inputs, `SqlPslBuildContext` and `DefaultMappingOptions` replace `dataTypeLookup` and `dataTypeEntries` with `dataTypes: DataTypeSupport`, and attribute spec contexts and `createBinder` take `dataTypes` too. `entryForTag`, `WrittenValue` and `DataTypeSupport` move to `@internal/framework-components/authoring`. A tagged literal's canonical value is its text: `parseJsonBody` is now `parseJsonText`, and `TaggedLiteralExprAst.body()` is now `text()`. See the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.16/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.15-to-8.0.0-rc.16/). ([#30539](https://github.com/prisma/orm/pull/30539))

## Fixes

- With Bun, `prisma orm init` and `prisma contract emit` no longer fail with `CONTRACT.VALIDATION_FAILED` on a valid contract. Engine 0.6.3 and the Prisma ORM packages now resolve one ArkType copy. ([#30632](https://github.com/prisma/orm/pull/30632))

## v8.0.0-rc.15

In this release, each column in a SQL contract names its data type, such as `pg/text`, in place of the type name the database prints. One script and `prisma db sign` upgrade a project. Codecs now check every value a contract stores, and a field's type in the contract matches its column. Custom collection classes keep their methods through the chain, and scopes let you share a piece of a query across models. The typed SQL builder can lock the rows a select reads. Middleware gains an `afterTransaction` stage, and the cache middleware gains invalidation. A hand-written migration can rename a table with `this.renameTable`. Lists can hold `null` elements. The PSL language server adds hover, go to definition and find references.

The upgrade recipes for this hop: the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.15/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.14-to-8.0.0-rc.15/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.15/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.14-to-8.0.0-rc.15/). Each breaking change below names the change id to look for in them. Run the `data-type-in-contract` script (change `contract-stores-data-type`) before any other step that emits a contract again.

## Breaking changes

- **A contract column stores its data type id, not its database type name.** A SQL column in `contract.json` now stores `dataType`, for example `pg/int4`, where it stored `nativeType`, for example `int4`. A contract in the old format is refused with `CONTRACT.VALIDATION_FAILED`. Every contract's storage hash changes once. To upgrade, first upgrade every extension that ships migrations, such as pgvector and PostGIS, in the same step. Then run the script from the upgrade recipe in the project root. It rewrites every contract, snapshot, migration, ref, `migration.ts` and `contract.d.ts`. Then run `prisma db sign` against every database before you deploy. Until a database is signed, `prisma db migrate` refuses with `MIGRATION.MARKER_MISMATCH`. `db sign` now signs every contract space, and its `--json` result is `{ ok, summary, spaces, advancedRefs }`. A column descriptor written by hand drops `nativeType`. PostgreSQL parameter casts use the base name, so `$1::integer` is now `$1::int4`, and logged SQL and SQL snapshots change to match. See `contract-stores-data-type`, `column-descriptors-drop-native-type`, `sign-databases-after-upgrade` and `parameter-casts-use-base-names` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.15/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.14-to-8.0.0-rc.15/). ([#30576](https://github.com/prisma/orm/pull/30576))

  Before:

  ```json
  "email": { "codecId": "pg/text@1", "nativeType": "text", "nullable": false }
  ```

  After:

  ```json
  "email": { "codecId": "pg/text@1", "dataType": "pg/text", "nullable": false }
  ```

  The upgrade:

  ```sh
  curl -O https://raw.githubusercontent.com/prisma/orm/v8.0.0-rc.15/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.14-to-8.0.0-rc.15/scripts/data-type-in-contract/data-type-in-contract.ts
  node data-type-in-contract.ts
  prisma db sign
  ```

- **A list's cardinality is stored as an object.** A list field or column in `contract.json` stores `many: { elementNullable: false }` where it stored `many: true`, and `many: true` is refused. For SQL contracts, the `data-type-in-contract` script of `contract-stores-data-type` makes this change. Emit MongoDB contracts again, and refresh their historical snapshots with the migrations that name them. A contract object written by hand changes the same way. See `reemit-explicit-list-cardinality` and `refresh-historical-list-contracts` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.15/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.14-to-8.0.0-rc.15/). ([#30051](https://github.com/prisma/orm/pull/30051))

- **Codecs check every value a contract stores.** A TypeScript `.default()` or `enumType` member that its column's codec does not take is refused when the contract is built, with `CONTRACT.DEFAULT_INVALID` or `CONTRACT.ENUM_INVALID`. A PSL enum member or literal default that the column's type does not hold is refused by `contract emit`. A TypeScript enum member must be written as the column stores it, so an upper-case uuid member is refused with the value to write instead. Emit contracts again: the domain half now carries the type parameters and enum values of fields typed by a named type, of enum lists and of composite type members. Hashes do not change for that. Other changes: a `textArray()` element is typed `string | null`, a `char(n)` value reads without its padding through `.include()` too, NaN on SQLite throws `RUNTIME.ENCODE_FAILED`, an upper-case or braced uuid default is stored as PostgreSQL writes it, and an attribute on a composite type is refused. See `domain-types-match-their-columns`, `codecs-check-stored-json`, `psl-values-checked-by-codecs`, `ts-enum-member-written-as-stored` and the other entries of the same names in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.15/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.14-to-8.0.0-rc.15/). ([#30451](https://github.com/prisma/orm/pull/30451), [#30512](https://github.com/prisma/orm/pull/30512))

- **`setDefault` in a `migration.ts` takes the column, not SQL text.** The adapter now writes every column default and reads it with the column's codec. A `migration.ts` that uses `defaultSql` no longer compiles, and running it stops with `MIGRATION.OPERATION_OPTION_REMOVED`; its `ops.json` still applies. On PostgreSQL, `db update` and `db migrate` now apply a changed default on an existing column. A migration planned by an earlier version still skips it: plan it again before you apply it. See `migration-ts-column-defaults` and `postgres-changed-default-applied` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.15/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.14-to-8.0.0-rc.15/). ([#30451](https://github.com/prisma/orm/pull/30451))

  Before:

  ```ts
  this.setDefault({ table: 'user', column: 'role', defaultSql: "DEFAULT 'member'" })
  ```

  After:

  ```ts
  this.setDefault({ table: 'user', column: col('role', 'text', { default: lit('member'), codecRef: { codecId: 'pg/text@1' } }) })
  ```

- **A TypeScript contract must list the extensions whose codecs it uses.** `defineContract` from `@prisma/orm-postgres/contract-builder` or `@prisma/orm-sqlite/contract-builder` takes each column's database type from its codec's data type. A contract that uses a pgvector, PostGIS or arktype-json column without listing that extension in `extensions` fails with `CONTRACT.CODEC_DESCRIPTOR_MISSING`. A `vector(length)` or `geometry({ srid })` argument out of range now fails `defineContract` with `CONTRACT.TYPE_PARAMS_INVALID`, not the helper call. On SQLite, emit again: `contract.d.ts` gains rows for `char` and `varchar`. See `ts-contract-lists-extension-codecs`, `column-helpers-raise-type-params-invalid` and `sqlite-contract-d-ts-char-aggregates` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.15/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.14-to-8.0.0-rc.15/). ([#30547](https://github.com/prisma/orm/pull/30547))

- **A write on a collection that may have no filter does not compile.** Chaining methods now return the collection's own class, so a filtered collection is a subtype of an unfiltered one. `update`, `updateAll`, `delete`, `deleteAll` and their `AndCount` forms on a collection filtered on some code paths only no longer compile. `cursor` and `distinctOn` check the order on the collection itself, so a cast on the argument no longer gets past the check. In a custom collection class, an override of a chaining method takes a `this` parameter, and a member named `apply` or `scope` with another signature must be renamed. Read a collection's type state and row with `CollectionTypeStateOf<C>` and `CollectionRowOf<C>`, and drop explicit type arguments on `include`, `distinct` and `distinctOn`. See the entries from `writes-on-a-conditional-collection-are-refused` to `chaining-methods-take-no-explicit-type-arguments`, and `scope-is-a-collection-member`, in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.15/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.14-to-8.0.0-rc.15/). ([#30560](https://github.com/prisma/orm/pull/30560), [#30564](https://github.com/prisma/orm/pull/30564))

  ```ts
  const posts = search ? db.Post.published() : db.Post;
  await posts.deleteAll(); // now a type error: posts may have no filter
  ```

- **Bulk writes refuse a `limit`, `offset`, `cursor` or `distinct` they would ignore.** `updateAll`, `updateAndCount`, `deleteAll` and `deleteAndCount` change every row that matches the filter. They used to ignore these, so `where(...).limit(10).deleteAll()` deleted every matching row. They now throw `ORM.ARGUMENT_INVALID`. `update` with a relation callback throws on a collection with an order, limit, offset, cursor or `distinct`. After `limit(0)`, `update` and `delete` change no row and return `null`. The `field` exported from `@prisma/orm-postgres/contract-builder` now checks `.default(...)` values against the column type at compile time. See `writes-refuse-what-they-would-ignore` and `imported-postgres-field-checks-defaults` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.15/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.14-to-8.0.0-rc.15/). ([#30564](https://github.com/prisma/orm/pull/30564))

  Before:

  ```ts
  await db.orm.public.Post.where({ userId }).limit(10).deleteAll();
  ```

  After:

  ```ts
  const ids = (await db.orm.public.Post.where({ userId }).select('id').limit(10).all()).map((p) => p.id);
  await db.orm.public.Post.where((p) => p.id.in(ids)).deleteAll();
  ```

- **`variant()` takes the discriminator value, not the model name.** In the SQL and Mongo ORMs, `.variant()` takes the value a variant declares in `@@base(Task, "bug")`. A value the model does not declare, or a call on a model with no discriminator, throws `ORM.ARGUMENT_INVALID`; before, it returned the collection unchanged and read every variant. A second `.variant()` call is refused: select each variant from the base collection. A model name that equals a declared value still compiles, so check each call against the contract. See `variant-takes-discriminator-value` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.15/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.14-to-8.0.0-rc.15/). ([#30577](https://github.com/prisma/orm/pull/30577))

  Before:

  ```ts
  db.orm.public.Task.variant('Bug');
  ```

  After:

  ```ts
  db.orm.public.Task.variant('bug');
  ```

- **The cache middleware's store decides how long an entry lives.** `cacheAnnotation` no longer takes `ttl`, and every annotated read is now cached, including `cacheAnnotation({})`, which used to pass through. The default store keeps an entry for 60 seconds. `skip` is renamed `bypass`, and the type `CachePayload` is renamed `CacheAnnotationOptions`. `createCacheMiddleware` no longer takes `maxEntries` or `clock`: pass them to `createInMemoryCacheStore` and give that store to `createCacheMiddleware({ store })`. A custom `CacheStore` now keeps a version per key, with `get({ key, meta })`, `set(entry, value)` and a new required `unset({ keys, meta })`. See `cache-annotation-ttl-removed`, `cache-annotation-skip-renamed-bypass`, `cache-middleware-store-options` and `cache-store-object-arguments` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.15/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.14-to-8.0.0-rc.15/). ([#30530](https://github.com/prisma/orm/pull/30530))

  Before:

  ```ts
  const cache = createCacheMiddleware({ maxEntries: 500 });
  db.sql.public.user.select('id', 'email').annotate(cacheAnnotation({ ttl: 60_000 }));
  ```

  After:

  ```ts
  const cache = createCacheMiddleware({ store: createInMemoryCacheStore({ maxEntries: 500 }) });
  db.sql.public.user.select('id', 'email').annotate(cacheAnnotation({}));
  ```

- **`prisma7Schema` and `contract infer` read dates as text.** A Prisma 7 `DateTime` column, and `@db.Timestamp`, `@db.Timestamptz`, `@db.Date` and `@db.Time` columns, now read and write strings such as `"2026-09-14 10:00:00.123"`, not `Temporal` values, so the application needs no `Temporal`. `contract infer` writes `TimestampString(p)`, `TimestamptzString(p)`, `DateString` and `TimeString(p)` for these columns. Emit again, change code that treats these fields as `Temporal` values, then run `prisma db sign`. A contract inferred earlier keeps its types until `contract infer` runs again. See `prisma7-schema-date-types-are-text` and `contract-infer-writes-text-date-types` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.15/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.14-to-8.0.0-rc.15/). ([#30553](https://github.com/prisma/orm/pull/30553))

  Before:

  ```prisma
  model User {
    createdAt Timestamp(3) @default(now())
  }
  ```

  After:

  ```prisma
  model User {
    createdAt TimestampString(3) @default(now())
  }
  ```

- **The `pg.sql` and `sqlite.sql` tags are removed.** Write `sql`; the stored default does not change. Four PSL diagnostic codes for written values are renamed: `PSL_UNKNOWN_DEFAULT_LITERAL_TAG` is now `PSL_UNKNOWN_LITERAL_TAG`, `PSL_INVALID_JSON_LITERAL` is now `PSL_INVALID_LITERAL`, `PSL_DEFAULT_TYPE_INCOMPATIBLE` is now `PSL_VALUE_TYPE_INCOMPATIBLE` (or `PSL_DEFAULT_LIST_EXPECTED` for a single value on a list column), and most cases of `PSL_INVALID_DEFAULT_LITERAL` are now `PSL_INVALID_LITERAL`. See `prefixed-sql-tags-are-removed` and `default-diagnostic-codes-changed` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.15/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.14-to-8.0.0-rc.15/). ([#30534](https://github.com/prisma/orm/pull/30534))

  Before:

  ```prisma
  createdAt DateTime @default(pg.sql`(now() + interval '1 hour')`)
  ```

  After:

  ```prisma
  createdAt DateTime @default(sql`(now() + interval '1 hour')`)
  ```

- **A Prisma 6 MongoDB `Int` is stored as a BSON long.** A contract read with `prisma6Schema(...)` gives a plain `Int` field, and `Int @db.Long`, the new `Int64Number` type: still a `number` in the application, but written as a BSON long, as Prisma 6 does. A document whose field holds a fraction now fails to read with `RUNTIME.DECODE_FAILED`: repair it, then emit again. A `Bytes @db.ObjectId` field reads as a 24-digit hex string and refuses a 12-byte `Buffer` or `Uint8Array`. See `prisma6-int-written-as-long` and `prisma6-bytes-objectid-is-hex` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.15/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.14-to-8.0.0-rc.15/). ([#30521](https://github.com/prisma/orm/pull/30521))

- **`db verify --strict` reports unclaimed tables as `CONTRACT.SCHEMA_VERIFICATION_FAILED`.** A database that holds tables no contract declares used to be reported as `CONTRACT.MARKER_REQUIRED`. The exit code is still 4. `CONTRACT.MARKER_REQUIRED` now only means the database has not been signed. A script that matches the old code must match the new one. See `strict-verify-unclaimed-code` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.15/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.14-to-8.0.0-rc.15/). ([#30601](https://github.com/prisma/orm/pull/30601))

- **Some contracts get a new storage hash once.** `contract infer` writes a `bytea` default as a base64 literal, `@default("aGVsbG8=")`, where it wrote a `sql` expression; a contract inferred again gets a new storage hash. An index, check or policy whose SQL holds both `--` and a line break gets a new name, and the next `migration plan` drops and recreates it. In both cases, sign the database or plan the migration as the recipe says. See `contract-infer-writes-bytea-default-literals` and `sql-with-a-line-comment-gets-a-new-wire-name` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.15/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.14-to-8.0.0-rc.15/). ([#30603](https://github.com/prisma/orm/pull/30603), [#30546](https://github.com/prisma/orm/pull/30546))

- **Mongo validators accept a `null` list.** For a nullable list such as `String[]?`, the collection validator now admits `null`, so the storage hash changes. Emit the contract again, then plan and apply a migration that updates the validator before you write a `null` list. See `mongo-nullable-list-containers` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.15/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.14-to-8.0.0-rc.15/). ([#30568](https://github.com/prisma/orm/pull/30568))

- **Extension authors: SQL data types declare their names, and codecs take their data type.** Declare a SQL data type with `sqlDataType(id, { params, texts })` from `@internal/sql-contract/data-type`; its `texts` replace codec `targetTypes`, the `nativeType()` and `expandNativeType` hooks and `normalizeNativeType`. A codec's `paramsSchema` is its data type's `params`, and `postgresCodec` and `sqliteCodec` take the data type object. Run the `data-type-in-contract` script on your contract space, raise your peer dependency floor to this release, and publish a `--data-type` line for each codec you own. The Postgres runtime driver now returns every column as server text, so a codec's `decode` receives text. A built-in codec's `decodeJson` refuses JSON that is not a stored form of its type. `SelectAstOptions` takes `locking`, DDL nodes hold SQL as `OpaqueSql`, `RenameCheckConstraintCall` is now `RenameConstraintCall`, `ControlFamilyInstance` gains `signSpaces`, and the SQLite target drops `sqlite/json`, `sqlite/datetime` and `sqlite/bigint`. See the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.15/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.14-to-8.0.0-rc.15/). ([#30547](https://github.com/prisma/orm/pull/30547), [#30576](https://github.com/prisma/orm/pull/30576), [#30597](https://github.com/prisma/orm/pull/30597), [#30451](https://github.com/prisma/orm/pull/30451), [#30549](https://github.com/prisma/orm/pull/30549), [#30546](https://github.com/prisma/orm/pull/30546), [#30331](https://github.com/prisma/orm/pull/30331), [#30534](https://github.com/prisma/orm/pull/30534))

  Before:

  ```ts
  export const pgvectorVector: DataType = dataType('pgvector/vector', { listCast });
  ```

  After:

  ```ts
  export const pgvectorVector = sqlDataType('pgvector/vector', {
    params: pgvectorVectorParams,
    texts: [{ text: 'vector({length})', written: true, catalog: true }],
    listCast,
  });
  ```

## Features

- **The typed SQL builder locks the rows a select reads.** A select gains `forUpdate()`, `forNoKeyUpdate()`, `forShare()` and `forKeyShare()`, each with optional `of`, `nowait` and `skipLocked`. The methods exist only where the database supports them, so they are absent on SQLite. Emit the contract again to get the capabilities that enable them (`re-emit-for-the-row-locking-capabilities`). ([#30549](https://github.com/prisma/orm/pull/30549))

  ```ts
  tx.sql.public.job.select('id').where((f, fns) => fns.eq(f.state, 'queued')).limit(1).forUpdate({ skipLocked: true }).build()
  ```

- **Scopes.** `db.orm.scope(fields, body)` defines a scope for any model that has the given fields, such as a soft-delete filter. `db.orm.public.Post.scope(body)` defines one for a single model, and `CollectionRowOf` names the row it produces. `orderByField` turns a sort field from a request into a checked order. `apply(fn)` runs any scope on a collection. ([#30564](https://github.com/prisma/orm/pull/30564), [#30560](https://github.com/prisma/orm/pull/30560))
- **Custom collection methods chain.** Methods of a custom collection class stay available after `where`, `orderBy`, `limit`, `include` and the other chaining methods: `db.Post.where({ userId }).published()` compiles. ([#30560](https://github.com/prisma/orm/pull/30560))
- **Middleware gains an `afterTransaction` stage.** It fires once per query when its effects are final, after the enclosing transaction commits or rolls back, with `result.outcome` set to `committed`, `rolled-back` or `unknown`. ([#30614](https://github.com/prisma/orm/pull/30614))
- **The cache middleware can invalidate entries.** `cache.invalidate({ keys })` removes entries by the key a `cacheAnnotation({ key })` named, and `cache.invalidate({ meta })` removes entries by the `meta` a read carried, with a store that indexes it. `deriveKey` replaces how keys are made for reads that name none. ([#30530](https://github.com/prisma/orm/pull/30530))
- **A hand-written migration can rename a table.** `this.renameTable({ table: 'userProfile', to: 'UserProfile' })` in a migration made with `prisma migration new` renames the table and the constraints and indexes named after it, on Postgres and SQLite, and keeps its rows. ([#30331](https://github.com/prisma/orm/pull/30331))
- **List elements can be `null`.** `String?[]` allows `null` elements, `String[]?` allows a `null` list, and `String?[]?` allows both. In TypeScript, write `.many({ elementsNullable: true })`. ([#30051](https://github.com/prisma/orm/pull/30051))
- **`db sign` signs every contract space.** It verifies the application's space and each extension's, then signs every space that verified in one transaction. ([#30576](https://github.com/prisma/orm/pull/30576))
- **Hover in the PSL language server.** Hovering a model, field, type or block shows its declaration and its `///` doc comment. Hovering an attribute, argument key, function, constant or contributed type shows its signature and documentation. ([#30569](https://github.com/prisma/orm/pull/30569), [#30591](https://github.com/prisma/orm/pull/30591))
- **Go to definition and find references in the PSL language server.** Both work across every schema file of the project, for models, composite types, named types, blocks, fields and namespaces. ([#30578](https://github.com/prisma/orm/pull/30578), [#30621](https://github.com/prisma/orm/pull/30621))
- **Completion in block values.** The language server completes the values of a block such as `policy_select`, including in lists and function calls, and offers `ns.` for namespaces. A block value can name an entity in another namespace, as in `target = auth.Account`. Completion now follows the same name lookup as diagnostics. ([#30567](https://github.com/prisma/orm/pull/30567), [#30545](https://github.com/prisma/orm/pull/30545))
- **`prisma6Schema` reads more Prisma 6 MongoDB schemas.** It accepts every native type Prisma 6 accepts except `DateTime @db.Timestamp`, and a dotted index path such as `@@index([author.name])` gets a clear diagnostic in place of a parse error. `prisma orm init` recognises a Prisma 6 MongoDB project. ([#30521](https://github.com/prisma/orm/pull/30521))

## Fixes

- The Postgres driver returns every column as server text, so a `jsonb` column holding a JSON string such as `"standard"` reads back as that string. Before, it failed with `RUNTIME.DECODE_FAILED`, and `"123"` read as a number. An `interval` reads the text Postgres prints, and a computed boolean in a SQL builder select reads as `true`, not `'t'`. ([#30597](https://github.com/prisma/orm/pull/30597))
- A query after `close()` fails once with `DRIVER.NOT_CONNECTED: Runtime is closed`, and work already started finishes. Before, a query returned without `await` from an `await using` scope failed with a misleading marker error or an unhandled rejection. ([#30533](https://github.com/prisma/orm/pull/30533))
- `contract infer` and `prisma7Schema` contracts work on Node without `Temporal`. A text `timestamp` column filled with `now`, including Prisma 7's `@updatedAt`, receives UTC time on a host outside UTC (`text-timestamp-now-is-utc`). ([#30553](https://github.com/prisma/orm/pull/30553))
- A `Bytes` literal default and a pgvector list default no longer roll back `db init`, `db update` and `db migrate` with `MIGRATION.SCHEMA_VERIFY_FAILED`. A `Bytes` default may be written as base64 or as Postgres hex. ([#30603](https://github.com/prisma/orm/pull/30603))
- On SQLite, a `now()` default stores the same text the application writes, so rows that took the default compare and sort correctly. Existing tables keep their old default. ([#30612](https://github.com/prisma/orm/pull/30612))
- On Postgres, verification accepts a column written with a type alias such as `varchar` or `int`, or without a length, and a `numeric` column takes a negative scale. Library errors no longer include the connection string. ([#30451](https://github.com/prisma/orm/pull/30451))
- A Postgres `setDefault` with no default, or with `autoincrement()`, is refused with `CONTRACT.DEFAULT_INVALID` before it writes an invalid statement. A `sql/float@1` list on Postgres reads as numbers, not strings. ([#30552](https://github.com/prisma/orm/pull/30552))
- Three Postgres column defaults are read correctly: a `json[]` default with an unquoted array element, a `jsonb[]` default holding a number too large for JavaScript, and an uncast nested `text[]` default. ([#30501](https://github.com/prisma/orm/pull/30501))
- A raw SQL check, index or policy that ends in a `--` comment produces valid DDL. ([#30546](https://github.com/prisma/orm/pull/30546))
- A generated `migration.ts` writes SQL that holds both quote kinds as a template literal, without backslashes. ([#30554](https://github.com/prisma/orm/pull/30554))
- `migration status` and `db migrate` resolve `@contract` and `@db`, and each command's help lists only the reference forms it accepts. `db sign` and `db update --to` refuse a reserved reference with `MIGRATION.REF_WRONG_GRAMMAR`. Without a connection, the suggested retry command keeps your flags. ([#30475](https://github.com/prisma/orm/pull/30475))
- After handing migrations from Prisma 7 to Prisma 8, the first `migration plan` names the baseline so it sorts before the change it plans. ([#30601](https://github.com/prisma/orm/pull/30601))
- On MongoDB, a nullable list field accepts an explicit `null`. Before, the database validator refused it. ([#30568](https://github.com/prisma/orm/pull/30568))
- An unknown or misspelled type name reports one diagnostic, `PSL_UNRESOLVED_REFERENCE: Cannot find type "…"`, in both the SQL and Mongo families. A field preset written without a call, such as `temporal.createdAt`, reports `PSL_PRESET_NOT_CALLED`. ([#30563](https://github.com/prisma/orm/pull/30563), [#30538](https://github.com/prisma/orm/pull/30538))
- A `view` block is read as model fields only in Prisma 7 and Prisma 6 schemas. In a Prisma 8 schema it is an unsupported block like any other. ([#30507](https://github.com/prisma/orm/pull/30507))

## v8.0.0-rc.14

In this release, `connect()` on the Postgres serverless client returns a connection with `db.orm`, `db.transaction(...)` and `db.prepare(...)`, the same members as a `postgres()` client. A date or time default is stored in one canonical text for each value, so its storage hash no longer depends on how the default was written. The Mongo ORM passes every value it writes, reads or filters on through its field's codec. The Postgres CLI commands now work with date and time defaults on Node 24, which has no `Temporal`.

The upgrade recipes for this hop: the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.14/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.13-to-8.0.0-rc.14/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.14/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.13-to-8.0.0-rc.14/). Each breaking change below names the change id to look for in them.

## Breaking changes

- **Serverless `connect()` returns a connection, not a `Runtime`.** `postgresServerless(...).connect({ url })` from `@prisma/orm-postgres/serverless` now returns a connection with the members of a `postgres()` client except `connect`. Replace `runtime.query(plan)` with `db.runtime().query(plan)`, and pass `db.runtime()` wherever the `connect()` result was used as a runtime. `connect()` now opens the database connection before it returns, and rejects with `DRIVER.CONNECTION_FAILED` when the database cannot be reached. Reads no longer go through a server-side cursor by default. The `cursor` option is now `PostgresCursorOptions`, `{ batchSize?: number }`, so delete `cursor: { disabled: true }`. See `serverless-connect-returns-connection` and `serverless-cursor-default-off` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.14/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.13-to-8.0.0-rc.14/). ([#30482](https://github.com/prisma/orm/pull/30482))

  Before:

  ```ts
  await using runtime = await db.connect({ url: env.HYPERDRIVE.connectionString });
  const rows = await runtime.query(db.sql.public.user.select('id').build());
  ```

  After:

  ```ts
  await using db = await postgres.connect({ url: env.HYPERDRIVE.connectionString });
  const rows = await db.runtime().query(db.sql.public.user.select('id').build());
  ```

- **A date or time default is stored in its type's canonical form.** On Postgres and SQLite, `prisma contract emit` stores each date or time default as one text for each value: `@default("2024-01-01T01:00:00+01:00")` on a `DateTime` column is stored as `"2024-01-01T00:00:00Z"`. TypeScript contracts store the same text. A default that was not already in that form gets a new storage hash. The database does not change: re-emit, then run `prisma db sign`, or record an empty migration with `prisma migration new`. `contract emit` now refuses a default that the column's type does not hold, such as an offset on a `Timestamp` column, with `PSL_INVALID_DEFAULT_LITERAL`. See `date-time-default-stored-in-canonical-form`, `date-time-default-refused-text` and `date-time-ts-default-stored-in-canonical-form` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.14/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.13-to-8.0.0-rc.14/). ([#30532](https://github.com/prisma/orm/pull/30532))

  Before, accepted and stored as written:

  ```prisma
  model Event {
    id      Int       @id
    localAt Timestamp @default("2024-01-01T00:00:00Z")
  }
  ```

  After, because a `Timestamp` column holds no offset:

  ```prisma
  model Event {
    id      Int       @id
    localAt Timestamp @default("2024-01-01T00:00:00")
  }
  ```

- **The Mongo ORM checks every value through its field's codec.** A write of a value of the wrong type, of a fraction or an out-of-range number to an `Int32` field, of a value outside the field's enum, or of `null` to a required field now fails with `RUNTIME.ENCODE_FAILED` naming the field. Before, some of these were stored as given. A filter expression passed to `where()` is encoded the same way, so a filter on an `Int64` field needs a `bigint`. `create()` and `createAll()` return the document as stored, decoded like a read, and a nullable field missing from a stored document reads as `null`, not `undefined`. The query builder's `match()` still sends values as given. See the `mongo-*` entries in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.14/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.13-to-8.0.0-rc.14/). ([#30519](https://github.com/prisma/orm/pull/30519))

  Before:

  ```ts
  db.orm.posts.where(MongoFieldFilter.gt('views', Long.fromNumber(5)))
  ```

  After:

  ```ts
  db.orm.posts.where(MongoFieldFilter.gt('views', new MongoParamRef(5n)))
  ```

- **`temporal-polyfill` is a peer dependency of the Postgres packages.** `@prisma/orm-postgres` and `@prisma/orm-target-postgres` now declare `temporal-polyfill` as a required peer dependency. npm, pnpm and bun install it automatically. A project that installs with Yarn must add `temporal-polyfill` (`^1.0.4`) to its own dependencies. See `temporal-polyfill-is-a-peer-dependency` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.14/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.13-to-8.0.0-rc.14/). ([#30520](https://github.com/prisma/orm/pull/30520))

- **The toolchain requires `@prisma/cli-engine` 0.6.2.** A project that pins `@prisma/cli-engine` itself must move the pin from `0.6.1` to `0.6.2`. With this engine, hints, warnings and errors print the name of the CLI, as in `prisma db migrate`, where they used to print a literal `{bin}`. A script that matches `{bin}` in the CLI's output must match the CLI name instead. See `engine-pin-moves-to-0-6-2` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.14/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.13-to-8.0.0-rc.14/). ([#30503](https://github.com/prisma/orm/pull/30503))

- **Contract source warnings are diagnostics.** `prisma contract emit` and `prisma contract print` report a source warning, such as `PSL_DEPRECATED_SCALAR_NAME`, as a `warn` diagnostic of the result instead of a free-text `warning …` line. With `--json`, it is in the `diagnostics` of the result. A script that read the old lines must read `diagnostics` instead. See `contract-source-warnings-are-diagnostics` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.14/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.13-to-8.0.0-rc.14/). ([#30519](https://github.com/prisma/orm/pull/30519))

- **Extension authors: Mongo result shapes, insert results and codecs changed.** `contractModelToMongoResultShape` takes `includes`, a map from relation name to the shape of the included document, instead of `includeRelationNames`. `compileMongoQuery` takes the contract's value objects as a fifth argument. `InsertOneResult` and `InsertManyResult` carry the inserted documents as stored, so a Mongo driver of your own must yield them. The `mongo/double@1` codec's `encode` returns the driver's `Double`, and the other Mongo codecs refuse a value of the wrong type. `reportUnknownFieldPreset` takes the `authoringContributions`. See the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.14/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.13-to-8.0.0-rc.14/). ([#30519](https://github.com/prisma/orm/pull/30519))

  Before:

  ```ts
  contractModelToMongoResultShape(model, { includeRelationNames: ['author'] });
  ```

  After:

  ```ts
  contractModelToMongoResultShape(model, { includes: { author: authorShape }, valueObjects });
  ```

## Features

- **A serverless connection has `db.orm`, `db.transaction(...)` and `db.prepare(...)`.** Inside a request, code written for a `postgres()` client works on the connection that `postgres.connect({ url })` returns, so a hand-built `orm({ runtime, context })` and `withTransaction(runtime, fn)` are no longer needed. The serverless client also gains `raw`, `enums` and `nativeEnums`. ([#30482](https://github.com/prisma/orm/pull/30482))
- **`postgres()` takes a `cursor` option.** `postgres({ ..., cursor: { batchSize: 100 } })` reads through a server-side cursor in batches, as `postgresServerless()` does with the same option. Without the option, reads are buffered. ([#30482](https://github.com/prisma/orm/pull/30482))
- **The language server reads a multi-file schema as one project.** When `contract` in `prisma.config.ts` names a pattern such as `./*.prisma`, files you have not opened contribute their models to the others and receive diagnostics. Before, the server read the pattern as a literal file path. ([#30456](https://github.com/prisma/orm/pull/30456))

## Fixes

- On Node 24, which has no `Temporal`, `prisma contract emit`, `db init`, `db update`, `contract infer`, `node migration.ts`, the Vite plugin and the language server work on a Postgres schema with a date or time default. Before, they failed with a message that the runtime has no global `Temporal` implementation. ([#30520](https://github.com/prisma/orm/pull/30520))
- A Mongo `Double` field stores a whole number as a BSON `double`. Before, the write failed with `Document failed validation`. `ObjectId[]`, `Int64[]`, `Decimal128[]` and `Binary[]` fields can be written, and a query-builder filter that compares with an `ObjectId`, `Long`, `Decimal128` or `Binary` matches the stored value. ([#30519](https://github.com/prisma/orm/pull/30519))
- Mongo reads decode documents from `include()` and composite-type fields through their codecs, so an `ObjectId` in them reads as a hex string and an `Int64` as a `bigint`. ([#30519](https://github.com/prisma/orm/pull/30519))
- A Mongo `upsert()` whose `create` sets a field that has an update default, such as `temporal.updatedAt()`, inserts the `create` value. Before, the insert got the current time. ([#30519](https://github.com/prisma/orm/pull/30519))
- `prisma db update` on MongoDB can confirm and apply a destructive change. A validator change that only admits more values, such as `Json` to `Bson`, is no longer called destructive. ([#30519](https://github.com/prisma/orm/pull/30519))
- On SQLite, a new `DateTime` column's default is the same text the application writes for the same instant, so rows that took the default compare and sort correctly against rows the application wrote. ([#30532](https://github.com/prisma/orm/pull/30532))
- When two namespaces declare models with the same name, each relation points to the model in its own namespace. Before, a relation could point to the same-named model in another namespace. An unknown field type reports one diagnostic instead of two. ([#30478](https://github.com/prisma/orm/pull/30478))
- A Postgres `policy_*` block whose target model is declared outside the block's namespace is stored in the namespace of the table it protects. ([#30381](https://github.com/prisma/orm/pull/30381))
- When `prisma db sign` refuses because the database does not match the contract, it offers both ways out: change the database with `prisma db update`, or change the contract source to describe the database and emit again. It says which one changes the database. ([#30438](https://github.com/prisma/orm/pull/30438))
- The `8.0.0-rc.12` to `8.0.0-rc.13` upgrade guides include a script that renames the default references in migration snapshots, in place of the renaming by hand. ([#30453](https://github.com/prisma/orm/pull/30453))

## v8.0.0-rc.13

This release brings MongoDB closer to Postgres: a Mongo schema can declare `Int64`, `Decimal128`, `Binary`, `Json` and `Bson` fields and automatic timestamps, and a Prisma 6 MongoDB project can use its existing `schema.prisma` as the contract source. The ORM client can order by a related row's column, by a relation count, and with explicit null placement. The new `prisma contract print` command writes any configured contract as Prisma 8 PSL. A TypeScript contract now encodes every literal default through the column's codec, and the generated defaults in `contract.json` name their target with new keys, so re-emit your contract after upgrading.

The upgrade recipes for this hop: the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.13/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.12-to-8.0.0-rc.13/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.13/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.12-to-8.0.0-rc.13/). Each breaking change below names the change id to look for in them.

## Breaking changes

- **Generated defaults in the contract name an `entry` and a `field`.** Each entry under `execution.mutations.defaults` in `contract.json` used to name its target as `ref: { namespace, table, column }`. It now uses `ref: { namespace, entry, field }` with the same values. Run `prisma contract emit` after upgrading; the runtime refuses a contract that still has the old keys. Contract snapshots under `migrations/snapshots/` need the same rename by hand. The `executionHash` changes, but no migration or `db sign` is needed. See `execution-ref-entry-field` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.13/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.12-to-8.0.0-rc.13/). ([#30399](https://github.com/prisma/orm/pull/30399))

  Before:

  ```json
  { "ref": { "namespace": "public", "table": "user", "column": "updated_at" }, "onUpdate": { "kind": "generator", "id": "timestampNow" } }
  ```

  After:

  ```json
  { "ref": { "entry": "user", "field": "updated_at", "namespace": "public" }, "onUpdate": { "kind": "generator", "id": "timestampNow" } }
  ```

- **A literal `.default(value)` in a TypeScript contract must be the codec's input type.** `defineContract` from the Postgres and SQLite packages now encodes every literal default through the column's codec. A value of the wrong type is a type error for fields built inside the `defineContract` factory, and a value the codec refuses fails the build with `CONTRACT.DEFAULT_INVALID`. Pass a value of the codec's input type, or choose the field preset whose codec takes the value you have. `bigint` and bytes defaults are stored in a different form, which changes the storage hash of a contract that has one. PSL contracts, `now()`, `autoincrement()` and `sql` tagged defaults are not affected. See `ts-defaults-encoded-by-codec` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.13/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.12-to-8.0.0-rc.13/). ([#30433](https://github.com/prisma/orm/pull/30433))

  Before:

  ```ts
  createdAt: field.dateTime().default('2024-01-01T00:00:00Z'),
  views: field.bigint().default(1),
  ```

  After:

  ```ts
  createdAt: field.temporal.timestamptzString().default('2024-01-01T00:00:00Z'),
  views: field.bigint().default(1n),
  ```

- **`cursor()` refuses an order that is not a plain column.** `cursor()` throws `ORM.ARGUMENT_INVALID` when an active `orderBy` item is an extension-operation result (such as a vector distance), a relation field, a relation count, or an order with null placement. Before, an extension-operation order was left out of the keyset without an error, which returned wrong pages. Paginate such queries with `limit()` and `offset()`, or order by plain columns only. `distinctOn()` throws the same error when one of its leading orders is not a plain column. See `cursor-rejects-expression-orders` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.13/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.12-to-8.0.0-rc.13/). ([#30402](https://github.com/prisma/orm/pull/30402))

- **A hand-written contract source in `prisma.config.ts` must declare its `format`.** A config that builds `contract.source` itself, as an object with a `load` function, must give it `format: 'psl'` or `format: 'typescript'`. Without it, every command that reads the config fails with `CONFIG.VALIDATION_FAILED`. Sources made by `defineConfig`, `prisma7Schema()`, `prismaContract()` and the TypeScript contract helpers already declare one. See `config-contract-source-requires-format` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.13/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.12-to-8.0.0-rc.13/). ([#30315](https://github.com/prisma/orm/pull/30315))

- **`prisma contract format` formats a Prisma 7 schema, and policy expressions decode every JSON escape.** A project whose contract is `prisma7Schema(...)` used to be skipped by `prisma contract format`; the command now formats that file with the Prisma 8 formatter. Do not run it on a schema that must keep Prisma 7's formatting. A `using` or `withCheck` expression in a PSL `policy_*` block now also decodes `\t`, `\b`, `\f`, `\/` and `\uXXXX`; write the backslash twice if you mean the backslash and the letter. See `contract-format-formats-prisma7-schema` and `policy-expression-json-escapes` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.13/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.12-to-8.0.0-rc.13/). ([#30315](https://github.com/prisma/orm/pull/30315))

- **The Mongo codec subpaths moved from the adapter to the target.** The `adapter/codec-types`, `adapter/codecs`, `adapter/codec-ids` and `adapter/data-types` subpaths of `@prisma/orm-mongo` and `@prisma/orm-target-mongo` are now `target/...`. An emitted Mongo `contract.d.ts` imports `adapter/codec-types`, so re-emit the contract and rewrite the import in each `contract.d.ts` under `migrations/snapshots/`. `createMongoRunnerDeps(...)` is removed, `MongoRunnerDependencies` and `MarkerOperations` moved to `@prisma/orm-mongo/family/control-adapter`, and a Mongo family instance must be created from a control stack that includes the adapter. The contract JSON and every hash stay the same. See the `mongo-*` entries in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.13/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.12-to-8.0.0-rc.13/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.13/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.12-to-8.0.0-rc.13/). ([#30396](https://github.com/prisma/orm/pull/30396))

  Before:

  ```ts
  import type { CodecTypes } from '@prisma/orm-mongo/adapter/codec-types';
  ```

  After:

  ```ts
  import type { CodecTypes } from '@prisma/orm-mongo/target/codec-types';
  ```

- **Fields of a Mongo variant model go through their codecs.** Through `.variant(...)`, a field declared only on the variant model is now written and read through its codec, as base-model fields always were: an `ObjectId` field is stored as an `ObjectId` and read back as a hex string, and a where filter on it encodes a hex string. Remove any code that converted such values by hand. A contract built with the TypeScript builder has no collection validator, so it may have stored such values as strings; the recipe converts them. See `mongo-variant-field-codecs` in the [app recipe](https://github.com/prisma/orm/blob/main/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.12-to-8.0.0-rc.13/), and `mongo-bson-codec-added` in the [extension recipe](https://github.com/prisma/orm/blob/main/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.12-to-8.0.0-rc.13/). ([#30439](https://github.com/prisma/orm/pull/30439))

- **Four Mongo PSL scalar names are deprecated.** A Mongo schema now names each scalar after the BSON type it stores: `Int` becomes `Int32`, `Float` becomes `Double`, `Boolean` becomes `Bool` and `DateTime` becomes `Date`. The old names still work and produce the same contract, but each use reports a `PSL_DEPRECATED_SCALAR_NAME` warning, and a later release removes them. Postgres and SQLite schemas do not change. See `mongo-psl-scalar-names` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.13/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.12-to-8.0.0-rc.13/). ([#30396](https://github.com/prisma/orm/pull/30396))

  Before:

  ```prisma
  model Post {
    id        ObjectId @id @map("_id")
    views     Int
    rating    Float?
    published Boolean
    createdAt DateTime
  }
  ```

  After:

  ```prisma
  model Post {
    id        ObjectId @id @map("_id")
    views     Int32
    rating    Double?
    published Bool
    createdAt Date
  }
  ```

- **Extension authors: mutation defaults and temporal presets moved to the framework.** `GeneratorStability`, `RuntimeMutationDefaultGenerator`, `MutationDefaultsOptions`, `AppliedMutationDefault` and `MutationDefaultsOp` are now exported from `@prisma/orm-framework/components/runtime`. `applyMutationDefaults` takes `entry` instead of `table`, and each applied default names its `field` instead of its `column`. `TIMESTAMP_NOW_GENERATOR_ID`, `temporalAuthoringPresets` and `temporalCodecPreset` moved to `@prisma/orm-framework/components/authoring`, and `timestampNowControlDescriptor` moved to `@prisma/orm-framework/components/control`. `MongoExecutionContext` has a new required `applyMutationDefaults` method. See the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.13/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.12-to-8.0.0-rc.13/). ([#30406](https://github.com/prisma/orm/pull/30406), [#30403](https://github.com/prisma/orm/pull/30403))

  Before:

  ```ts
  const applied = context.applyMutationDefaults({ op: 'create', table: tableName, namespace, values });
  for (const def of applied) row[def.column] = def.value;
  ```

  After:

  ```ts
  const applied = context.applyMutationDefaults({ op: 'create', entry: tableName, namespace, values });
  for (const def of applied) row[def.field] = def.value;
  ```

- **Extension authors: `OrderByItem` carries a null placement, and `IncludeExpr` carries key column lists.** The `OrderByItem` constructor takes a required third argument, `nulls`, and a renderer that writes `ORDER BY` itself must write `NULLS FIRST` or `NULLS LAST` after the direction. `IncludeExpr.localColumn` and `IncludeExpr.targetColumn` are now the arrays `localColumns` and `targetColumns`, paired by index. See `order-by-item-nulls` and `include-expr-join-column-lists` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.13/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.12-to-8.0.0-rc.13/). ([#30402](https://github.com/prisma/orm/pull/30402), [#30107](https://github.com/prisma/orm/pull/30107))

## Features

- **Order by a related row's column, a relation count, and null placement.** Inside `orderBy`, a to-one relation offers the related model's columns (`post.author.name.asc()`), a to-many relation offers `count()` with an optional filter (`user.posts.count().desc()`), and every `asc()` and `desc()` accepts `{ nulls: 'first' | 'last' }`. ([#30402](https://github.com/prisma/orm/pull/30402))
- **`prisma contract print` writes the configured contract as Prisma 8 PSL.** The command loads whatever `contract` names in the config (a Prisma 7 schema, a TypeScript contract or a PSL contract) and prints it as a Prisma 8 PSL file that emits the same contract, including its hashes. It refuses, by name, any part of the contract that PSL cannot express. Use `--output <path>` to write a file. ([#30315](https://github.com/prisma/orm/pull/30315))
- **A Prisma 6 MongoDB project can use its existing `schema.prisma` as the contract source.** Set `contract: prisma6Schema('prisma/schema.prisma')` with `prisma6Schema` from `@prisma/orm-mongo/config`. Anything the reader cannot express is reported as an error with a `PSL.PRISMA6_MONGO_*` code. ([#30405](https://github.com/prisma/orm/pull/30405))
- **Mongo schemas can declare `Int64`, `Decimal128`, `Binary`, `Json` and `Bson` fields.** The ORM reads the first four as `bigint`, decimal text, `Uint8Array` and a JSON value; a `Json` field refuses a value that is not JSON, at any depth. A `Bson` field holds any BSON value. The TypeScript helpers are `field.int64()`, `field.decimal128()`, `field.binary()`, `field.json()` and `field.bson()`. ([#30396](https://github.com/prisma/orm/pull/30396), [#30439](https://github.com/prisma/orm/pull/30439))
- **Mongo schemas can declare automatic timestamps.** `temporal.createdAt()` and `temporal.updatedAt()` fill the field on create, and `temporal.updatedAt()` advances it on every update that writes something. ([#30403](https://github.com/prisma/orm/pull/30403))
- **`prisma contract infer` prints Postgres array defaults as literal lists.** A default such as `'{a,b}'::text[]` on a text, varchar, enum, date or boolean array column now prints as `@default(["a", "b"])` instead of a raw `sql` expression. ([#30436](https://github.com/prisma/orm/pull/30436))

## Fixes

- An ORM `include()` across a composite foreign key matches on every key column. It used to match on the first column only, which returned related rows that belonged to other parents. Nested writes and multi-table variants use the whole key too. ([#30107](https://github.com/prisma/orm/pull/30107))
- A Mongo ORM query that combines `select()` with `include()` returns the included relations. ([#30170](https://github.com/prisma/orm/pull/30170))
- `mongo()` accepts a connection string that lists several hosts, and the CLI masks the credentials of such a string in its output. ([#30354](https://github.com/prisma/orm/pull/30354))
- A Postgres migration that removes a column and a row-level security policy that references it drops the policy first, so the migration applies. ([#30232](https://github.com/prisma/orm/pull/30232))
- `limit()` and `offset()` refuse a value that is not a non-negative integer, such as `NaN`, with `RUNTIME.AST_INVALID`, instead of writing it into the SQL. ([#30133](https://github.com/prisma/orm/pull/30133))
- The Postgres warning for an identifier that is too long measures the name in bytes, as Postgres does, so it now fires for a long name written in non-ASCII characters. ([#30127](https://github.com/prisma/orm/pull/30127))
- A number inside a `json[]` or `jsonb[]` array default, such as `'{1,true}'::jsonb[]`, is read as a JSON number, not as text. ([#30455](https://github.com/prisma/orm/pull/30455))
- `createAll(rows, { onConflict: 'skip' })` on a variant stored in its own table reports an error that names the unsupported option, and the help for `prisma migration new --from` names the correct default, the `db` ref. ([#30427](https://github.com/prisma/orm/pull/30427))

## New contributors

- [@rajat12826](https://github.com/rajat12826) made their first contribution in [#30170](https://github.com/prisma/orm/pull/30170)
- [@xia-chao](https://github.com/xia-chao) made their first contribution in [#30133](https://github.com/prisma/orm/pull/30133)
- [@MahathirMohammadShuvo](https://github.com/MahathirMohammadShuvo) made their first contribution in [#30127](https://github.com/prisma/orm/pull/30127)
- [@Punisheroot](https://github.com/Punisheroot) made their first contribution in [#30232](https://github.com/prisma/orm/pull/30232)

## v8.0.0-rc.12

This release adds Postgres full-text search, prepared ORM reads and aggregates, schemas split across several files, and a way for a Prisma 7 project to use its existing `schema.prisma` as the Prisma 8 contract source. It also changes how a schema is written: a model without `@@map` now names its table exactly as written, every schema file needs `// use prisma-8` as its first line, `dbgenerated(...)` is replaced by `sql` tagged literals, and a column default must be a value its column's data type accepts. The toolchain moves to `@prisma/cli-engine@0.6.1`, which no longer exports `defineConfig`.

The upgrade recipes for this hop: the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.12/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.11-to-8.0.0-rc.12/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.12/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.11-to-8.0.0-rc.12/). Each breaking change below names the change id to look for in them.

### Breaking changes

- **The engine peer moves to `@prisma/cli-engine@0.6.1`, and `prisma.config.ts` must import `definePrismaConfig`.** `@prisma/orm-toolchain` peers the engine at an exact version, and this release peers 0.6.1 (up from 0.4.0). Projects assembled by the `prisma` CLI resolve the engine automatically; a project that pins `@prisma/cli-engine` itself must move the pin to `0.6.1`. The engine no longer exports the deprecated `defineConfig` alias, so a config file that imports `defineConfig` from `@prisma/cli-engine` fails to load until it imports `definePrismaConfig`. The `defineConfig` helper from a product package such as `@prisma/orm-postgres/config` keeps its name. The new engine also changes how config files are read. It collects every `prisma.config.ts` from the current directory (or from the file passed to `--config`) up to the repository root, which is the first directory with a `.git` entry, and merges them key by key, with the nearest file winning; a project under a stray parent config now inherits its values, so remove that file or add `parent: false` to the project's config. A relative path such as `contract` or `migrations.dir` now resolves from the directory of the config file that wrote it, not from the working directory. Under the `prisma` CLI, a malformed `orm` field is reported as `CLI.CONFIG_FIELD_INVALID`, naming the field and the file, inside `CLI.CONFIG_SECTION_INVALID`, where it used to be `CONFIG.VALIDATION_FAILED`. See `engine-pin-moves-to-0-6-1`, `config-paths-resolve-from-declaring-file` and `define-config-becomes-define-prisma-config` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.12/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.11-to-8.0.0-rc.12/). ([#30372](https://github.com/prisma/orm/pull/30372), [#30129](https://github.com/prisma/orm/pull/30129), [prisma/prisma-cli#233](https://github.com/prisma/prisma-cli/pull/233), [prisma/prisma-cli#279](https://github.com/prisma/prisma-cli/pull/279), [prisma/prisma-cli#280](https://github.com/prisma/prisma-cli/pull/280), [prisma/prisma-cli#284](https://github.com/prisma/prisma-cli/pull/284))

  Before:

  ```ts
  import { defineConfig } from '@prisma/cli-engine';
  export default defineConfig({ ... });
  ```

  After:

  ```ts
  import { definePrismaConfig } from '@prisma/cli-engine';
  export default definePrismaConfig({ ... });
  ```

- **A PSL model without `@@map` names its table exactly as written.** `model UserProfile` used to read and write the table `"userProfile"`. It now uses `"UserProfile"`, and Mongo collections follow the same rule. Before you plan a migration, run the `add-model-map` script from the upgrade recipe over every `.prisma` file, including the `contract.prisma` copies under `migrations/`. It adds `@@map("<current table name>")` to each model that has none, so the emitted contract, the storage hash and the database stay the same. Run it once, and only on a schema written for an earlier release. If you plan without it, `migration plan`, `db update` and `migrate` stop with `MIGRATION.TABLE_NAME_CASE_CHANGED` instead of dropping the table and creating an empty one. Mongo has no planner, so an unmapped model reads an empty collection without any error; run the script before you deploy. `contract infer` follows the same rule, so a table already named `"UserProfile"` now infers without `@@map` and verifies clean. See `psl-model-names-table-verbatim` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.12/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.11-to-8.0.0-rc.12/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.12/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.11-to-8.0.0-rc.12/). ([#30317](https://github.com/prisma/orm/pull/30317), [#30321](https://github.com/prisma/orm/pull/30321))

  Before:

  ```prisma
  model UserProfile {
    id    Int    @id
    email String
  }
  ```

  After:

  ```prisma
  model UserProfile {
    id    Int    @id
    email String

    @@map("userProfile")
  }
  ```

- **Every PSL schema file needs `// use prisma-8` as its first line.** `contract emit` now reads only the files that carry this header, which is how a schema split across several files knows its members (see Features). A file without it is left out of the contract without a warning, and when no file has it, emit fails with `PSL_NO_OPTED_IN_SCHEMA_FILES`. The older `// use prisma-next` header still counts. `orm init` already writes the header, and the upgrade recipe has a script that adds it to every file that lacks it. See `psl-schema-requires-use-prisma-8-directive` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.12/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.11-to-8.0.0-rc.12/). ([#30379](https://github.com/prisma/orm/pull/30379))

- **`dbgenerated(...)` is removed, and a raw SQL default is written as a `sql` tagged literal.** `@default(dbgenerated("..."))` now fails with `PSL_UNKNOWN_DEFAULT_FUNCTION`, and the message names the replacement. Write `now()` and `autoincrement()` as the named functions, a JSON value as a `json` literal, an enum member or a text value as a quoted string, and any other SQL as ``@default(sql`...`)``. `` sql`now()` `` and `` sql`autoincrement()` `` are refused. `contract infer` prints raw defaults in the new form. The JSON and enum rewrites change the default in `contract.json` from an expression to a literal, so the storage hash moves; the live default already matches, so no migration is needed. In the TypeScript contract builder, `.defaultSql('...')` is deprecated and will be removed in 8.0.0: write `.default(now())`, `.default(autoincrement())` or ``.default(sql`...`)`` instead. A Prisma 7 schema read through `prisma7Schema` keeps its `dbgenerated`. See `dbgenerated-removed-from-psl` and `default-sql-method-deprecated` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.12/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.11-to-8.0.0-rc.12/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.12/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.11-to-8.0.0-rc.12/). ([#30325](https://github.com/prisma/orm/pull/30325), [#30380](https://github.com/prisma/orm/pull/30380), [#30347](https://github.com/prisma/orm/pull/30347))

  Before:

  ```prisma
  id        String   @id @default(dbgenerated("gen_random_uuid()"))
  createdAt DateTime @default(dbgenerated("now()"))
  expiresAt DateTime @default(dbgenerated("(now() + '00:03:00'::interval)"))
  ```

  After:

  ```prisma
  id        String   @id @default(sql`gen_random_uuid()`)
  createdAt DateTime @default(now())
  expiresAt DateTime @default(sql`(now() + '00:03:00'::interval)`)
  ```

- **A written default must be a value its column's data type accepts.** Every value written in PSL now has a data type, decided by how it is written, and a column takes it only if the column's type accepts that type. A quoted string therefore no longer works as a JSON, decimal or float default. Write a JSON default as a `json` literal, a decimal as a bare number, and `NaN` and `Infinity` without quotes. A list default on a column that holds one JSON value is one `json` literal, such as ``@default(json`[1, 2]`)``. A refused default fails with `PSL_DEFAULT_TYPE_INCOMPATIBLE` and names the types the column accepts. Numbers now keep every digit: a `Decimal` or `Numeric` default emits as decimal text (`"1.50"`), and a `BigInt` default larger than 2^53 now emits instead of failing. A contract with such a default gets a new storage hash, so re-emit it and run `prisma db sign`. The same applies to a `BigIntNumber` column (`pg/int8number@1` or `sqlite/bigintnumber@1`) with a literal default, which now stores digit text. `contract infer` prints each default in a form `contract emit` reads back. See `a-json-default-is-a-json-tag`, `a-decimal-default-is-written-unquoted`, `a-float-non-finite-default-is-written-bare`, `a-json-list-default-is-one-json-literal`, `number-valued-64-bit-columns-store-their-default-as-digit-text` and `psl-number-defaults-keep-digits` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.12/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.11-to-8.0.0-rc.12/). ([#30350](https://github.com/prisma/orm/pull/30350), [#30287](https://github.com/prisma/orm/pull/30287))

  Before:

  ```prisma
  meta  Jsonb   @default("{}")
  price Decimal @default("1.50")
  ratio Float   @default("NaN")
  ```

  After:

  ```prisma
  meta  Jsonb   @default(json`{}`)
  price Decimal @default(1.50)
  ratio Float   @default(NaN)
  ```

- **Creation timestamp presets use the application clock.** `temporal.createdAt()` and `temporal.createdAtString()`, and the matching `field.temporal.*` helpers, no longer declare a database default. The ORM sets the value on create, from the same clock as the matching `updatedAt` preset. Re-emit the contract and apply a migration that removes the old database defaults. After that, code that inserts rows with raw SQL must supply the timestamp itself. To keep a database-generated value, use an explicit timestamp type with `@default(now())`. A preset backed by Temporal now needs a global `Temporal` before writes as well as reads. See `client-generated-created-at-presets` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.12/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.11-to-8.0.0-rc.12/). ([#30330](https://github.com/prisma/orm/pull/30330))

- **Re-emit Postgres contracts: the query operation types moved from the adapter to the target.** The emitted `contract.d.ts` now imports `QueryOperationTypes` from `@prisma/orm-postgres/target/operation-types`. The old subpath, `@prisma/orm-postgres/adapter/operation-types`, is gone, so a `contract.d.ts` emitted by an earlier release stops type-checking until you run `prisma contract emit`. Change any import of the old subpath in your own code the same way. `contract.json` does not change. See `re-emit-the-contract-for-the-moved-query-operation-types` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.12/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.11-to-8.0.0-rc.12/). ([#30348](https://github.com/prisma/orm/pull/30348))

- **`prepare` callbacks on the Postgres and SQLite clients receive only the params.** The callback no longer gets a SQL builder as its first argument; use the client's own `.sql` property instead. Calls to `.query(target, params)` do not change. See `params-only-sql-facade-prepare` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.12/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.11-to-8.0.0-rc.12/). ([#30260](https://github.com/prisma/orm/pull/30260))

  Before:

  ```ts
  const query = await db.prepare({ id: 'pg/int4@1' }, (sql, params) =>
    sql.public.users.select('id').where((f, fns) => fns.eq(f.id, params.id)).build(),
  );
  ```

  After:

  ```ts
  const query = await db.prepare({ id: 'pg/int4@1' }, (params) =>
    db.sql.public.users.select('id').where((f, fns) => fns.eq(f.id, params.id)).build(),
  );
  ```

- **Native Postgres enum columns no longer offer text operations.** Postgres has no `LIKE`, `ILIKE` or text search for an enum type, so `like` and `ilike` on a native enum column always failed when the query ran. They are now type errors, the new full-text operations do not accept such a column, and `@@fullTextIndex` on it is refused when the contract is built. Compare the column with `eq` or `in` instead. An enum stored as text (`@@type("pg/text@1")`) keeps every text operation. See `native-enum-columns-have-no-text-operations` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.12/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.11-to-8.0.0-rc.12/). ([#30390](https://github.com/prisma/orm/pull/30390))

- **The Postgres target decodes list columns.** Enum list columns now read back as arrays on every path, including `create()` results, without a cast in the SQL. Two values change. An element of a fixed-scale numeric list reads the way Postgres prints it: a `numeric(30,10)[]` element written as `1.5` reads as `"1.5000000000"`. A row read directly through the lower-level Postgres driver returns a list column as raw Postgres array text, such as `'{a,b}'`. ORM and SQL builder reads still return JavaScript arrays. Update assertions and snapshots that pin those values. See `postgres-target-owned-list-framing` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.12/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.11-to-8.0.0-rc.12/). ([#30235](https://github.com/prisma/orm/pull/30235))

- **`migration new` picks its starting point the way `migration plan` does, and three error codes are removed.** Without `--from`, `migration new` used to build on the newest migration. It now starts from the `db` ref, or from an empty database when there are no migrations, and otherwise refuses with `MIGRATION.PLAN_ORIGIN_UNKNOWN`. A `db` ref on an empty migration graph is refused with a pointer to `migration plan`, which writes the baseline. Pass `--from` in scripts that relied on the old default. The CLI no longer looks for a single newest migration, so a migration history with two branches now reports the real error, such as `MIGRATION.HASH_NOT_IN_GRAPH`. `MIGRATION.AMBIGUOUS_TARGET`, `MIGRATION.NO_TARGET` and `MIGRATION.NO_INITIAL_MIGRATION` are removed, and `graphTip` and `graphTipHash` are no longer in the JSON `meta` of the errors that carried them. See `migration-new-defaults-to-the-db-ref` and `migration-tip-error-codes-removed` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.12/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.11-to-8.0.0-rc.12/). ([#30389](https://github.com/prisma/orm/pull/30389))

- **The Supabase extension's contract changed, so re-sign databases that use it.** `@prisma/orm-extension-supabase` now declares the two nullable list columns it used to leave out (`storage.buckets.allowed_mime_types` and `storage.objects.path_tokens`), the 43 check constraints of its reference Supabase build, its native enum defaults as member values, and its JSON defaults as `json` literals. Its storage hash changes, so run `prisma db sign` against every database signed with the previous version; if you re-emit your own contract, do that first. Your own `contract.json` does not change. If your Supabase build's check constraints differ from the reference build (supabase/postgres 17.6.1.106), `db verify` now reports the missing ones. See `supabase-contract-declares-nullable-list-columns` and `supabase-contract-regenerated-from-the-reference-fixture` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.12/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.11-to-8.0.0-rc.12/). ([#30318](https://github.com/prisma/orm/pull/30318), [#30346](https://github.com/prisma/orm/pull/30346), [#30380](https://github.com/prisma/orm/pull/30380))

- **Changes for extension authors.** These affect packages built on `@prisma/orm-framework`, the `@prisma/orm-family-*` packages and `@prisma/orm-toolchain`. Each item names its change id in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.12/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.11-to-8.0.0-rc.12/), except the last.
  - Every codec descriptor names the data type it represents in a required `dataType`, and a pack registers its data types, with their casts, through `dataTypes` on its component metadata. Casts replace `literalTypes` and each codec's list of accepted shapes, `decodeJson` takes only the data type's canonical form, and PSL support for a data type is an authoring entry under `authoring.dataTypes`. See `every-codec-descriptor-names-a-data-type` and the entries that follow it. ([#30350](https://github.com/prisma/orm/pull/30350))
  - A codec without params sets `paramsSchema` to `undefined`, and `voidParamsSchema` is removed (`codec-without-params-has-no-params-schema`). ([#30372](https://github.com/prisma/orm/pull/30372))
  - An extension that pins `@prisma/cli-engine` moves the pin to `0.6.1`, and a config section's `validate` receives a second `provenance` argument (`engine-pin-moves-to-0-6-1`). ([#30372](https://github.com/prisma/orm/pull/30372))
  - `emit()` from `@prisma/orm-toolchain/emitter` requires a `deserializeContract` option and writes `contract.d.ts` in the order of `contract.json` (`emit-requires-deserialize-contract`). ([#30319](https://github.com/prisma/orm/pull/30319))
  - `QueryOperationTypes` moves from the Postgres adapter to the Postgres target (`query-operation-types-move-to-the-postgres-target`). ([#30348](https://github.com/prisma/orm/pull/30348))
  - `SqlLoweringSpec` loses its unused `strategy` field; delete it from operation descriptors (`sql-lowering-spec-drops-strategy`). ([#30373](https://github.com/prisma/orm/pull/30373))
  - `pg/enum@1` no longer has the `textual` trait, so an operation declared on `textual` no longer attaches to native enum columns (`native-enum-codec-is-not-textual`). ([#30390](https://github.com/prisma/orm/pull/30390))
  - For prepared queries, an expression's codec moves to `returnType.codec`, ORM preparation uses the shared `Preparable` type, `PreparedParamRef` keeps its declared nullability, and the limit and offset in `CollectionState` and `GroupPagingState` can be expressions (`expression-codec-on-return-type`, `shared-preparable-envelope`, `preserve-prepared-reference-nullability`, `preserve-orm-pagination-expressions`, `preserve-grouped-orm-pagination-expressions`). ([#30260](https://github.com/prisma/orm/pull/30260), [#30309](https://github.com/prisma/orm/pull/30309))
  - A Postgres codec used for list columns receives each element as raw text (`postgres-list-element-codecs-receive-raw-strings`). ([#30235](https://github.com/prisma/orm/pull/30235))
  - `parseRawDefault` is no longer exported from `family/psl-infer`; import `parsePostgresDefault` from `@prisma/orm-postgres/target/default-normalizer` (`psl-infer-raw-default-parser-is-target-owned`). ([#30287](https://github.com/prisma/orm/pull/30287))
  - Code that runs several inserts for one logical create passes one `defaultValueCache` to all of them (`share-create-default-cache-across-inserts`). ([#30330](https://github.com/prisma/orm/pull/30330))
  - The PSL parser API changed. `fieldAttribute`, `modelAttribute` and `blockAttribute` require `documentation`, and `identifier(name)` takes `{ documentation }` as a second argument. `entityRef()` takes a selector, such as `entityRef({ kind: 'model' })`, and returns the declaration it resolved; use `identifier()` for a name that is not checked. `parse()` requires a file name as its second argument, and the interpreter input takes a `documents` list in place of `document`. See `psl-attribute-specs-are-documented`, `psl-entity-ref-takes-a-selector` and `psl-parse-takes-a-file-name` in the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.12/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.11-to-8.0.0-rc.12/). ([#30312](https://github.com/prisma/orm/pull/30312), [#30344](https://github.com/prisma/orm/pull/30344), [#30335](https://github.com/prisma/orm/pull/30335), [#30379](https://github.com/prisma/orm/pull/30379))

### Features

- **Postgres full-text search.** Text columns gain `fullTextMatches`, `fullTextRank` and `fullTextHeadline` in the ORM and the SQL builder. The query argument is a `tsquery`, built with `websearchToTsquery`, `plaintoTsquery`, `phrasetoTsquery` or `toTsquery` from `@prisma/orm-postgres/target/full-text`, or with the `tsquery` template tag, which turns each interpolated value into one quoted term so user input cannot add operators. A bare string is a type error. `@@fullTextIndex([field])` in PSL, or `fullTextIndex(cols.field)` in the TypeScript contract builder, creates the GIN index these queries use. Give the index and the operation the same `language`; otherwise Postgres does not use the index. `examples/prisma-8-demo` searches post titles end to end. ([#30348](https://github.com/prisma/orm/pull/30348), [#30386](https://github.com/prisma/orm/pull/30386), [#30376](https://github.com/prisma/orm/pull/30376))

  ```prisma
  model Post {
    id    Int    @id
    title String

    @@fullTextIndex([title], name: "post_title_search")
  }
  ```

  ```ts
  import { websearchToTsquery } from '@prisma/orm-postgres/target/full-text';

  const q = websearchToTsquery(input);
  const posts = await db.orm.public.Post.select('id', 'title')
    .where((p) => p.title.fullTextMatches(q))
    .orderBy((p) => p.title.fullTextRank(q).desc())
    .all();
  ```

- **A Prisma 7 schema as the contract source, on Postgres.** `prisma7Schema('prisma/schema.prisma')` from `@prisma/orm-postgres/config` reads a Prisma 7 schema directly, so Prisma 8 can run beside Prisma 7 on the database Prisma 7 migrates. `contract emit` and `db sign` work as usual; run both again after each Prisma 7 migration. A construct Prisma 8 cannot describe exactly, such as a `view`, is an error that names the line and a Prisma 7 edit that removes it. `prisma orm init --from-prisma7-schema prisma/schema.prisma` sets this up, and a plain `prisma orm init` in a Prisma 7 project offers to. It checks that Prisma 8 can read the schema before it changes anything, keeps Prisma 7 installed as `@prisma/prisma7` with its config renamed to `prisma7.config.ts` and its scripts pointed at `prisma7`, and writes the Prisma 8 config and client under `src/prisma/`. It does not touch `prisma/` or the database. ([#30287](https://github.com/prisma/orm/pull/30287), [#30291](https://github.com/prisma/orm/pull/30291))

  ```ts
  import { definePrismaConfig } from 'prisma/config';
  import { defineConfig as ormConfig, prisma7Schema } from '@prisma/orm-postgres/config';

  export default definePrismaConfig({
    orm: ormConfig({
      contract: prisma7Schema('prisma/schema.prisma'),
      db: { connection: process.env['DATABASE_URL']! },
    }),
  });
  ```

- **Schemas split across several files.** The `contract` option accepts a glob such as `'./prisma/**/*.prisma'`. Every matching file that starts with `// use prisma-8` becomes part of one schema, and a new file joins it on the next emit without a config change. The default output goes in the glob's fixed directory (`./prisma/contract.json`), and `orm format` formats every file. Namespace blocks with the same name in one file now merge into one namespace. ([#30379](https://github.com/prisma/orm/pull/30379), [#30343](https://github.com/prisma/orm/pull/30343))

- **Prepared ORM reads and aggregates.** Inside `db.prepare(...)`, an ORM query can end in `.prepared.all()`, `.prepared.first()` or `.prepared.aggregate(...)`, on ordinary and grouped collections. The query is built once. Each `.query(target, params)` call runs it with new values against the runtime, connection or transaction you pass, and returns the same result shape as the ordinary call. Reading included relations also does less work per row. ([#30260](https://github.com/prisma/orm/pull/30260), [#30309](https://github.com/prisma/orm/pull/30309), [#30289](https://github.com/prisma/orm/pull/30289), [#30284](https://github.com/prisma/orm/pull/30284))

  ```ts
  const byId = await db.prepare({ id: 'pg/int4@1' }, (p) =>
    db.orm.public.User.select('id').prepared.first({ id: p.id }),
  );
  await byId.query(runtime, { id: 2 }); // { id: 2 }
  ```

- **`createAll` and `createAndCount` can skip rows that collide with a unique constraint.** Pass `{ onConflict: 'skip' }`, and optionally `conflictOn: ['email']` to name the constraint. `createAll` returns only the rows the database wrote, and `createAndCount` counts only those. Postgres and SQLite support it; multi-table inheritance variants refuse it. Re-emit your contract before you use it: the option needs two new capabilities that a contract from an earlier release does not list (`re-emit-for-the-insert-conflict-skip-capabilities` in the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.12/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.11-to-8.0.0-rc.12/)). ([#30365](https://github.com/prisma/orm/pull/30365))

- **JavaScript `Date` timestamps on Postgres.** `TimestamptzJsDate(p)` in PSL, `field.temporal.timestamptzJsDate()` in TypeScript, and the `createdAtJsDate()` and `updatedAtJsDate()` presets read and write `Date` values, with no Temporal polyfill. A `Date` keeps milliseconds only. ([#30288](https://github.com/prisma/orm/pull/30288))

- **Editor support for attribute arguments.** The language server shows signature help for attribute arguments, completes values inside nested arguments (lists, records, function calls and field references), names the placeholders in its snippets, and suggests only scalar fields where an attribute expects one. ([#30312](https://github.com/prisma/orm/pull/30312), [#30266](https://github.com/prisma/orm/pull/30266), [#30329](https://github.com/prisma/orm/pull/30329))

- **Each finding when a contract source fails to load.** `CONTRACT.SOURCE_LOAD_FAILED` carries a `diagnostics` array, with one entry per finding giving its code, its summary and, where known, its file and line. The terminal prints them. `meta.diagnostics` and `meta.issues` are unchanged. ([#30287](https://github.com/prisma/orm/pull/30287))

### Fixes

- A command that reads a migration snapshot now checks that the file's content still matches the hash it is filed under, and stops with `MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH` if the file was edited. `migration check` reports the same problem as `MIGRATION.CHECK_SNAPSHOT_CONTENT_MISMATCH`. Before, an edited snapshot could make `migration plan` report no changes. This covers SQL targets; Mongo snapshots are not checked yet. ([#30086](https://github.com/prisma/orm/pull/30086))
- `migration plan` warns when planning from the `db` ref would branch the migration history, and asks for consent before it writes a baseline with destructive operations, the way `db update` does (in scripts, pass `--no-interactive --confirm <directory>`). `migration new --from` now refuses a hash on an empty migrations directory, and a hash prefix that matches more than one migration, instead of ignoring them. ([#30084](https://github.com/prisma/orm/pull/30084))
- `db init`, `db update`, `db sign`, `migrate`, `migration plan` and `migration new` no longer need `contract.d.ts` on disk. They render the snapshot's types from `contract.json`, and refuse with `CONTRACT.TYPES_RENDER_FAILED` before writing to the database if that fails. Before, a missing `contract.d.ts` let `db init` change the database and then exit on a file error without setting the ref. A `package.json` that depends on both `@prisma/orm-postgres` and `@prisma/orm-mongo` is now reported as `CLI.PROJECT_MANIFEST_INVALID`. ([#30293](https://github.com/prisma/orm/pull/30293), [#30298](https://github.com/prisma/orm/pull/30298))
- `contract emit` writes `contract.d.ts` in the order of `contract.json`, so your next emit reorders the models, fields and relations in that file and changes nothing else. ([#30298](https://github.com/prisma/orm/pull/30298), [#30319](https://github.com/prisma/orm/pull/30319))
- `contract infer` prints a nullable Postgres list column as `Type[]?` instead of as a required list. ([#30313](https://github.com/prisma/orm/pull/30313))
- `db verify` on Postgres reads more default forms as values: negative and cast numbers, enum values cast to a type in another schema, `timestamp` values without a time zone, and `ARRAY[...]` lists. Columns reported as different for these now verify clean. Introspection now reads with fixed session settings (`TimeZone = UTC`, ISO dates), so a contract inferred from a server outside UTC may show one difference in a `timestamptz` value inside a check constraint or index predicate; re-emit and re-sign once. ([#30287](https://github.com/prisma/orm/pull/30287))
- A "now" value that the ORM generates for a `timestamp` column without a time zone, such as `temporal.timestamp(onUpdate: now)`, no longer fails at write time. ([#30287](https://github.com/prisma/orm/pull/30287))
- `createAndCount` returns the number of rows the database inserted, not the length of the input array. ([#30365](https://github.com/prisma/orm/pull/30365))
- The TypeScript contract builder reports a type error at `defineContract` when a model's ids, uniques, indexes or foreign keys share a name. The check existed but never fired, so a contract that reuses a name now fails to type-check. ([#30373](https://github.com/prisma/orm/pull/30373), [#30387](https://github.com/prisma/orm/pull/30387))
- In the TypeScript contract builder, a foreign key to a model in another contract space whose `.sql()` stage is a function is now an authoring error (`CONTRACT.FOREIGN_KEY_INVALID`). Before, it produced a `REFERENCES` clause to a guessed lowercase table name. Give the target model a static `.sql({ table: '...' })`. ([#30323](https://github.com/prisma/orm/pull/30323))
- `@@base(...)` can name a model declared later in the file. An argument that names no model, or names something that is not a model, is reported at the argument as `PSL_INVALID_ATTRIBUTE_SYNTAX`; `PSL_BASE_TARGET_NOT_FOUND` is removed. ([#30344](https://github.com/prisma/orm/pull/30344))
- `--confirm` now works in an interactive terminal, and a command that prompted exits when it finishes instead of waiting for a key press. ([prisma/prisma-cli#283](https://github.com/prisma/prisma-cli/pull/283))
- The bundled `prisma-8` agent skill: its upgrade references name the published `@prisma/orm-*` packages, its CI guidance deploys with one `db migrate` command, and its migration reference says that `migration new` refuses a `db` ref on an empty migration graph. ([#30283](https://github.com/prisma/orm/pull/30283), [#30382](https://github.com/prisma/orm/pull/30382), [#30391](https://github.com/prisma/orm/pull/30391))

## v8.0.0-rc.11

This release moves the toolchain onto `@prisma/cli-engine@0.4.0`, which adds a Markdown output format to every CLI command. Nothing else changed since rc.10.

The upgrade recipes for this hop: the [app recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.11/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.10-to-8.0.0-rc.11/) and the [extension recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.11/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.10-to-8.0.0-rc.11/).

### Breaking changes

- **The engine peer moves to `@prisma/cli-engine@0.4.0`** — `@prisma/orm-toolchain` declares the unified CLI's engine as an exact peer, and this release peers 0.4.0 (up from 0.3.0), so a project that pins the engine itself must change its pin. Under a host CLI running on that engine, every command supports `--format markdown`, which prints the command's output as Markdown; the engine's `Format` type widens from `"human" | "json"` to `"human" | "json" | "markdown"`. No other public API changed. Projects assembled by the `prisma` CLI resolve the engine automatically; a project that pins `@prisma/cli-engine` itself must move the pin to `0.4.0`. ([prisma/prisma-cli#260](https://github.com/prisma/prisma-cli/pull/260))

## v8.0.0-rc.10

This RC finishes the rename from Prisma Next to Prisma 8 in every identifier a project can see (the old schema header keeps working, the old environment variables do not), adds named model and result types to the emitted contract, makes `db sign` set the `db` ref so the first plan after adoption stays incremental, and adds attribute completion to the language server.

### Breaking changes

- **CLI environment variables lose the `NEXT_` infix.** `PRISMA_NEXT_DISABLE_TELEMETRY`, `PRISMA_NEXT_TELEMETRY_ENDPOINT`, `PRISMA_NEXT_DEBUG`, and the rest are now `PRISMA_DISABLE_TELEMETRY`, `PRISMA_TELEMETRY_ENDPOINT`, `PRISMA_DEBUG`, and so on. Only the old `PRISMA_NEXT_DISABLE_TELEMETRY` opt-out is still honoured; rename the others in shell profiles, `.env` files, and CI. The per-user telemetry config moves from `~/.config/prisma-next/` to `~/.config/prisma-8/`, so the one-time telemetry notice prints once more. `orm init` now writes its primer as `prisma-8.md` instead of `prisma-next.md`. See the [app upgrade recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.10/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.9-to-8.0.0-rc.10/). ([#30262](https://github.com/prisma/orm/pull/30262))

- **`contract emit` rejects a relation field whose `?` disagrees with its foreign key.** A required relation field over a nullable foreign key (`author User` with `authorId Int?`), or an optional field over a required key, now fails emission where rc.9 accepted it. Make the two agree. Existing contracts are not affected until you next emit; a `contract.json` from an earlier release still loads unchanged. Extension authors: `ContractNonJunctionRelation`'s `'1:1'` and `'N:1'` members now require a `nullable` boolean, and the emitter refuses a contract space whose `contract.json` lacks it until the space is rebuilt. See the [app upgrade recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.10/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.9-to-8.0.0-rc.10/) and the [extension upgrade recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.10/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.9-to-8.0.0-rc.10/). ([#30231](https://github.com/prisma/orm/pull/30231))

  Before:

  ```prisma
  authorId Int?
  author   User @relation(fields: [authorId], references: [id])
  ```

  After:

  ```prisma
  authorId Int?
  author   User? @relation(fields: [authorId], references: [id])
  ```

### Features

- **The schema header is now `// use prisma-8`, and `// use prisma-next` is deprecated.** `orm init` and `contract infer` write the new header. The old one still works: `contract emit` never reads the header, and the language server still recognises it and rewrites it to the new form when you format the file. Replace it at your convenience; the [app upgrade recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.10/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.9-to-8.0.0-rc.10/) does it for you. ([#30262](https://github.com/prisma/orm/pull/30262))

- **Named model and result types.** `contract.d.ts` exports a `Models` namespace and a `models` constant with one member per model (`Models.public_User`, or `typeof models.public.User`; bare names on SQLite). `Scalars<M>` names the row a default fetch returns, `Shape<M, Spec>` derives a data structure with chosen scalars and nested relations, and `ResultType` now works on ORM queries instead of returning `never`. Both come from `@prisma/orm-postgres/family-contract/types` (or the `@prisma/orm-mongo` equivalent). These replace Prisma 7's `Prisma.User` and `UserGetPayload<...>`. To get them, run `prisma contract emit` once after upgrading: the re-emit also records each to-one relation's nullability in `contract.json` as a `nullable` boolean, which is what the `Models` types are built from. ([#30231](https://github.com/prisma/orm/pull/30231))

  ```ts
  import type { Models } from './prisma/contract';
  import type { Scalars, Shape } from '@prisma/orm-postgres/family-contract/types';
  import type { ResultType } from '@prisma/orm-postgres/components/runtime';

  type UserRow = Scalars<Models.public_User>;
  type UserResponse = Shape<Models.public_User, { '-': 'passwordHash'; posts: { '+': 'id' | 'title' } }>;
  const usersWithPosts = db.orm.public.User.include('posts');
  type UserWithPosts = ResultType<typeof usersWithPosts>;
  ```

- **Attribute completion in the language server.** Editors now complete field, model, and block attribute names and their named argument keys from the installed target and extensions, and insert required arguments as editable snippets where the editor supports them. ([#30249](https://github.com/prisma/orm/pull/30249))

- **`db sign` can choose or skip the ref it advances.** `--advance-ref <name>` writes another ref than `db`, `--no-advance-ref` signs without writing any ref or snapshot, and `--json` output gains `advancedRef: { name, hash }` (or `null`). ([#30251](https://github.com/prisma/orm/pull/30251))

### Fixes

- After `db sign`, `migration plan` proposes only the change instead of recreating every table. `db sign` now sets the `db` ref to the signed contract, even when the database is named with `--db`, so adopting an existing database no longer needs a baseline plan, a second sign, and a manual `migration ref set`. When no ref is set and no migrations exist, `migration plan` prints a notice that it is planning from an empty database, and `--json` gains `fromDefaulted: true`. ([#30251](https://github.com/prisma/orm/pull/30251))
- Buffered PostgreSQL queries release their pooled connection before rows are decoded or consumed, so a paused result iterator no longer holds a connection and blocks other queries on a small pool. Cursor streams keep their connection until completion; caller-owned connections and transactions are untouched. ([#30259](https://github.com/prisma/orm/pull/30259))
- `orm init` installs `prisma@latest` instead of `prisma@next`, a dist-tag that no longer exists, so a fresh `orm init` completes its install step again. The engine fallback is `@prisma/cli-engine@latest`. ([#30248](https://github.com/prisma/orm/pull/30248))
- The bundled `prisma-8` agent skill matches the rc.9 surface again: a review of every reference file corrected 21 statements that no longer matched the CLI or runtime, and the sample projects are keyed by namespace. ([#30250](https://github.com/prisma/orm/pull/30250))

## v8.0.0-rc.9

This RC tightens schema validation, adds reusable query-filter types, and fixes language-server diagnostics and PostgreSQL migration verification.

### Breaking changes

- **Text-backed enum ordering follows stored values.** PostgreSQL `ORDER BY` and `DISTINCT ON` no longer impose enum declaration order. If semantic ranking matters, use an explicit ranking expression or numeric enum values; native PostgreSQL enums retain their database ordering. Changing existing storage to numeric values requires a data-preserving migration, including defaults and constraints—not rewriting applied migration history. See the [app upgrade recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.9/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.8-to-8.0.0-rc.9/). ([#30223](https://github.com/prisma/orm/pull/30223))

- **MongoDB index arguments use native schema values.** Replace encoded wildcard-index `include`/`exclude` strings with string lists and encoded text-index `weights` strings with records. Weights must be integers from 1 to 99,999; malformed and unsupported arguments now fail validation. The `filter` argument remains quoted JSON. See the [app upgrade recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.9/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.8-to-8.0.0-rc.9/). ([#29833](https://github.com/prisma/orm/pull/29833))

  Before:

  ```prisma
  @@index([wildcard()], include: "[metadata, nested.path]")
  @@textIndex([title, body], weights: "{\"title\": 10, \"body\": 5}")
  ```

  After:

  ```prisma
  @@index([wildcard()], include: ["metadata", "nested.path"])
  @@textIndex([title, body], weights: { title: 10, body: 5 })
  ```

- **MongoDB rejects previously ignored attributes.** Remove unsupported `@default`, `@updatedAt`, and `@db.*` attributes from MongoDB schemas only. They never produced defaults or timestamps in the MongoDB contract; these remain application responsibilities. Unknown model and field attributes now fail emission, and `@id`/`@unique` reject arguments. See the [app upgrade recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.9/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.8-to-8.0.0-rc.9/) for schema migration. ([#30160](https://github.com/prisma/orm/pull/30160))

  Before:

  ```prisma
  status ProductStatus @default(Active)
  updatedAt DateTime @updatedAt
  ```

  After:

  ```prisma
  status ProductStatus
  updatedAt DateTime
  ```

- **Reusable SQL ORM filter types require a namespace.** Update `ShorthandWhereFilter`, `RelationPredicate`, `RelationPredicateInput`, and `RelationFilterAccessor` to use `<Contract, Namespace, Model>`. Existing three-argument shorthand annotations must reorder their model and namespace arguments. See the [app upgrade recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.9/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.8-to-8.0.0-rc.9/) and [extension upgrade recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.9/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.8-to-8.0.0-rc.9/). ([#30158](https://github.com/prisma/orm/pull/30158))

  Before:

  ```ts
  ShorthandWhereFilter<Contract, 'User'>
  ```

  After:

  ```ts
  ShorthandWhereFilter<Contract, 'public', 'User'>
  ```

- **SQL ORM upsert and batch-create inputs reject nested relation callbacks.** `upsert({ create })`, `createAll()`, and `createAndCount()` no longer accept callbacks they cannot execute. Use ordinary `create()` when nested creation is intended, or create related records separately when retaining upsert or batch behavior. See the [upgrade recipe](https://github.com/prisma/orm/blob/v8.0.0-rc.9/skills/prisma-8/upgrading/extension/upgrades/8.0.0-rc.8-to-8.0.0-rc.9/). ([#30144](https://github.com/prisma/orm/pull/30144))

- **Language-server support requires the schema directive.** Put `// use prisma-next` before other non-whitespace content in each Prisma 8 schema file to retain diagnostics, completion, formatting, and other language-server features. Unmarked files are excluded from this server's schema composition. ([#30140](https://github.com/prisma/orm/pull/30140))

### Features

- Extract reusable, fully typed SQL-builder predicates with `WhereFilter<Contract, Namespace, Table>`, exported from `@prisma/orm-postgres/builder/types`. ([#30158](https://github.com/prisma/orm/pull/30158))
- PostgreSQL numeric enums now derive membership CHECK constraints for scalar and array columns. ([#30223](https://github.com/prisma/orm/pull/30223))

### Fixes

- Valid schemas, including those generated by `prisma orm init`, no longer receive false attribute diagnostics when the language server and project interpreter load separate parser copies. Update project ORM packages to receive the fix. ([#30228](https://github.com/prisma/orm/pull/30228))
- Ordering native PostgreSQL enum columns no longer fails with an `array_position(text[], enum)` error. ([#30191](https://github.com/prisma/orm/pull/30191))
- PostgreSQL `int8` literal defaults compare correctly during migration verification when introspection returns decimal strings and the contract uses safe-integer numbers. ([#30194](https://github.com/prisma/orm/pull/30194))
- Codec factories preserve their descriptor receiver, preventing codec-ID crashes from masking useful encoding and decoding errors. ([#30222](https://github.com/prisma/orm/pull/30222))
- Schema validation errors now list accepted functions, such as `now()` and `uuid()`, instead of repeating “function call.” ([#30224](https://github.com/prisma/orm/pull/30224))
- CLI help, diagnostics, telemetry notices, and generated project documentation consistently use “Prisma ORM.” ([#30192](https://github.com/prisma/orm/pull/30192))

## v8.0.0-rc.8

The toolchain releases against `@prisma/cli-engine@0.3.0`, which now takes the Management API SDK as a peer dependency, and `migration plan` no longer plans silently from an empty database when migrations already exist.

The upgrade recipe for this hop: the [user recipe](https://github.com/prisma/prisma/tree/v8.0.0-rc.8/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.7-to-8.0.0-rc.8/).

### Breaking changes

- **The engine peer moves to `@prisma/cli-engine@0.3.0`** — `@prisma/orm-toolchain` declares the unified CLI's engine as an exact peer, and this release peers 0.3.0 (up from 0.2.3). The engine's change: `@prisma/management-api-sdk` moves from a regular dependency to a peer dependency (`^1.55.0`), supplied by the `prisma` CLI shell at runtime. Installs assembled by the unified `prisma` CLI resolve one engine as before; a host that pins the engine itself must move to 0.3.0 and, if it runs the engine outside the CLI shell, install the SDK itself. ([prisma/prisma-cli#236](https://github.com/prisma/prisma-cli/pull/236))

### Features

- The `prisma-8` skill, auto-installed into every project by `prisma init`, now teaches agents the migration system's real model — plan-from-state with explicit baselines, not a linear chain — so agents stop producing full-create plans against real databases. ([#30123](https://github.com/prisma/prisma/pull/30123))

### Fixes

- `migration plan` refuses to plan from an empty database when the project already has migrations on disk, instead of silently producing a full-create package that fails against any real database. A structured error explains the situation; planning from baseline remains available as an explicit opt-in. ([#30122](https://github.com/prisma/prisma/pull/30122))
- Structured errors' `docsUrl` links now point at `docs.prisma.io/docs/orm/v8/...` instead of the pre-RC `orm/next/...` path. ([#30126](https://github.com/prisma/prisma/pull/30126))
- The language server now canonicalizes Windows file URIs, so schema files configured with Windows paths (`D:\project\next.prisma`) are recognized as part of the project. ([#30121](https://github.com/prisma/prisma/pull/30121))
- The `dev` dist-tag no longer goes stale after a release: a release push to `main` also publishes a `-dev.1` build of the new base, so `@dev` installs always resolve against the current release's engine pins. ([#30125](https://github.com/prisma/prisma/pull/30125))

## v8.0.0-rc.7

ORM collection pagination renames to `limit`/`offset`, and the toolchain releases against `@prisma/cli-engine@0.2.3`, the engine whose config loader ships the `prisma init` scaffold fixes from the unified CLI's rc line.

The upgrade recipe for this hop: the [user recipe](https://github.com/prisma/prisma/tree/v8.0.0-rc.7/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.6-to-8.0.0-rc.7/).

### Breaking changes

- **ORM pagination is `limit`/`offset`, not `take`/`skip`** — `.take(n)` and `.skip(n)` are renamed to `.limit(n)` and `.offset(n)` on SQL and Mongo ORM collections, including relation refinements and grouped SQL collections; the old names are removed. Semantics are unchanged. Mongo's lower-level query builder keeps `.skip(n)` — it names the native `$skip` pipeline stage, not the collection API. ([#30112](https://github.com/prisma/prisma/pull/30112))

  Before:

  ```ts
  await db.orm.User.orderBy((u) => u.id.asc()).skip(10).take(10).all();
  ```

  After:

  ```ts
  await db.orm.User.orderBy((u) => u.id.asc()).offset(10).limit(10).all();
  ```

- **The engine peer moves to `@prisma/cli-engine@0.2.3`** — `@prisma/orm-toolchain` declares the unified CLI's engine as an exact peer, and this release peers 0.2.3 (up from 0.2.2). Installs assembled by the unified `prisma` CLI resolve one engine as before; a host that pins the engine itself must move to 0.2.3. ([prisma/prisma-cli#225](https://github.com/prisma/prisma-cli/pull/225), [prisma/prisma-cli#227](https://github.com/prisma/prisma-cli/pull/227))

## v8.0.0-rc.6

PostgreSQL temporal columns move from `Date` to explicit `Temporal`-or-text representations, the prisma-8 agent skill ships inside the ORM packages a project installs, `prisma orm init` hands agent-skills setup to the family-level `prisma init`, and the toolchain releases against `@prisma/cli-engine@0.2.2` — the engine that evaluates `prisma.config.ts` correctly under pnpm symlink layouts.

The upgrade recipe for this hop: the [user recipe](https://github.com/prisma/prisma/tree/v8.0.0-rc.6/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.5-to-8.0.0-rc.6/).

### Breaking changes

- **PostgreSQL temporal columns read as `Temporal` values or text, never `Date`** — each of `date`, `timestamp(p)`, `timestamptz(p)` and `time(p)` now has two representation-explicit codecs: a `Temporal`-backed one (the bare PSL spellings `Date`, `Timestamp`, `Timestamptz`, `Time` select it) and a text one (`DateString`, `TimestampString`, `TimestamptzString`, `TimeString`). The previous codecs (`pg/date@1`, `pg/timestamp@1`, `pg/timestamptz@1`, `pg/time@1`, `sql/timestamp@1` / `field.timestamp()`) are removed with no aliases. Pick a representation per column, re-emit every contract, and provide a global `Temporal` implementation (e.g. `import 'temporal-polyfill/full/global'`) wherever a Temporal-backed column is read. See the [migration recipe](https://github.com/prisma/prisma/tree/v8.0.0-rc.6/skills/prisma-8/upgrading/app/upgrades/8.0.0-rc.5-to-8.0.0-rc.6/). ([#30073](https://github.com/prisma/prisma/pull/30073))

  Before:

  ```prisma
  occurredAt Timestamptz  // read as Date
  ```

  After (read as `Temporal.Instant`):

  ```prisma
  occurredAt Timestamptz
  ```

  Or, to keep PostgreSQL's text unchanged:

  ```prisma
  occurredAt TimestamptzString
  ```

- **`prisma orm init` no longer installs agent skills** — the GitHub fetch (`npx skills add`) is removed and nothing replaces it inside `orm init`: agent-skills setup belongs to the family-level `prisma init` command, which init's next-steps now point to. The `--skip-skills` flag is removed with the behavior it opted out of, and the skill-install failure exit (code 6) is retired. Scaffolding is otherwise unchanged. ([#30097](https://github.com/prisma/prisma/pull/30097))
- **The engine peer moves to `@prisma/cli-engine@0.2.2`** — `@prisma/orm-toolchain` declares the unified CLI's engine as an exact peer, and this release peers 0.2.2 (up from 0.2.0). Installs assembled by the unified `prisma` CLI resolve one engine as before; a host that pins the engine itself must move to 0.2.2. The new engine evaluates `prisma.config.ts` through pnpm symlink layouts that are not realpath'd ([prisma/prisma-cli#222](https://github.com/prisma/prisma-cli/pull/222)) and exports its CI detector ([prisma/prisma-cli#224](https://github.com/prisma/prisma-cli/pull/224)).

### Features

- **The prisma-8 skill travels in the npm tarballs** — `skills/prisma-8/` ships inside `@prisma/orm-postgres`, `@prisma/orm-sqlite`, and `@prisma/orm-mongo`, stamped with the package name and version so `prisma skills sync` can copy it into agent harness directories and detect staleness from the installed packages rather than fetching from GitHub. The two upgrade skills fold into the prisma-8 router as its "upgrading" branch. ([#30096](https://github.com/prisma/prisma/pull/30096))

## v8.0.0-rc.5

The ORM command family now ships the unified CLI's command paths directly, the Postgres runtime survives dropped idle connections, aggregation respects the chain it terminates, and the raw lane lets an outer query reuse an inner query's typed return columns.

The upgrade recipe for this hop: the [user recipe](https://github.com/prisma/prisma/tree/v8.0.0-rc.5/skills/prisma-next-upgrade/upgrades/8.0.0-rc.4-to-8.0.0-rc.5/).

### Breaking changes

- **The ORM command family is keyed by the unified CLI's mount paths** — `@prisma/orm-toolchain`'s command family now publishes the six moved commands under their unified spellings (`contract format`, `db migrate`, `migration ref list|set|delete`, `orm init`) instead of the retired standalone grammar (`format`, `migrate`, `ref …`, `init`), and every help example and error remediation names those paths (with the `{bin}` placeholder instead of a hardcoded binary name). Through the unified `prisma` CLI nothing moves — these were already the mounted paths — but a host that mounts the family by key, or a script driving the workspace binary with the old spellings, must respell the six commands. ([#30102](https://github.com/prisma/prisma/pull/30102))

  Before:

  ```bash
  prisma migrate --to production
  prisma ref set staging 4cb4256
  ```

  After:

  ```bash
  prisma db migrate --to production
  prisma migration ref set staging 4cb4256
  ```

### Features

- A row-spec'd raw query exposes `.returns`, a record of typed column refs, so an outer raw query can reuse an inner query's declared column (for example a CTE's aggregate) instead of restating its codec id. ([#30075](https://github.com/prisma/prisma/pull/30075))

### Fixes

- `aggregate()` now reduces over exactly the rows a chain's `take` / `skip` / `cursor` / `distinct` / `distinctOn` describes, instead of silently reducing over every matching row. ([#30067](https://github.com/prisma/prisma/pull/30067))
- `groupBy()` now scopes pre-group pagination to the rows it groups instead of dropping it, and `GroupedCollection` gained `take` / `skip` / `orderBy` to page the groups themselves. ([#30092](https://github.com/prisma/prisma/pull/30092))
- The Postgres runtime attaches `'error'` listeners to every pool and client it creates or receives, so a dropped idle connection (database restart, pooler timeout, network blip) no longer crashes the process as an uncaught exception. Pools your own code constructs and uses directly still need a listener — see the [upgrade recipe](https://github.com/prisma/prisma/tree/v8.0.0-rc.5/skills/prisma-next-upgrade/upgrades/8.0.0-rc.4-to-8.0.0-rc.5/). ([#30081](https://github.com/prisma/prisma/pull/30081))
- The PSL language server recognizes connection errors raised by any bundled copy of vscode-jsonrpc, instead of crashing when a duplicated copy raised them. ([#30077](https://github.com/prisma/prisma/pull/30077))
- CLI error text interpolates the configured migrations directory instead of assuming the default path. ([#30041](https://github.com/prisma/prisma/pull/30041))
- `orm init`'s failure messages no longer name retired flags or binaries (`--no-skill`, `--force`, `prisma-cli init`); they point at the flags that exist (`--skip-skills`, `--confirm <directory name>`) and the mounted `prisma orm init`. ([#30083](https://github.com/prisma/prisma/pull/30083))

## v8.0.0-rc.2


This release retires the `prisma-next` binary in favour of the unified `prisma` CLI, returns the default aggregates to plain JavaScript numbers with lossless variants beside them, makes CHECK constraints a declared part of the contract, and splits runtime row queries from non-returning writes. Almost every application will need to re-emit its contract and rename its config file, so read the breaking changes before upgrading.

Two upgrade recipes carry the mechanical translations for this hop: the [user recipe](https://github.com/prisma/prisma/blob/v8.0.0-rc.2/skills/prisma-next-upgrade/upgrades/8.0.0-rc.1-to-8.0.0-rc.2/) and the [extension-author recipe](https://github.com/prisma/prisma/blob/v8.0.0-rc.2/skills/prisma-8-extension-upgrade/upgrades/8.0.0-rc.1-to-8.0.0-rc.2/).

### Breaking changes

- **This repository no longer publishes a CLI; the unified `prisma` CLI replaces it** — nothing published ships a `prisma-next` bin anymore. `@prisma/orm-toolchain` exposes the `orm` command family at `@prisma/orm-toolchain/cli` and no binary, and the database facades forward no launcher. Install `@prisma/cli` (the prisma-cli distribution, published under `next` for the v8 line) and replace `prisma-next <command>` in package scripts and CI with the unified CLI. The config file moves with it: `prisma-next.config.ts` is deprecated in favour of `prisma.config.ts`, and the config value is now engine-shaped, with your existing ORM config nested under an `orm` section. Both the old filename and the flat shape still load, each printing a deprecation warning on stderr, so the rename and the rewrap can land separately. See the [user recipe](https://github.com/prisma/prisma/blob/v8.0.0-rc.2/skills/prisma-next-upgrade/upgrades/8.0.0-rc.1-to-8.0.0-rc.2/). ([#30005](https://github.com/prisma/prisma/pull/30005))

  Before:

  ```ts
  // prisma-next.config.ts
  import { defineConfig } from '@prisma/orm-postgres/config';

  export default defineConfig({ contract: './contract.ts', output: './generated' });
  ```

  After:

  ```ts
  // prisma.config.ts
  import { defineConfig } from '@prisma/cli-engine';
  import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';

  export default defineConfig({
    orm: ormConfig({ contract: './contract.ts', output: './generated' }),
  });
  ```

- **The default aggregates are JavaScript numbers again, with lossless variants beside them** — `count()`, `sum()` over an integer column, and `avg()` over an integer column all return `number`. In `8.0.0-rc.1` they returned a `bigint`, a `bigint` or decimal string depending on the column's width, and a decimal string respectively. The lossless results moved to three new operations: `countBigInt()` returns a `bigint`, `sumBigInt()` returns a `bigint`, and `avgDecimal()` returns an exact decimal string (PostgreSQL only — SQLite has no decimal type and contributes none). A `count()` or integer `sum()` whose value passes ±(2^53 − 1) now raises `RUNTIME.DECODE_FAILED` rather than returning a rounded number, so move those calls to the `BigInt` variants where the magnitude is real. Unchanged: `min`/`max`, `sum`/`avg` over a float column, `sum` over `Decimal`, `sum` over `UnboundedInt`, and the ORM's `having(...)` operands. The SQL builder's comparison operands do move, because `fns.gt(a, b)` types both sides from one codec. The same PR also makes the wide-integer codecs refuse the wrong JavaScript type: a `BigInt` or `UnboundedInt` column rejects a `number` and a `BigIntNumber` column rejects a `bigint`, with `RUNTIME.ENCODE_FAILED` naming the type that arrived, where previously a number was accepted and stringified — which let a fractional value reach an integer column unremarked. See the [user recipe](https://github.com/prisma/prisma/blob/v8.0.0-rc.2/skills/prisma-next-upgrade/upgrades/8.0.0-rc.1-to-8.0.0-rc.2/). ([#29930](https://github.com/prisma/prisma/pull/29930))

  Before:

  ```ts
  const { total } = await db.User.aggregate((a) => ({ total: a.count() }));
  total === 2n; // bigint

  const busy = await db.sql.public.user
    .groupBy('kind')
    .having((_f, fns) => fns.gt(fns.count(), 1n)); // bigint literal
  ```

  After:

  ```ts
  const { total } = await db.User.aggregate((a) => ({ total: a.count() }));
  total === 2; // number — countBigInt() returns the bigint

  const busy = await db.sql.public.user
    .groupBy('kind')
    .having((_f, fns) => fns.gt(fns.count(), 1)); // plain number literal
  ```

- **Which aggregate methods exist is now the contract's answer** — the aggregate methods are no longer declared on the ORM and SQL-builder surfaces outright. Each surface is derived from the operation names in the emitted `contract.d.ts`'s `AggregateTypes` block, so a target or extension can contribute an operation and it appears under its own name with no client change. PostgreSQL now contributes eight operations and SQLite seven. **Re-emit your contract** with the CLI's `contract emit`: against a contract with no `AggregateTypes` block — one authored in code with `defineContract(...)` and handed straight to the client, or emitted before `8.0.0-rc.1` — every aggregate surface resolves to `AggregateOperationsUnavailable`, an empty type, and each call becomes a compile error. What this release changes is compile-time only — the separate runtime guard introduced in `8.0.0-rc.1` still stands, rejecting an aggregate whose operation and input codec the composed target does not declare with `ORM.AGGREGATE_UNSUPPORTED` before the query runs. Separately, `count(field)` now renders `COUNT(<column>)` instead of accepting the argument and discarding it, so a call that got past the types — a `@ts-expect-error`, a `count(x as never)`, or dynamic dispatch — now counts that field's non-null values rather than rows. See the [user recipe](https://github.com/prisma/prisma/blob/v8.0.0-rc.2/skills/prisma-next-upgrade/upgrades/8.0.0-rc.1-to-8.0.0-rc.2/) and the [extension-author recipe](https://github.com/prisma/prisma/blob/v8.0.0-rc.2/skills/prisma-8-extension-upgrade/upgrades/8.0.0-rc.1-to-8.0.0-rc.2/). ([#29922](https://github.com/prisma/prisma/pull/29922))

- **CHECK constraints are declared in the contract, and introspection now sees all of them** — the CHECK shape in `contract.json` changed from `{ name, column, valueSet }` to `{ name, prefix, expression }`, where `expression` is the raw SQL predicate and `name` is a content-addressed wire name (`<prefix>_<8hex>`, the convention indexes and RLS policies already use). An old-shape contract is rejected on read, so re-emitting is not optional. Three consequences to plan for. Your first migration plan after upgrading drops each old unsuffixed enum constraint and adds the wire-named one, which needs `destructive` to converge. Every list (`many`) column gains a declared element-non-null CHECK the planner previously created without declaring. And introspection stopped parsing predicates, so hand-written constraints earlier versions could not see are now visible — and an undeclared check is an extra that `db verify --strict` reports and a destructive-capable plan drops, so read the first plan for `dropCheckConstraint` operations naming constraints you wrote yourself, and declare each one you want to keep with `@@check(expression: "…", map: "<physical name>")`. Two API changes ride along: `addCheckConstraint` in committed migration files takes an `expression` instead of a `column`/`values` pair, and the `typescriptContract` options bag now requires `createNamespace` whenever it passes `defaultControlPolicy`. An `enumType()` whose codec is numeric now throws `CONTRACT.ENUM_INVALID` while the contract is being built rather than failing later at migrate time. See the [user recipe](https://github.com/prisma/prisma/blob/v8.0.0-rc.2/skills/prisma-next-upgrade/upgrades/8.0.0-rc.1-to-8.0.0-rc.2/) and the [extension-author recipe](https://github.com/prisma/prisma/blob/v8.0.0-rc.2/skills/prisma-8-extension-upgrade/upgrades/8.0.0-rc.1-to-8.0.0-rc.2/). ([#29892](https://github.com/prisma/prisma/pull/29892))

  Before:

  ```ts
  this.addCheckConstraint({ schema, table, constraint, column: 'kind', values: ['admin', 'user'] });
  ```

  After:

  ```ts
  this.addCheckConstraint({ schema, table, constraint, expression: `"kind" IN ('admin', 'user')` });
  ```

- **Runtime row queries and non-returning writes are separate calls** — `query()` streams rows and `execute()` resolves `{ affectedRows }`, which is how a write now reports its affected count without a preceding `SELECT`. Classify each call site by the result it consumes rather than replacing every `execute`: a select, a returning write, or any plan whose rows are iterated, indexed, or decoded moves to `query`, while an insert, update, or delete that returns nothing stays on `execute` and reads `affectedRows`. Prepared row consumption moves from `target.queryPrepared(prepared, params)` to `prepared.query(target, params)`. Runtime middleware splits the same way, into `beforeQuery` / `interceptQuery` / `afterQuery` and `beforeExecute` / `interceptExecute` / `afterExecute` with a shared `beforeCompile`; query interception returns `{ rows }` and execute interception returns `{ stats }`. There is no operation discriminator, compatibility alias, or generic fallback hook. On Mongo, `db.query` stays the static builder and the row-executing `db.execute` facade method is gone — build with `db.query`, then execute through `(await db.runtime()).query(plan)`. See the [user recipe](https://github.com/prisma/prisma/blob/v8.0.0-rc.2/skills/prisma-next-upgrade/upgrades/8.0.0-rc.1-to-8.0.0-rc.2/). ([#29921](https://github.com/prisma/prisma/pull/29921))

- **`raw` is a reserved storage namespace** — the SQL surface exposes the whole-query raw statement tag as `db.sql.raw`, so a storage namespace of that name would be unreachable through the builder while the emitted types still promised its tables. Building the client now raises `ORM.NAMESPACE_RESERVED` naming the namespace. Rename it in your schema, re-emit the contract, and plan the rename against the database as you would any other namespace rename. Only `raw` is reserved. ([#29997](https://github.com/prisma/prisma/pull/29997))

  Before:

  ```prisma
  model Event {
    id String @id
    @@schema("raw")
  }
  ```

  After:

  ```prisma
  model Event {
    id String @id
    @@schema("ingest")
  }
  ```

- **Codec ids are checked where you write them** — a codec id in a prepared declaration or in a contract-bound raw fragment is now checked against your contract's codec map, so an id the contract does not carry is a compile error instead of an execution-time `RUNTIME.PARAM_REF_MISSING_CODEC`. The usual cause is an unversioned id. Read the correct spelling off your emitted `contract.d.ts` — every id it carries now completes at both positions. A raw fragment built through a contract-free lane is unaffected, since it has no map to check against. ([#30011](https://github.com/prisma/prisma/pull/30011))

  Before:

  ```ts
  await db.prepare({ id: 'pg/int4' }, (sql, params) => /* … */);
  const upper = fns.raw`UPPER(${f.email})`.returns('pg/text');
  ```

  After:

  ```ts
  await db.prepare({ id: 'pg/int4@1' }, (sql, params) => /* … */);
  const upper = fns.raw`UPPER(${f.email})`.returns('pg/text@1');
  ```

- **`db update` takes consent by database name, and `--yes` no longer grants it** — a plan that would destroy data is refused until you type the name of the connected database, and the consent binds to that exact plan by hash. `--yes` never grants it; the CLI style guide has always said a blanket confirmation flag must not stand in for a destructive confirmation. Non-interactive runs grant with `--confirm <database>`. A dry run, or a plan with nothing destructive in it, never asks. Update any CI invocation that relied on `-y` to apply a destructive plan. ([#29986](https://github.com/prisma/prisma/pull/29986))

- **The diagnostic commands exit 4 on findings and 2 on errors** — `db verify`, `db sign`, and `migration check` now distinguish "I ran and found problems" (exit 4) from "I could not run" (exit 2). Exit 1 is reserved for a bug in the CLI itself, and exit 0 still means the check ran and found nothing. `db verify` and `db sign` previously exited 1 on findings, and `migration check` exited 2. Scripts that test for any non-zero exit are unaffected; scripts that match a specific code must be updated. ([#29984](https://github.com/prisma/prisma/pull/29984))

- **Four `migration status` flags are retired** — `--graph`, `--all`, `--limit`, and `--ref` moved to their own commands. An old invocation now gets a typed `CLI.COMMAND_MOVED` error naming the replacement rather than failing as an unknown flag. ([#29982](https://github.com/prisma/prisma/pull/29982))

- **Prepared statements split by their declared result** — `runtime.prepare()` returns one of two handles chosen from the plan the callback builds: a rows plan gives the `PreparedStatement` you already have, consumed with `.query(target, params)`, while a plan whose declared result is an affected-row count gives a `PreparedExecution`, consumed with `.execute(target, params)`. This matters to extension authors: a facade that redeclares `prepare()` changes its return type to `PreparedFor` with no logic change, and a scope that installs the prepared-query bridge must also install the execute bridge or `prepared.execute` throws on the bridge invariant. See the [extension-author recipe](https://github.com/prisma/prisma/blob/v8.0.0-rc.2/skills/prisma-8-extension-upgrade/upgrades/8.0.0-rc.1-to-8.0.0-rc.2/). ([#30006](https://github.com/prisma/prisma/pull/30006))

### Features

- Whole-query raw SQL replaces the classic `$queryRaw` / `$executeRaw` use case. A whole statement is authored with the same tagged template the fragment mechanism already used, terminated with `.returnsRow(rowSpec)` for decoded, typed rows or `.affectedCount()` for a mutation count, and built into an ordinary query plan that flows through the existing lowering, codec, guardrail, and execution machinery — no new query lane and no new execution surface. Row-returning raw queries interpolate into other raw templates as subqueries, which gives CTEs, including data-modifying ones, for free. ([#29997](https://github.com/prisma/prisma/pull/29997))
- `@@check(expression: "…")` declares a CHECK constraint in the schema, and `contract infer` adopts the ones your database already has. Use `name:` for a wire-name prefix, so the physical constraint is `name_<8hex>` hashed over the predicate and compared by name — which means Postgres reprinting the expression never causes drift. Use `map:` to adopt a constraint under its existing physical name, comparing the predicate byte-for-byte. Pulling a database now emits `@@check` for every live check Prisma Next did not derive, so a hand-written constraint is declared from the first pull instead of reading as an undeclared extra. ([#29972](https://github.com/prisma/prisma/pull/29972))
- `@noCheck` opts a column out of the CHECK constraints Prisma Next derives for it, per kind: `@noCheck` suppresses all of them, `@noCheck(membership)` keeps the element-non-null check on a list column while dropping the membership check, and `@noCheck(elementNotNull)` does the reverse. The TypeScript builder equivalent is `.noCheck(...)`. `contract infer` emits the attribute too, so a pulled schema passes `db verify --schema-only` immediately instead of needing one migration first. ([#29928](https://github.com/prisma/prisma/pull/29928))
- Two new column types make integer representation a per-column choice without changing the lossless `BigInt` default. `BigIntNumber` reads and writes as a JavaScript `number`, throwing outside ±(2^53 − 1) instead of rounding. `UnboundedInt` uses PostgreSQL unconstrained `numeric` storage and round-trips integral values as exact `bigint` values at arbitrary magnitude. PostgreSQL contributes both; SQLite contributes `BigIntNumber`. ([#29902](https://github.com/prisma/prisma/pull/29902))
- The minimum supported PostgreSQL version drops from 17 to 15, the oldest version CI has been exercising all along. `init` scaffolds and the `--probe-db` warning threshold follow the new floor. The reasoning is recorded in ADR 244. ([#29971](https://github.com/prisma/prisma/pull/29971))
- Renaming a model or column whose CHECK constraint content is unchanged now plans a single `ALTER TABLE … RENAME CONSTRAINT`, classed `widening`, instead of a drop plus an add. A cosmetic rename no longer needs a destructive-capable plan or a full table revalidation. ([#29894](https://github.com/prisma/prisma/pull/29894))
- Errors carry typed next actions. A failure that has a remedy now ships it as structured data — `nextActions`, each naming a command to run — raised at the site that holds the arguments rather than spelled out in English prose a caller would have to parse. The binary name is templated at the raise site and substituted when rendered, so the suggestion stays correct as the CLI is renamed. ([#29977](https://github.com/prisma/prisma/pull/29977))
- CLI failures report their real error code. `envelope.code` is the stable surface consumers branch on, and a dozen failures previously reported `CONTRACT.VERIFY_FAILED` while hiding the true code in metadata. Every construction site now declares its code explicitly, fourteen new codes were added for the failures that had none, and the generic error path gained `cause` support. ([#29919](https://github.com/prisma/prisma/pull/29919))
- Config loading reports diagnostics per section instead of throwing on the first problem it finds. A command fails only when a section it actually reads is broken, so a malformed `formatter` section no longer blocks `db init`. Each diagnostic is tagged with the config section and field it concerns. ([#29936](https://github.com/prisma/prisma/pull/29936))

### Fixes

- `init` no longer fails at its contract-emit step against the published packages. The step now runs the scaffolded project's own CLI binary as a subprocess rather than loading the new config in-process with the running CLI's bundled loader, and its failure message carries the child's stderr so a real cause is visible. The schema-path prompt also shows its default as placeholder text instead of looking blank until a keypress. ([#30018](https://github.com/prisma/prisma/pull/30018))
- `contract emit` picks the import specifier for the emitted `contract.d.ts` by reading the nearest `package.json` above the file it is writing, rather than falling back to the process working directory. Running the command from the wrong directory previously wrote an unresolvable internal specifier into the generated file. ([#29981](https://github.com/prisma/prisma/pull/29981))
- Synthesized foreign-key-backing index name prefixes are truncated to fit PostgreSQL's 63-byte identifier limit, so a mapped explicit join table no longer fails `contract emit` before the content hash can be appended. User-authored over-budget index prefixes still fail loudly. ([#30025](https://github.com/prisma/prisma/pull/30025))
- A raw row spec column named `__proto__` is now refused loudly instead of silently vanishing — bracket assignment onto an object literal hit the inherited setter, so the key never became an own property and the record was quietly re-parented. `constructor` and `prototype` create ordinary own properties and round-trip faithfully. ([#30014](https://github.com/prisma/prisma/pull/30014))
- The PostgreSQL direct driver no longer ends a caller's transaction. A driver-level read issued while its connection held an open transaction reported no transaction in progress, took the cursor portal-protection path, and wrapped itself in `BEGIN`/`COMMIT` — and that `COMMIT` ended the caller's transaction, so later statements ran autocommit and `ROLLBACK` undid nothing. The driver and its connection now share the transaction-open flag. ([#29920](https://github.com/prisma/prisma/pull/29920))
- ORM mutation reloads encode `Bytes` identities through the column codec, so a repeated upsert keyed on a `Bytes` column no longer raises `ORM.MUTATION_ROW_MISSING`. Every unbound literal entering a select through raw collection state now becomes a typed parameter. ([#29910](https://github.com/prisma/prisma/pull/29910))

### New contributors

- [@EmaToplek](https://github.com/EmaToplek) made their first contribution in [#29903](https://github.com/prisma/prisma/pull/29903)

## v8.0.0-rc.1

This is the first release on the v8 release-candidate line: releases are now versioned `8.0.0-rc.N` instead of `0.x` minors. It also makes every aggregate read back through the codec its target declares — `count()` returns a `bigint` — splits the SQL driver interface into a row-streaming call and a statistics call, and fixes four defects in query planning, emit, and driver error reporting.

### The v8 release-candidate line

Releases are now versioned `8.0.0-rc.1`, `8.0.0-rc.2`, and so on, with the counter advancing on every release. "The v8 RC" is the product name; the number underneath iterates freely, so there is no promise that the last RC before `8.0.0` final is numbered `rc.1`. There are no further `0.x` minors. The policy is written up in [`docs/oss/versioning.md`](https://github.com/prisma/prisma/blob/v8.0.0-rc.1/docs/oss/versioning.md). ([#29899](https://github.com/prisma/prisma/pull/29899))

For every package this repository publishes, `latest` keeps tracking the newest release, RC included. These package names have no pre-v8 stable audience to protect — a bare `npm install` of one of them was already an early-access install, and still is. The bare `prisma` package is not published from this repository; its v8 CLI shim lives in [prisma/prisma-cli](https://github.com/prisma/prisma-cli).

**Existing installs are not moved onto the RC line by `npm update`.** Lockfiles pin resolved versions, and a `^0.x` range can never match a `8.0.0-rc.N` pre-release, because pre-releases do not satisfy stable ranges. Only a fresh install, or an explicit version change on your side, lands on the RC.

Development builds move to the same line: every push to `main` that does not change the root version publishes `8.0.0-rc.X-dev.N` under the `dev` dist-tag.

**An RC respin may still contain breaking changes.** Until `8.0.0` final ships, the pre-1.0 latitude documented in [`docs/oss/versioning.md`](https://github.com/prisma/prisma/blob/v8.0.0-rc.1/docs/oss/versioning.md) carries over: a new `rc.N` may remove or rename APIs, change the semantics of existing ones, or change the contract format. Read the breaking-changes section of each release before you upgrade.

### Breaking changes

- **Aggregate results carry the codec their target declares** — an aggregate is now read back through the codec its target declares for that result rather than through whatever the driver handed over, so aggregate application types change. `count()` is a `bigint` on both PostgreSQL and SQLite, at the top level and inside an include, and an empty relation reads `0n`. On PostgreSQL, `sum` over `int2`/`int4` widens to a `bigint`, while `sum(int8)` and `avg` over any integer are `numeric` and read as exact decimal **strings**; `min`/`max` keep the column's own type, except over `varchar`, which returns `text`. On SQLite, `sum` over an integer column is a `bigint` and `avg` is always a `number`. Sweep your code for equality and arithmetic against an aggregate result (`count === 2` is false when `count` is `2n`) and for `JSON.stringify` over one (it throws on a bigint). `having(...)` operands are the exception and stay plain numbers — they are compared inside SQL and never cross a codec. Regenerate your contracts (`prisma-next contract emit`): `contract.d.ts` gains an `AggregateTypes` block that both the ORM and the SQL builder resolve result types from, and against an older contract an aggregate resolves to `never` in the ORM and `unknown` in the SQL builder. The type is not the only guard: an aggregate whose operation and input codec the composed target does not declare is rejected before the query runs, with the error code `ORM.AGGREGATE_UNSUPPORTED`. See the [upgrade recipe](https://github.com/prisma/prisma/blob/v8.0.0-rc.1/skills/prisma-next-upgrade/upgrades/0.17-to-8.0.0-rc.1/) and the [extension-author recipe](https://github.com/prisma/prisma/blob/v8.0.0-rc.1/skills/prisma-8-extension-upgrade/upgrades/0.17-to-8.0.0-rc.1/). ([#29867](https://github.com/prisma/prisma/pull/29867))

  Before:

  ```ts
  const rows = await posts.include('comments', (comments) => comments.count()).all();
  rows[0].comments === 2; // number; 0 when the relation is empty
  ```

  After:

  ```ts
  const rows = await posts.include('comments', (comments) => comments.count()).all();
  rows[0].comments === 2n; // bigint; 0n when the relation is empty
  ```

- **The SQL driver interface splits row streaming from statement statistics** — `SqlQueryable` (exported from `@internal/sql-relational-core/ast`) is now two methods wide: `query()` streams rows and `execute()` returns `{ affectedRows }`. The separate prepared-execution method is gone; a prepared plan is expressed by an optional `preparedStatementHandle` on the request instead, and a driver branches on whether that property is `undefined`. Application code, query results, and the contract format are unaffected — this only matters if you implement or wrap `SqlQueryable` yourself, in which case update your implementation to the two-method shape. There is no upgrade recipe entry for this; the change is the interface itself. ([#29907](https://github.com/prisma/prisma/pull/29907))

  Before:

  ```ts
  interface SqlQueryable {
    execute<Row>(request: SqlExecuteRequest): AsyncIterable<Row>;
    executePrepared<Row>(request: PreparedExecuteRequest): AsyncIterable<Row>;
    query<Row>(sql: string, params?: readonly unknown[]): Promise<SqlQueryResult<Row>>;
  }
  ```

  After:

  ```ts
  interface SqlQueryable {
    query<Row>(request: SqlExecuteRequest): AsyncIterable<Row>;
    execute(request: SqlExecuteRequest): Promise<SqlStatementStats>;
  }
  ```

### Features

- `prisma-next init` installs one `prisma-8` skill instead of eleven per-workflow skills, and removes the retired skill directories from every agent's install root on each run. Each skill is now installed by name — `prisma-8`, `prisma-next-upgrade`, and `prisma-8-extension-upgrade` — rather than by matching a wildcard against a directory, so a new skill landing beside them is not picked up by accident. ([#29853](https://github.com/prisma/prisma/pull/29853))

### Fixes

- A column, table, or model mapped to a name that is not a bare TypeScript identifier — `@map("has space")`, `@@map("data rows")` — now emits a quoted property key in `contract.d.ts` instead of producing a syntactically invalid file that killed `contract emit`. String literals in emitted TypeScript also survive control characters and line separators, which previously produced the same failure by a different route. ([#29889](https://github.com/prisma/prisma/pull/29889), [#29898](https://github.com/prisma/prisma/pull/29898))
- Nested `some`/`every`/`none` predicates over a self-referential relation now keep a distinct SQL alias at every level, so an inner scope no longer shadows the parent it is supposed to correlate against. This covers one-to-one, many-to-one, one-to-many, implicit many-to-many, and explicit-junction many-to-many relations in both directions, and relations whose physical tables share a bare name across namespaces. ([#29900](https://github.com/prisma/prisma/pull/29900))
- Scalar reducers on a many-to-many include — `count()`, `sum()`, `avg()`, `min()`, `max()` — now traverse the junction table instead of emitting a predicate against a foreign-key column that only exists on the junction, so a filtered relation count over a many-to-many relation returns the right number. ([#29888](https://github.com/prisma/prisma/pull/29888))
- A failed retry of a stale PostgreSQL prepared statement now surfaces a structured error envelope with the code `DRIVER.PREPARE_FAILED`, carrying the normalized driver error as its cause, instead of an unlabelled failure. ([#29907](https://github.com/prisma/prisma/pull/29907))

## v0.17.0

This is the namespace release: Prisma Next now publishes as 17 packages under the `@prisma` scope, and an application depends on exactly one database facade. It also completes the structured error-code scheme across every plane, makes relation-loading lossless for big numbers and temporal values, and gives every SQL index and RLS policy an exact, migratable name.

### Breaking changes

- **One `@prisma` package per application** — the `@prisma-next/*` scope is retired; nothing publishes under it again. An application depends on exactly one database facade — `@prisma/orm-postgres`, `@prisma/orm-sqlite`, or `@prisma/orm-mongo` — plus any extension packs it uses (now named `@prisma/orm-extension-*`); everything else arrives as the facade's exact-pinned dependencies. Regenerating your contract rewrites generated imports to facade entrypoints with no `contractHash` change. See the [0.16-to-0.17 upgrade recipe](https://github.com/prisma/prisma/blob/v0.17.0/skills/upgrade/prisma-next-upgrade/upgrades/0.16-to-0.17/) and the [extension-author recipe](https://github.com/prisma/prisma/blob/v0.17.0/skills/extension-author/prisma-8-extension-upgrade/upgrades/0.16-to-0.17/). ([#29864](https://github.com/prisma/prisma/pull/29864), [#29880](https://github.com/prisma/prisma/pull/29880), [#29883](https://github.com/prisma/prisma/pull/29883), [#29884](https://github.com/prisma/prisma/pull/29884))

  Before:

  ```jsonc
  "dependencies": {
    "@prisma-next/postgres": "0.16.0",
    "@prisma-next/framework-components": "0.16.0",
    "@prisma-next/sql-runtime": "0.16.0"
  }
  ```

  After:

  ```jsonc
  "dependencies": {
    "@prisma/orm-postgres": "0.17.0"
  }
  ```

- **Every published error is a structured envelope with a dotted code** — the four legacy error systems (`PN-CLI-4001`-style codes, `RUNTIME.DECODE_FAILED`-style codes, and codeless error classes) consolidate into one scheme: a structural envelope carrying a `NAMESPACE.SUBCODE` code, recognized by the `isStructuredError` type predicate instead of `instanceof`. The ORM, contract-authoring, adapter/target, extension, and framework planes are all swept; legacy error classes (`PslFormatError`, the Supabase and SQL-escape classes, framework classes) are deleted. Prisma 7's `P1001`-style codes are not carried over. ([#1016](https://github.com/prisma/prisma-next/pull/1016), [#1021](https://github.com/prisma/prisma-next/pull/1021), [#1025](https://github.com/prisma/prisma-next/pull/1025), [#1049](https://github.com/prisma/prisma-next/pull/1049), [#1053](https://github.com/prisma/prisma-next/pull/1053), [#1063](https://github.com/prisma/prisma-next/pull/1063))

  Before:

  ```ts
  if (error instanceof PslFormatError) {
    report(error.diagnostics);
  }
  ```

  After:

  ```ts
  if (isStructuredError(error) && error.code === 'PSL.PARSE_FAILED') {
    report(error.meta.diagnostics);
  }
  ```

- **Content hashes are bare hex** — the `sha256:` prefix is gone from every surface (emitted contracts, migration manifests, refs, CLI output, and the database marker), and loaders reject the prefixed form. Contract hash values are unchanged; `migrationHash` values change. A codemod in the [0.16-to-0.17 recipe](https://github.com/prisma/prisma/blob/v0.17.0/skills/upgrade/prisma-next-upgrade/upgrades/0.16-to-0.17/) converts checked-in migration trees. ([#1033](https://github.com/prisma/prisma-next/pull/1033))

- **Migration contract snapshots move into a content-addressed store** — per-migration sibling snapshot files and ref-paired copies are replaced by a single `migrations/snapshots/<hex>/` store per migrations root; every distinct contract is stored once, and `migration.ts` imports its bookend contracts from the store. This is a clean break with no fallback reader; a one-shot migrator (`scripts/migrate-migrations-layout.mjs`) converts existing trees and re-verifies every `migrationHash` unchanged. ([#1018](https://github.com/prisma/prisma-next/pull/1018), [#1024](https://github.com/prisma/prisma-next/pull/1024))

- **PostgreSQL native types are authored in type position; the `@db.*` attribute channel is removed** — write the native type directly (`VarChar(255)`, `Uuid`, `Timestamptz`) instead of a base type plus `@db.*` attribute; remaining `@db.X(args)` usage fails with the exact replacement spelled out. `Json` re-binds to native `json` storage, with a new `Jsonb` scalar for jsonb (what every pre-0.16 `Json` field meant — switch those fields to keep a byte-identical contract), and `Date` re-binds to the correct `pg/date@1` codec. ([#1022](https://github.com/prisma/prisma-next/pull/1022), [#1036](https://github.com/prisma/prisma-next/pull/1036), [#1054](https://github.com/prisma/prisma-next/pull/1054))

  Before:

  ```prisma
  model User {
    id    String @id @db.Uuid
    name  String @db.VarChar(255)
  }
  ```

  After:

  ```prisma
  model User {
    id    Uuid         @id
    name  VarChar(255)
  }
  ```

- **Relation-loading and aggregates are lossless** — values read through `.include()` no longer pass through lossy JSON: every codec gains an explicit lossless JSON form produced inside the database. 64-bit integers arrive as `bigint` instead of silently rounding, decimals as exact strings, and temporal columns decode correctly. Aggregate result types change accordingly: `count()` is a `bigint`, decimal sums are strings. Regenerate your contract after upgrading. ([#29844](https://github.com/prisma/prisma/pull/29844), [#1023](https://github.com/prisma/prisma-next/pull/1023), [#1051](https://github.com/prisma/prisma-next/pull/1051))

- **SQL indexes and RLS policies are name-identified** — every index and RLS policy carries an exact name in the contract, names travel on the wire, live objects can be adopted by exact name (`@@map`), and a rename converges by renaming instead of drop-and-recreate. ([#1047](https://github.com/prisma/prisma-next/pull/1047), [#29807](https://github.com/prisma/prisma/pull/29807), [#29865](https://github.com/prisma/prisma/pull/29865))

- **`extensionPacks` config key renamed to `extensions`** — in `prisma-next.config.ts`, the TS builder, client options, and the emitted contract's top-level key. The old key fails loudly. Because the key sits in the hashed contract bytes, all contract hashes change: re-emit and re-anchor migrations per the recipe. Two smaller key renames ride along: `contract.source.sourceFormat` → `format`, and the facade `defineConfig` option `outputPath` → `output`. ([#1032](https://github.com/prisma/prisma-next/pull/1032))

- **Count-only mutation terminals renamed** — `createCount(...)` / `updateCount(...)` / `deleteCount()` become `createAndCount(...)` / `updateAndCount(...)` / `deleteAndCount()`; behavior and `Promise<number>` results are unchanged, with no compatibility aliases. ([#1044](https://github.com/prisma/prisma-next/pull/1044))

### Features

- Expression, partial, and unique indexes are authorable in both PSL and the TypeScript builder. ([#1048](https://github.com/prisma/prisma-next/pull/1048))
- `contract infer` reaches full fidelity — indexes, policy blocks, and `@@rls` are captured — and signs the database, so introspect-then-verify works end to end on an adopted database. It also infers 1:1 relations from unique indexes. ([#29808](https://github.com/prisma/prisma/pull/29808), [#1038](https://github.com/prisma/prisma-next/pull/1038))
- Every error code is documented on an in-repo reference page (221 codes), kept complete by a CI check, and error envelopes carry a `docsUrl` pointing at their per-code anchor. ([#1027](https://github.com/prisma/prisma-next/pull/1027), [#29806](https://github.com/prisma/prisma/pull/29806))

### Fixes

- MongoDB write results decode through their type codecs instead of returning raw wire values. ([#29879](https://github.com/prisma/prisma/pull/29879))
- The Postgres runtime driver serializes queries per pinned client, fixing interleaved-query failures on a shared connection. ([#29839](https://github.com/prisma/prisma/pull/29839))
- Mixed-case native-enum casts are quoted, so PascalCase enum type names survive Postgres case-folding. ([#1034](https://github.com/prisma/prisma-next/pull/1034))
- Driver cursor streaming runs inside an explicit transaction, fixing dropped-portal failures under load. ([#1017](https://github.com/prisma/prisma-next/pull/1017))
- Published type declarations name only dependencies a consumer will actually have installed. ([#29862](https://github.com/prisma/prisma/pull/29862))


## v0.16.0

This release makes `contract infer` output round-trip cleanly through `contract emit`, materializes foreign keys and indexes as discrete contract entities, fixes the first-run experience of the Supabase extension end to end, and adds per-codec temporal presets that spell column type and auto-update behavior together.

### Breaking changes

- **Foreign keys and indexes are discrete contract entities** — `contract emit` now materializes each foreign key's `constraint`/`index` authoring booleans into separate persisted entities: a `foreignKeys[]` entry is the referential constraint only, and every backing index (including one backing a foreign key) is its own named `indexes[]` entry. The authoring surface is unchanged (`@relation(index:)`, TS `fk({ constraint, index })`, `foreignKeyDefaults`), and re-running `contract emit` regenerates the new shape with no source change. TypeScript that read `.constraint` / `.index` off a contract's `foreignKeys[]` entry must read the discrete `indexes[]` entry instead. No migration or DDL change — the schema the planner and `db verify` derive is identical. See the [0.15-to-0.16 upgrade recipe](https://github.com/prisma/prisma-next/blob/v0.16.0/skills/upgrade/prisma-next-upgrade/upgrades/0.15-to-0.16/) and the [extension-author recipe](https://github.com/prisma/prisma-next/blob/v0.16.0/skills/extension-author/prisma-next-extension-upgrade/upgrades/0.15-to-0.16/). ([#989](https://github.com/prisma/prisma-next/pull/989))

  Before:

  ```jsonc
  "foreignKeys": [ { "source": { "columns": ["user_id"] }, ..., "constraint": true, "index": true } ],
  "indexes": []
  ```

  After:

  ```jsonc
  "foreignKeys": [ { "source": { "columns": ["user_id"] }, ... } ],
  "indexes": [ { "columns": ["user_id"], "name": "identities_user_id_idx" } ]
  ```

- **A singular back-relation over a non-unique foreign key is rejected at emit** — a schema declaring a 1:1 relation whose foreign-key columns are not covered by a unique constraint previously emitted a contract claiming a guarantee the database cannot enforce. Emit now fails with `PSL_NON_UNIQUE_BACKRELATION`; add `@unique`/`@@unique` to the foreign-key fields, or make the back-relation field a list. ([#1015](https://github.com/prisma/prisma-next/pull/1015))

  Before (accepted, emitted `cardinality: '1:1'`):

  ```prisma
  model Profile {
    id     Int  @id
    userId Int              // no @unique
    user   User @relation(fields: [userId], references: [id])
  }

  model User {
    id      Int      @id
    profile Profile?
  }
  ```

  After: the same schema fails emit with `PSL_NON_UNIQUE_BACKRELATION`. Add `@unique` to `userId` (or make `profile` a `Profile[]` list).

- **`contract infer` declares identity-column defaults, and `db verify --strict` now sees them** — infer emits `@default(autoincrement())` for a Postgres `GENERATED ... AS IDENTITY` column (previously nothing), and `db verify` introspecting a live identity column resolves its default to `autoincrement()` too. If you run `db verify --strict` against a table with an identity column whose contract predates this fix, verify reports that default as an unexpected extra — re-run `contract infer` for the affected table, or add `@default(autoincrement())` by hand. Without `--strict`, nothing changes. ([#1011](https://github.com/prisma/prisma-next/pull/1011))

- **`contract infer` back-relation names no longer double-pluralize** — the hand-rolled pluralization rule turned already-plural table names into `sessionses`; infer now uses real inflection (`sessions` stays `sessions`, `status` still becomes `statuses`). Already-generated `.prisma` files are untouched, but the next `contract infer` run against a database with already-plural table names renames the affected back-relation fields — public field names your code reaches via `.include()`/`.select()` and the generated types — so diff the regenerated file and update call sites. ([#1011](https://github.com/prisma/prisma-next/pull/1011))

- **`@prisma-next/extension-supabase` no longer exports `./test/utils`** — the `bootstrapSupabaseShim` subpath typechecked but never worked from npm (it reads fixture files that were never published, so every call failed with ENOENT). Delete the import and any test setup that called it. ([#997](https://github.com/prisma/prisma-next/pull/997))

### Features

- Per-codec temporal presets carry execution-default behavior as arguments, so a column's exact type and its auto-update behavior can finally be spelled together — e.g. the `timestamp(3)` columns Prisma ORM migrations generate for `@updatedAt`. `temporal.updatedAt()` survives as shorthand for `temporal.timestamptz(onCreate: now, onUpdate: now)`. ([#1003](https://github.com/prisma/prisma-next/pull/1003))

  ```prisma
  model Page {
    updatedAt temporal.timestamp(3, onCreate: now, onUpdate: now)
    lastSeen  temporal.timestamp(3)
    touched   temporal.timestamptz(onUpdate: now)
  }
  ```

- The Postgres target registers its built-in index types (`btree`, `hash`, `gin`, `gist`, `spgist`, `brin`), so `@@index(..., type: "gin")` — which `contract infer` already printed — now emits instead of throwing `unregistered index type`. ([#1011](https://github.com/prisma/prisma-next/pull/1011))

### Fixes

- Using `@prisma-next/extension-supabase` against a stock Supabase project now works first-try: generated migrations for RLS contracts import, typecheck, and run (RLS operations render as methods on the migration base class); `migrate`'s remediation for a missing extension-space migration works when followed verbatim; `db verify` no longer reports phantom missing constraints; `db.asUser(jwt)` supports the ES256/JWKS signing current Supabase uses; and `db.asServiceRole()` queries succeed with the grants a real project provides. ([#997](https://github.com/prisma/prisma-next/pull/997))
- More `contract infer` round-trip fixes: a plain `Decimal` field on Postgres no longer throws `CODEC_PARAMETERIZATION_MISMATCH` at connect, the 1:1 back-relation shape infer prints is accepted by emit, literal-shaped `dbgenerated(...)` defaults compare equal in `db verify` instead of reporting permanent drift, and foreign keys pointing outside the introspected scope are explained in infer's output instead of vanishing silently. ([#1011](https://github.com/prisma/prisma-next/pull/1011))
- MTI variant-narrowed `updateCount`, `deleteCount`, and include-backed `deleteAll` now compile their predicates through a correlated subquery that joins the variant table — previously the generated SQL could reference the variant table without it being in scope. ([#940](https://github.com/prisma/prisma-next/pull/940))
- An explicit `.select(...)` on a polymorphic query or include now restricts MTI variant fields to the selection; unselected variant fields no longer leak into results. Omitting the selection keeps the full default shape. ([#984](https://github.com/prisma/prisma-next/pull/984))
- The language server surfaces config-load failures as a diagnostic on the config file (`PRISMA_NEXT_CONFIG_LOAD_FAILED`) and keeps serving schema diagnostics from the last working configuration when a reload fails, instead of silently wiping every marker. ([#974](https://github.com/prisma/prisma-next/pull/974))
- Migration operations are now ordered by a dependency graph over schema-diff issues instead of a hand-maintained per-kind integer table, fixing drop-order defects (e.g. a column dropping before its own constraint). For code reading the migration-diff internals: `SchemaDiffIssue.reason` is removed — discriminate via the presence of `expected`/`actual`, or the `issueOutcome` helper from `@prisma-next/framework-components/control`. ([#992](https://github.com/prisma/prisma-next/pull/992))

## v0.15.0

This release ships Postgres row-level security end-to-end (policies for every operation, explicit `@@rls` enablement, role declarations — authored in PSL or TypeScript, planned by `migration plan`, drift caught by `db verify`), native Postgres enums (external adoption and a managed lifecycle), the complete introspected Supabase contract, a PSL language server (`prisma-next lsp`) with formatting, completions, and semantic highlighting, native scalar-list columns, PSL many-to-many authoring, and one unified schema differ behind `db verify` and migration planning. SQL ORM includes now decode through codecs, matching top-level reads.

### Breaking changes

- **SQL ORM includes decode through codecs** — every scalar field of an included relation now decodes through its contract-bound codec, matching top-level query results. Code that relied on included fields keeping the database's raw JSON representation must be updated: Postgres `bytea` include fields return `Uint8Array` instead of `\x`-prefixed hex text, timestamp fields return `Date` instead of strings, and custom codec-backed fields return whatever the codec's `decodeJson` produces. Custom SQL codec authors: `encodeJson` / `decodeJson` now use the exact scalar shape the database produces inside JSON values — see the [extension-author recipe](https://github.com/prisma/prisma-next/blob/v0.15.0/skills/extension-author/prisma-next-extension-upgrade/upgrades/0.14-to-0.15/) for the built-in representation changes. ([#942](https://github.com/prisma/prisma-next/pull/942))

  Before:

  ```ts
  const [post] = await db.orm.public.Post.find({ include: { author: true } });
  post.author.avatar;    // '\\x89504e…' (raw hex text)
  post.author.createdAt; // '2026-07-01T12:00:00' (string)
  ```

  After:

  ```ts
  post.author.avatar;    // Uint8Array
  post.author.createdAt; // Date
  ```

- **`db verify --json` reports a single `schema.issues` list** — the split `schema.issues` / `schema.schemaDiffIssues` pair collapses into one `schema.issues` array of `{ path, reason, message, expected?, actual? }`, and the retired `outcome` field is replaced by `reason` (`'missing'` → `'not-found'`, `'extra'` → `'not-expected'`, `'mismatch'` → `'not-equal'`). The same collapse applies to `schema.warnings`. Update scripts or CI steps that read `schemaDiffIssues` or compare `.outcome`. See the [0.14→0.15 upgrade recipe](https://github.com/prisma/prisma-next/blob/v0.15.0/skills/upgrade/prisma-next-upgrade/upgrades/0.14-to-0.15/). ([#921](https://github.com/prisma/prisma-next/pull/921))

  Before:

  ```json
  { "schema": { "issues": [], "schemaDiffIssues": [{ "outcome": "missing", "message": "…" }] } }
  ```

  After:

  ```json
  { "schema": { "issues": [{ "reason": "not-found", "path": ["…"], "message": "…" }] } }
  ```

- **RLS policies require `@@rls` on the target model** — RLS enablement is an explicit, authored table attribute. A `policy_*` block's `target` model must declare `@@rls`, or `contract emit` fails with `PSL_EXTENSION_TARGET_MODEL_MISSING_ATTRIBUTE`. Plan semantics follow the marker: a marked table with RLS off plans `ENABLE ROW LEVEL SECURITY`, removing every policy keeps RLS enabled (fail-closed deny-all), and removing `@@rls` plans `DISABLE ROW LEVEL SECURITY` (requires the destructive allowance). Renaming only a policy's name plans a single `ALTER POLICY … RENAME TO` instead of drop+create. Extension authors constructing `PostgresTableSchemaNode` by hand must supply the now-required `rlsEnabled` boolean. ([#945](https://github.com/prisma/prisma-next/pull/945))

  Before:

  ```prisma
  model Profile {
    id     Uuid   @id
    userId Uuid   @unique
  }
  ```

  After:

  ```prisma
  model Profile {
    id     Uuid   @id
    userId Uuid   @unique
    @@rls
  }
  ```

- **Extension authors: SQL contract authoring requires a target `createNamespace`** — the SQL family no longer materialises a placeholder namespace, so `prismaContract(...)` / `defineContract(...)` from `@prisma-next/sql-contract-psl` / `@prisma-next/sql-contract-ts` need the target's namespace factory (`postgresCreateNamespace` / `sqliteCreateNamespace`); target-pack `defineContract` wrappers already supply it, so app authors are unaffected. `SqlNamespace` is now an abstract class; `buildSqlNamespace`, `buildSqlNamespaceMap`, `SqlBoundNamespace`, and `SqlUnboundNamespace` are removed, and hand-written namespace literals carry the target `kind` (e.g. `'postgres-schema'`) instead of `'sql-namespace'`. See the [extension-author recipe](https://github.com/prisma/prisma-next/blob/v0.15.0/skills/extension-author/prisma-next-extension-upgrade/upgrades/0.14-to-0.15/). ([#864](https://github.com/prisma/prisma-next/pull/864))

- **Extension authors: the coordinate-based schema-diff SPI is retired** — the migration planner and `db verify` now run on one generic node differ. `collectSqlSchemaIssues` / `collectSqlSchemaIssuesPerNamespace`, `diffPostgresDatabaseSchema`, and `SqlControlTargetDescriptor.diffDatabaseSchema` are removed (use `diffSchemas` or a target's `buildXPlanDiff`); `MigrationPlanner.plan()`'s `keepDiffIssue` predicate is replaced by an `ownership` oracle; the issue types `BaseSchemaIssue` / `SchemaIssue` / `EnumValuesChangedIssue` are gone — `SchemaDiffIssue` is the single issue shape everywhere, including the codec `verifyType` hook; and `graphWalkStrategy` is renamed `resolveRecordedPath` in `@prisma-next/migration-tools/aggregate`. See the [extension-author recipe](https://github.com/prisma/prisma-next/blob/v0.15.0/skills/extension-author/prisma-next-extension-upgrade/upgrades/0.14-to-0.15/). ([#921](https://github.com/prisma/prisma-next/pull/921), [#894](https://github.com/prisma/prisma-next/pull/894))

- **Extension authors: restricted-column typing goes through the codec** — a column restricted to a value set derives its TS literal union by rendering each stored value through the codec's `renderValueLiteral(value, side)`, replacing the framework's deleted domain-enum override. Custom codec descriptors used by enum/restricted columns must implement it, or the column widens to the codec's output type. ([#896](https://github.com/prisma/prisma-next/pull/896))

- **Extension authors: Mongo `deriveJsonSchema` sources enums from value sets** — the fourth argument of `deriveJsonSchema` / `derivePolymorphicJsonSchema` changes from a domain-enum map to a value-set map (`contract.storage.namespaces[<ns>].entries.valueSet`). Callers through `mongoContract(...)` / `defineContract(...)` need no change. ([#900](https://github.com/prisma/prisma-next/pull/900))

- **Extension authors: `ScalarFieldState`'s first generic is the column descriptor** — `ScalarFieldState<'pg/text@1', …>` becomes `ScalarFieldState<ColumnTypeDescriptor<'pg/text@1'>, …>`, so field states preserve the whole descriptor type (including native-enum member tuples). Built contract types also keep literal `nativeType` / `typeParams` instead of widening to `string`. ([#958](https://github.com/prisma/prisma-next/pull/958))

- **Extension authors: `native_enum` entities serialize into `contract.json`, keyed by physical type name** — packs declaring native Postgres enums must re-emit their bundled contract so the `entries.native_enum` maps land in the published artifacts (this is what lets a consumer's `contract infer` subtract pack-owned enum types). Code addressing an entry by key switches from the PascalCase name to the physical Postgres type name (`entries.native_enum.aal_level`, not `.AalLevel`). ([#946](https://github.com/prisma/prisma-next/pull/946), [#954](https://github.com/prisma/prisma-next/pull/954))

### Features

- **Postgres row-level security, end-to-end** — PSL gains `policy_select`, `policy_insert`, `policy_update`, `policy_delete`, and `policy_all` blocks (with `using` / `withCheck` predicates and per-role targeting), the `@@rls` enablement attribute, and standalone `role` declarations inside `namespace unbound { }`. `migration plan` plans the full lifecycle (`ENABLE` / `DISABLE ROW LEVEL SECURITY`, policy create/drop, rename via `ALTER POLICY`), and `db verify` fails on policy drift and on declared roles the live cluster lacks. The same surface is authorable in the TypeScript DSL (`policySelect(...)`, `rlsEnabled(model)`, `role(name)`), producing wire-name-identical contracts. ([#771](https://github.com/prisma/prisma-next/pull/771), [#868](https://github.com/prisma/prisma-next/pull/868), [#945](https://github.com/prisma/prisma-next/pull/945), [#950](https://github.com/prisma/prisma-next/pull/950), [#957](https://github.com/prisma/prisma-next/pull/957), [#959](https://github.com/prisma/prisma-next/pull/959))

- **Native Postgres enums** — `CREATE TYPE … AS ENUM` types are first-class again, this time as explicit entities. External types the database already owns (e.g. Supabase's `auth.aal_level`) are declared via `native_enum` blocks, typed as member-value literal unions, adopted by `contract infer`, and read at runtime through the new Postgres-only `db.nativeEnums` accessor. Managed native enums get a migration lifecycle: create/delete, and member addition via `ALTER TYPE … ADD VALUE` (other member changes are refused with a converting-migration hint). Also authorable in the TypeScript DSL via `nativeEnum(name, ...values)` + `field.column(pg.enum(handle))`, with the member union visible in `typeof contract` without an emit. ([#906](https://github.com/prisma/prisma-next/pull/906), [#944](https://github.com/prisma/prisma-next/pull/944), [#949](https://github.com/prisma/prisma-next/pull/949), [#970](https://github.com/prisma/prisma-next/pull/970), [#935](https://github.com/prisma/prisma-next/pull/935), [#958](https://github.com/prisma/prisma-next/pull/958))

- **The complete Supabase contract** — `@prisma-next/extension-supabase` now ships the full introspected description of everything Supabase owns: every `auth` and `storage` table, all native enum types, and the three platform roles (`anon`, `authenticated`, `service_role`), up from the previous 5-table minimum. A secondary `db.asServiceRole().supabase.{sql,orm}` admin root reads Supabase-internal tables as `service_role`, and the extension ships with docs, a real-Supabase acceptance harness, and a user-facing `prisma-next-supabase` skill. ([#845](https://github.com/prisma/prisma-next/pull/845), [#960](https://github.com/prisma/prisma-next/pull/960), [#985](https://github.com/prisma/prisma-next/pull/985), [#987](https://github.com/prisma/prisma-next/pull/987))

- **PSL language server** — a new `prisma-next lsp` subcommand serves diagnostics, formatting, completions (types and block templates), semantic highlighting, folding regions, and symbol-table diagnostics over LSP, backed by the fault-tolerant CST parser (which now fully replaces the legacy parser). `prisma format` formats PSL from the CLI, and a browser playground wires a Monaco editor to the language server. ([#852](https://github.com/prisma/prisma-next/pull/852), [#851](https://github.com/prisma/prisma-next/pull/851), [#850](https://github.com/prisma/prisma-next/pull/850), [#857](https://github.com/prisma/prisma-next/pull/857), [#862](https://github.com/prisma/prisma-next/pull/862), [#871](https://github.com/prisma/prisma-next/pull/871), [#878](https://github.com/prisma/prisma-next/pull/878), [#869](https://github.com/prisma/prisma-next/pull/869), [#856](https://github.com/prisma/prisma-next/pull/856), [#887](https://github.com/prisma/prisma-next/pull/887), [#972](https://github.com/prisma/prisma-next/pull/972))

- **PSL native scalar lists** — scalar-list fields (`String[]`, `Int[]`, …) lower to native array storage columns instead of a JSONB fallback, end-to-end: author, migrate, and infer, gated on the adapter-reported `scalarList` capability. ([#870](https://github.com/prisma/prisma-next/pull/870), [#846](https://github.com/prisma/prisma-next/pull/846))

- **PSL authors many-to-many** — an `N:M` relation with a `through` junction is now authorable in PSL, completing the M:N surface whose read side landed in 0.14. ([#819](https://github.com/prisma/prisma-next/pull/819))

- **Per-migration contract snapshots** — each applied migration persists its contract snapshot in a 1:1 ledger companion table, and the `Migration` base class takes typed start/end contract JSON, exposing `this.startContract` / `this.endContract` views for data-transform migrations. ([#908](https://github.com/prisma/prisma-next/pull/908), [#879](https://github.com/prisma/prisma-next/pull/879))

- **Client-safe static surface** — new `@prisma-next/{postgres,sqlite,mongo}/static` entrypoints export `<target>Static({ contractJson })`, a driver-free `ExecutionContext` plus derived `enums`, query builder, `raw`, and `contract` — safe to import in client bundles. The runtime facades also expose `db.context` and `db.contract`. ([#888](https://github.com/prisma/prisma-next/pull/888))

- **Mongo enums, end-to-end** — enums are authorable for MongoDB in PSL and the TypeScript builder, enforced at the database layer via a planner-generated `$jsonSchema` validator, and typed from a stored value set the same way SQL enums are. The Mongo client also gains `db.raw` and `db.execute(plan)`. ([#834](https://github.com/prisma/prisma-next/pull/834), [#900](https://github.com/prisma/prisma-next/pull/900), [#880](https://github.com/prisma/prisma-next/pull/880))

- **Extension-aware `contract infer`** — `contract infer` omits database elements a stack extension pack's contract already describes, and resolves a foreign key into pack-owned space as a qualified cross-space relation (e.g. `supabase:auth.AuthUser`) instead of re-declaring the pack's tables. ([#919](https://github.com/prisma/prisma-next/pull/919))

- **Variant-declared relations in the ORM** — the `.variant('X')`-narrowed accessor surfaces relations the variant model declares (filterable and includable), alongside the base model's relations. ([#933](https://github.com/prisma/prisma-next/pull/933), [#976](https://github.com/prisma/prisma-next/pull/976))

- **Enum `@@type` inference** — a PSL `enum` block may omit `@@type`; the codec is inferred from the member values (text for string members, int for integers). ([#905](https://github.com/prisma/prisma-next/pull/905))

- **`@relation(index: false)` and `inet` columns** — PSL's `@relation` gains an optional `index` argument for foreign keys whose columns genuinely have no backing index (`contract infer` emits it automatically), and the Postgres target gains a `pg/inet@1` codec so `inet` columns are authorable as `String @db.Inet` and inferrable. ([#960](https://github.com/prisma/prisma-next/pull/960))

### Fixes

- **`@default(false)` survives emission** — the contract canonicalizer no longer strips `value: false` from resolved defaults, so a boolean-`false` column default is present in the emitted `contract.json` and round-trips against live introspection. Re-emitting an affected contract changes its storage hash. ([#904](https://github.com/prisma/prisma-next/pull/904))

- **Mongo reshaping reads decode through codecs** — aggregation reads through `$project` / `$addFields` stages decode their output fields instead of returning raw BSON (a projected `_id` now comes back decoded, not as a raw `ObjectId`). ([#897](https://github.com/prisma/prisma-next/pull/897))

- **`pg` bindings resolve by structure** — a caller-supplied Pool/Client from a duplicated `pg` copy in a bundle now resolves correctly instead of throwing `Unable to determine pg binding type` at boot; new `isPgPool` / `isPgClient` guards are exported from `@prisma-next/postgres/runtime`. ([#969](https://github.com/prisma/prisma-next/pull/969))

- **Array columns verify cleanly** — a scalar-list column's derived schema IR keeps the bare element type with `many: true` (previously every list column verified `not-equal` against live introspection); Postgres introspection also excludes expression-keyed indexes and no longer collides unique and non-unique indexes over identical columns. ([#960](https://github.com/prisma/prisma-next/pull/960))

- **Stack-missing migration errors name the failing operation** — the error raised when a migration references an operation the stack doesn't provide now says which operation. ([#953](https://github.com/prisma/prisma-next/pull/953))

### New contributors

- [@sorenbs](https://github.com/sorenbs) made their first contribution in [#912](https://github.com/prisma/prisma-next/pull/912)

## v0.14.0

This release reshapes the enum surface (PSL `enum` is now a domain concept backed by a value-set CHECK constraint, not a native Postgres type), makes the SQL builder always-qualified by namespace, adds native UUID storage on Postgres, ships a new fault-tolerant PSL parser, completes the read side of many-to-many (correlated includes plus `some` / `every` / `none` filters through the junction), and adds a Supabase façade alongside several runtime-class renamings. Most breaking changes have a matching codemod or upgrade recipe.

### Breaking changes

- **PSL `enum` becomes the domain enum** — an `enum` block now authors a text-class column whose value set is enforced by a CHECK constraint, not a native `CREATE TYPE … AS ENUM`. Each block must declare `@@type("<codec-id>")` (typically `pg/text@1`) and map members to database values with `Name = "value"`. The transitional `enum2` keyword is retired (rename to `enum` — emitted contract is identical). Native enum machinery is deleted: `enumType(name, values[])` / `enumColumn` from `@prisma-next/adapter-postgres/column-types`, the `pg/enum@1` codec, and adoption of native enum types in `contract infer` are all gone. Databases carrying a native enum type need a one-time converting migration (ALTER column to `text` USING `::text`, add the value-set CHECK, `DROP TYPE`) — `contract infer` refuses native enum types and names them. See the [0.13→0.14 upgrade recipe](https://github.com/prisma/prisma-next/blob/v0.14.0/skills/upgrade/prisma-next-upgrade/upgrades/0.13-to-0.14/) and the [extension-author recipe](https://github.com/prisma/prisma-next/blob/v0.14.0/skills/extension-author/prisma-next-extension-upgrade/upgrades/0.13-to-0.14/). ([#817](https://github.com/prisma/prisma-next/pull/817))

  Before:

  ```prisma
  enum user_type {
    admin
    user
  }
  ```

  After:

  ```prisma
  enum user_type {
    @@type("pg/text@1")
    admin = "admin"
    user  = "user"
  }
  ```

- **Query builder and ORM are always qualified by namespace** — the flat by-bare-name accessors are removed at the builder layer; the Postgres facade exposes the namespaced surface. On Postgres, `db.sql.<table>` becomes `db.sql.<namespace>.<table>` and `db.orm.<Model>` becomes `db.orm.<namespace>.<Model>` (`public` for a standard single-schema project). Direct builder calls (`sql.<table>`, `orm.<Model>`) migrate the same way. SQLite and Mongo are unaffected — their single-namespace facade keeps the flat surface working. No codemod: the correct namespace is the one each table/model is declared in. The generated `contract.d.ts` also drops the flat top-level `export type Models` — read models per-namespace as `Contract['domain']['namespaces']['<namespace>']['models']` and re-emit. See the [0.13→0.14 upgrade recipe](https://github.com/prisma/prisma-next/blob/v0.14.0/skills/upgrade/prisma-next-upgrade/upgrades/0.13-to-0.14/). ([#778](https://github.com/prisma/prisma-next/pull/778))

  Before:

  ```ts
  const users = await db.sql.user.select('id', 'email').build().execute();
  const alice = await db.orm.User.find({ where: { id } });
  ```

  After:

  ```ts
  const users = await db.sql.public.user.select('id', 'email').build().execute();
  const alice = await db.orm.public.User.find({ where: { id } });
  ```

- **UUID field presets renamed by storage encoding** — `field.uuid()` → `field.uuidString()`, `field.id.uuidv4()` → `field.id.uuidv4String()`, `field.id.uuidv7()` → `field.id.uuidv7String()`. The new names describe the `char(36)` storage encoding (the emitted codec, `sql/char@1`, is unchanged). Postgres-native `uuid` columns use the new `field.uuidNative()` / `field.id.uuidv4Native()` / `field.id.uuidv7Native()` presets from `@prisma-next/postgres/contract-builder`. The rename is mechanical — a colocated codemod ships in the [0.13→0.14 upgrade recipe](https://github.com/prisma/prisma-next/blob/v0.14.0/skills/upgrade/prisma-next-upgrade/upgrades/0.13-to-0.14/). ([#810](https://github.com/prisma/prisma-next/pull/810))

  Before:

  ```ts
  id: field.id.uuidv7(),
  externalId: field.uuid(),
  ```

  After:

  ```ts
  id: field.id.uuidv7String(),
  externalId: field.uuidString(),
  ```

- **Postgres migration op factories become methods on `Migration`** — the bare op factory functions previously exported from `@prisma-next/postgres/migration` (and the `@prisma-next/target-postgres/migration` alias) are removed. Each is now a protected method on the `PostgresMigration` base class — call it as `this.<op>(...)`. Positional arguments are replaced by a single options object. A codemod ships in the [0.13→0.14 upgrade recipe](https://github.com/prisma/prisma-next/blob/v0.14.0/skills/upgrade/prisma-next-upgrade/upgrades/0.13-to-0.14/). ([#813](https://github.com/prisma/prisma-next/pull/813))

  Before:

  ```ts
  import { addForeignKey, dropColumn } from '@prisma-next/postgres/migration';

  override get operations() {
    return [
      dropColumn('public', 'user', 'legacyName'),
      addForeignKey('public', 'post', { name: 'post_userId_fkey', columns: ['userId'], references: { schema: 'public', table: 'user', columns: ['id'] } }),
    ];
  }
  ```

  After:

  ```ts
  override get operations() {
    return [
      this.dropColumn({ schema: 'public', table: 'user', column: 'legacyName' }),
      this.addForeignKey({ schema: 'public', table: 'post', foreignKey: { name: 'post_userId_fkey', columns: ['userId'], references: { schema: 'public', table: 'user', columns: ['id'] } } }),
    ];
  }
  ```

- **SQL runtime class renames** — `@prisma-next/sql-runtime` exports `abstract class SqlRuntimeBase` (previously `SqlRuntime`). The bare names `PostgresRuntime` and `SqliteRuntime` are now **interfaces** — the types to depend on in extension and app code. The concrete classes are `PostgresRuntimeImpl` (from `@prisma-next/postgres/runtime`) and `SqliteRuntimeImpl` (from `@prisma-next/sqlite/runtime`). Code that referenced the class names to subclass them switches to the `Impl` names. Code using the facade factories (`postgres(...)`, `sqlite(...)`) is unaffected. ([#806](https://github.com/prisma/prisma-next/pull/806))

- **`createRuntime` removed from `@prisma-next/sql-runtime`** — use the target facade factory (`postgres(...)` / `sqlite(...)`) or construct the target class directly (`new PostgresRuntimeImpl({...})` / `new SqliteRuntimeImpl({...})`). The constructor options match what `createRuntime` accepted, except `stackInstance` is not taken — pass `adapter` directly. App code using the facade factories is unaffected. ([#806](https://github.com/prisma/prisma-next/pull/806))

- **`SqlContractSerializer` no longer accepts Postgres contracts** — the family serializer's entries registry only knows SQL-family built-ins (`table`, `valueSet`) and rejects the Postgres-specific `type` key that every Postgres namespace carries. Migration files and app code that deserialize a Postgres-emitted contract must use `PostgresContractSerializer` from `@prisma-next/target-postgres/runtime`. SQLite and family-only contracts are unaffected. ([#812](https://github.com/prisma/prisma-next/pull/812))

  Before:

  ```ts
  import { SqlContractSerializer } from '@prisma-next/family-sql/ir';
  const contract = new SqlContractSerializer().deserializeContract(json) as Contract;
  ```

  After:

  ```ts
  import { PostgresContractSerializer } from '@prisma-next/target-postgres/runtime';
  const contract = new PostgresContractSerializer().deserializeContract(json) as Contract;
  ```

- **Extension authors: `SqlNamespace.entries` is an open dictionary** — the closed shape (`{ table?, valueSet? }`) is gone. `entries` is now `Readonly<Record<string, Readonly<Record<string, unknown>>>>`, so dot-access like `.entries.table` no longer compiles. Read tables via the `namespaceTables(ns)` helper from `@prisma-next/sql-contract/types`, or via bracket notation `entries['table']`; the concrete class instances still expose typed getters (`ns.table`). See the [extension-author recipe](https://github.com/prisma/prisma-next/blob/v0.14.0/skills/extension-author/prisma-next-extension-upgrade/upgrades/0.13-to-0.14/). ([#812](https://github.com/prisma/prisma-next/pull/812))

### Features

- **Postgres-native UUID storage** — `field.uuidNative()` / `field.id.uuidv4Native()` / `field.id.uuidv7Native()` from `@prisma-next/postgres/contract-builder` author columns backed by the native `uuid` type. The cross-target `*String()` presets continue to emit `char(36)`. ([#810](https://github.com/prisma/prisma-next/pull/810))

- **Many-to-many reads land** — `N:M` relations through a `through` junction can now be eagerly loaded via `include()` (correlated reads, slice 1) and filtered with `some` / `every` / `none` through the junction (slice 2). M:N validation arrived in 0.13; the runtime read surface is wired up in this release. ([#679](https://github.com/prisma/prisma-next/pull/679), [#680](https://github.com/prisma/prisma-next/pull/680))

- **Supabase façade** — `@prisma-next/extension-supabase` ships a `supabase()` façade and `SupabaseRuntime` that composes the cross-contract foreign keys introduced in 0.13 into a runnable extension. ([#792](https://github.com/prisma/prisma-next/pull/792))

- **Fault-tolerant PSL parser** — a new recursive-descent parser produces a full syntax tree (`SourceFile`) even when the input contains errors, so editor integrations can report diagnostics and surface partial structure without bailing on the first failure. ([#795](https://github.com/prisma/prisma-next/pull/795))

- **Custom and parameterized codecs in control-path queries** — adapters now honor custom and parameterized codecs when encoding values on the control path (catalog reads, schema-verification queries, migration-state lookups), matching how user-data queries already handled them. ([#807](https://github.com/prisma/prisma-next/pull/807))

- **`contract infer` writes a `pragma` header** — inferred PSL contracts now carry a `pragma` block recording the inference source and options, so re-running infer or auditing a generated schema is unambiguous. ([#801](https://github.com/prisma/prisma-next/pull/801))

- **Per-namespace typed resolution in the builder** — the emitted `contract.d.ts` TypeMaps nest by namespace, so the query builder and ORM client resolve each namespace's own columns and fields — fixing same-bare-name models declared in more than one namespace. Re-emit picks up the new shape. ([#803](https://github.com/prisma/prisma-next/pull/803))

- **Enum input types are exhaustively typed in the emitted `.d.ts`** — an enum-restricted field's input type renders as the literal member union (matching the output side), so create/update calls are exhaustiveness-checked at compile time. Re-emit picks up the new shape. ([#797](https://github.com/prisma/prisma-next/pull/797))

- **Typed `db.enums.<namespace>.<Name>` accessor** — the emitter generates a `domain` block in `contract.d.ts` that exposes each PSL-authored enum as a literal-typed `ContractEnumAccessor` (`values`, `names`, `members`). `contract.json` is unchanged; re-emit picks up the new types. ([#809](https://github.com/prisma/prisma-next/pull/809))

- **Enum member defaults via `@default(EnumType.Member)`** — the PSL interpreter and contract-ts authoring surface resolve a member default to the corresponding database value literal. ([#808](https://github.com/prisma/prisma-next/pull/808))

### Fixes

- **`sql-orm-client` model accessors typed by selected variant** — accessing a model on the ORM client narrows the result type to the selected variant rather than the union of all variants. ([#790](https://github.com/prisma/prisma-next/pull/790))

- **Emitter emits enum input literals** — fixes a hole where enum-restricted input types fell back to the codec's broad input type instead of the literal member union. ([#797](https://github.com/prisma/prisma-next/pull/797))

- **Un-namespaced Postgres models default to `public`** — un-namespaced models in a Postgres contract correctly default to the `public` namespace per ADR 223; the spurious empty `__unbound__` storage slot is gone. Re-emit picks up the shape change. ([#838](https://github.com/prisma/prisma-next/pull/838))

## v0.13.0

This release makes namespaces a first-class part of the query surface, adds cross-contract foreign keys to the SQL ORM, makes many-to-many a validatable contract shape, introduces a per-object control policy (`@@control`) that decides what Prisma manages, ships domain enums backed by storage value-sets, and gives the migration CLI a unified graph-tree view across `list` / `log` / `status` / `show`. Telemetry also flips from opt-in to opt-out. A few changes require a one-time contract re-emit — all are covered by the linked upgrade recipes.

### Breaking changes

- **Telemetry is now opt-out** — anonymous CLI telemetry is collected by default and you opt out, where previously you opted in. Set `PRISMA_NEXT_DISABLE_TELEMETRY=1` (or `DO_NOT_TRACK=1`) to turn it off. See [`docs/Telemetry.md`](https://github.com/prisma/prisma-next/blob/v0.13.0/docs/Telemetry.md) for what is collected and every opt-out signal. ([#676](https://github.com/prisma/prisma-next/pull/676))

- **MTI variant tables materialize a base-PK link column** — a PSL `@@base(Parent, "tag")` variant that carries its own `@@map` (and is therefore stored in its own table) now emits a base-PK link column in storage: the variant table gains a copy of the base table's primary-key column(s), a primary key over them, and a cascading foreign key (`ON DELETE CASCADE`) referencing the base table's primary key. Previously the variant table held only the variant-specific columns with no primary key and no link to its base. This changes the emitted `contract.json` / `contract.d.ts` and the contract's `storageHash`. Re-emit your contract, then plan and apply the matching migration. Variants that share the base table (no own `@@map`) are unaffected. See the [0.12→0.13 upgrade recipe](https://github.com/prisma/prisma-next/blob/v0.13.0/skills/upgrade/prisma-next-upgrade/upgrades/0.12-to-0.13/). ([#669](https://github.com/prisma/prisma-next/pull/669))

  Before (emitted `contract.json`, variant table `bug`):

  ```json
  "bug": {
    "columns": {
      "severity": { "codecId": "pg/text@1", "nullable": false }
    }
  }
  ```

  After:

  ```json
  "bug": {
    "columns": {
      "id": { "codecId": "sql/char@1", "nullable": false },
      "severity": { "codecId": "pg/text@1", "nullable": false }
    },
    "primaryKey": { "columns": ["id"] },
    "foreignKeys": [
      {
        "name": "bug_id_fkey",
        "columns": ["id"],
        "references": { "table": "task", "columns": ["id"] },
        "onDelete": "cascade"
      }
    ]
  }
  ```

- **Contract storage IR moved to a namespace envelope** — the SQL/Mongo storage IR is now keyed by namespace (`storage.namespaces.<ns>.entries.<kind>`), and cross-references are explicit `{ namespace, model }` objects in `domain`. Consumer impact is mechanical: re-emit with `prisma-next contract emit` to pick up the new shape. No codemod or source change is required, but the contract's `storageHash` changes, so plan and apply a migration afterward. ([#715](https://github.com/prisma/prisma-next/pull/715))

- **Extension authors: codec-resolution SPI takes a leading `namespaceId`** — `CodecDescriptorRegistry.codecRefForColumn(table, column)` is now `codecRefForColumn(namespaceId, table, column)`, and the free `codecRefForStorageColumn(storage, table, column)` is now `codecRefForStorageColumn(storage, namespaceId, table, column)` (both in `@prisma-next/sql-relational-core`). Thread the namespace the table lives in through every call site that stamps `codec` onto AST nodes. There is no codemod — the right namespace is call-site-specific. See the [0.12→0.13 extension-author recipe](https://github.com/prisma/prisma-next/blob/v0.13.0/skills/extension-author/prisma-next-extension-upgrade/upgrades/0.12-to-0.13/). ([#715](https://github.com/prisma/prisma-next/pull/715))

  Before:

  ```ts
  const ref = descriptors.codecRefForColumn('document', 'embedding');
  ```

  After:

  ```ts
  const ref = descriptors.codecRefForColumn('public', 'document', 'embedding');
  ```

- **Extension authors: empty `typeParams` stripped from `storage.types`** — the canonicalizer now omits `typeParams` from `storage.types` entries when it is an empty object (e.g. a `types { Uuid = String @db.Uuid }` named-type alias). Runtime behaviour is unchanged, but the emitted `contract.json` and its `storageHash` differ. If your extension shipped a `contract.json` with `"typeParams": {}`, re-emit and re-pin your migration baselines. See the [0.12→0.13 extension-author recipe](https://github.com/prisma/prisma-next/blob/v0.13.0/skills/extension-author/prisma-next-extension-upgrade/upgrades/0.12-to-0.13/). ([#753](https://github.com/prisma/prisma-next/pull/753))

### Features

- **Namespace-aware DSL/ORM surface** — the typed query and ORM surface now exposes namespaced accessors so models in different namespaces are addressed explicitly and two same-named tables in different namespaces no longer collide. Additive — existing single-namespace code is unchanged. ([#720](https://github.com/prisma/prisma-next/pull/720))

- **Many-to-many is now a validatable contract shape** — `N:M` relations carrying a `through` junction descriptor are now a first-class, validatable part of the contract (they previously failed validation). The ORM runtime surface for M:N — `.include()` across the junction, `some`/`every`/`none` filters, and junction writes — is not wired up yet and lands in a follow-up release; nested M:N mutations currently throw. ([#669](https://github.com/prisma/prisma-next/pull/669), [#678](https://github.com/prisma/prisma-next/pull/678))

- **Cross-contract foreign keys** — a relation field can reference a model owned by another contract space (e.g. `supabase:auth.AuthUser`), with named-type aliases (`types { Uuid = String @db.Uuid }`) for database-native column types. The planner and verifier resolve the cross-space reference and emit the foreign key, including cascading deletes. See the [0.12→0.13 upgrade recipe](https://github.com/prisma/prisma-next/blob/v0.13.0/skills/upgrade/prisma-next-upgrade/upgrades/0.12-to-0.13/) for the authoring pattern. ([#745](https://github.com/prisma/prisma-next/pull/745), [#752](https://github.com/prisma/prisma-next/pull/752), [#756](https://github.com/prisma/prisma-next/pull/756), [#765](https://github.com/prisma/prisma-next/pull/765))

  ```prisma
  types {
    Uuid = String @db.Uuid
  }

  namespace public {
    model Profile {
      id       String @id @default(uuid())
      username String
      userId   Uuid   @unique
      user     supabase:auth.AuthUser @relation(fields: [userId], references: [id], onDelete: Cascade)
      @@map("profile")
    }
  }
  ```

- **Per-object control policy (`@@control`)** — a model or other contract object can declare whether Prisma manages its schema, and a contract can set a `defaultControlPolicy`. Migration DDL generation and schema verification react to each object's policy, so you can keep externally-owned objects out of Prisma's managed surface. ([#717](https://github.com/prisma/prisma-next/pull/717), [#711](https://github.com/prisma/prisma-next/pull/711))

- **Domain enums with storage value-sets** — enums are now a domain concept backed by storage value-sets. On Postgres, `enum` blocks lower to a native enum type (`CREATE TYPE … AS ENUM`); SQL targets without native enum support approximate the allowed values with check constraints. ([#750](https://github.com/prisma/prisma-next/pull/750), [#755](https://github.com/prisma/prisma-next/pull/755))

- **Unified migration graph view in the CLI** — `migration list`, `log`, `status`, and `show` now render the migration history as a consistent graph tree with colored lanes, a `--legend`, and one schema-locked `--json` shape across the read commands. `migrate --show` previews the migration path read-only before you apply it. ([#706](https://github.com/prisma/prisma-next/pull/706), [#704](https://github.com/prisma/prisma-next/pull/704), [#705](https://github.com/prisma/prisma-next/pull/705), [#735](https://github.com/prisma/prisma-next/pull/735), [#741](https://github.com/prisma/prisma-next/pull/741), [#767](https://github.com/prisma/prisma-next/pull/767))

- **Readable per-migration ledger** — the migration apply ledger is now a per-migration journal, read back as one flat chronological table by `migration log`. ([#665](https://github.com/prisma/prisma-next/pull/665), [#704](https://github.com/prisma/prisma-next/pull/704))

- **`db.transaction()` on the SQLite facade** — `@prisma-next/sqlite` gains a facade-level transaction API (`db.transaction(async (tx) => …)`), mirroring the Postgres facade. ([#737](https://github.com/prisma/prisma-next/pull/737))

- **Declarative SPI for extension-contributed PSL blocks** — extensions can declare top-level PSL blocks declaratively, and `contract infer` round-trips them through a generic PSL printer. ([#753](https://github.com/prisma/prisma-next/pull/753), [#754](https://github.com/prisma/prisma-next/pull/754), [#757](https://github.com/prisma/prisma-next/pull/757))

- **`@prisma-next/extension-supabase`** — a new extension package and an `examples/supabase` walking skeleton that wires a cross-contract foreign key from an app model to Supabase's `auth` schema. ([#746](https://github.com/prisma/prisma-next/pull/746), [#765](https://github.com/prisma/prisma-next/pull/765))

- **STI variants can declare their own fields** — a PSL `@@base(Parent, "tag")` variant with no own `@@map` (single-table inheritance) may now declare its own scalar fields. Each is materialized as a (nullable) column on the shared base table, and the variant no longer emits a stray shadow table. Previously such a contract failed to emit with `references non-existent column`. Existing contracts re-emit identically. ([#669](https://github.com/prisma/prisma-next/pull/669))

- **Backward cursor pagination** — `OrderByItem.reverse()` flips an order-by direction for fetching the previous page. ([#671](https://github.com/prisma/prisma-next/pull/671))

- **Postgres JSON defaults emit a `::jsonb` / `::json` cast** — JSON column defaults now carry the explicit cast in generated DDL. ([#763](https://github.com/prisma/prisma-next/pull/763))

### Fixes

- Constraintless foreign keys are skipped in offline schema projection. ([#744](https://github.com/prisma/prisma-next/pull/744))
- Storage-sort comparison is now collation-independent. ([#721](https://github.com/prisma/prisma-next/pull/721))

## v0.12.0

Namespaces become first-class: un-namespaced Postgres models now live in `public`, the application plane is symmetric with storage, and every cross-namespace reference is explicit. This release also ratifies a version-support policy (Node 24+), simplifies runtime marker verification, closes MongoDB validators by default, and adds raw SQL to the typed builder. Several contract-shape changes require a one-time re-emit — most are mechanical and covered by the linked upgrade recipes.

### Breaking changes

- **Supported-version floors raised** — the supported floor for each dependency is now the latest GA release we test against: Node.js `>=24` (declared in every package's `engines`), TypeScript `>=5.9`, PostgreSQL `17`, and MongoDB `8.0`. Bump your runtime and toolchain to meet these floors before upgrading. ([#659](https://github.com/prisma/prisma-next/pull/659))
- **Un-namespaced Postgres models default to `public`** — models without an explicit namespace now emit under the `public` namespace instead of the `__unbound__` sentinel (`postgres-unbound-schema` → `postgres-schema`); explicit `namespace unbound { … }` still round-trips to `__unbound__`. Re-emit your contract so `contract.json` / `contract.d.ts` pick up the new namespace key. See the [0.11→0.12 upgrade recipe](https://github.com/prisma/prisma-next/blob/v0.12.0/skills/upgrade/prisma-next-upgrade/upgrades/0.11-to-0.12/). ([#662](https://github.com/prisma/prisma-next/pull/662))

  Before (emitted `contract.json`):

  ```json
  "storage": {
    "namespaces": {
      "__unbound__": { "id": "__unbound__", "kind": "postgres-unbound-schema" }
    }
  }
  ```

  After:

  ```json
  "storage": {
    "namespaces": {
      "public": { "id": "public", "kind": "postgres-schema" }
    }
  }
  ```

- **Symmetric domain plane** — models and value objects moved from flat `contract.models` / `contract.valueObjects` to `contract.domain.namespaces.<ns>`, and emitted `contract.d.ts` exports `Models` via `ContractModelsMap<Contract>` instead of `Contract['models']`. Re-emit your contract; consumers reading the flat shape must adopt the namespaced helpers. See the [0.11→0.12 upgrade recipe](https://github.com/prisma/prisma-next/blob/v0.12.0/skills/upgrade/prisma-next-upgrade/upgrades/0.11-to-0.12/) (extension authors: the [extension-author recipe](https://github.com/prisma/prisma-next/blob/v0.12.0/skills/extension-author/prisma-next-extension-upgrade/upgrades/0.11-to-0.12/) also covers the removal of the `@prisma-next/contract/testing` subpath — test factories now live in `@repo/test-utils`). ([#653](https://github.com/prisma/prisma-next/pull/653))

  Before (consuming emitted `contract.d.ts`):

  ```ts
  type Models = Contract['models'];
  ```

  After:

  ```ts
  type Models = ContractModelsMap<Contract>;
  ```

- **Cross-namespace references are explicit `{ namespace, model }` pairs** — emitted contract roots and `relation.to` now carry an explicit `{ namespace, model }` object (namespace branded as `NamespaceId`) rather than a bare model-name string. Re-emit your contract, and update any code that read `relation.to` (or a root) as a string to read `.model` / `.namespace`. ([#600](https://github.com/prisma/prisma-next/pull/600))

  Before (consuming emitted `contract.d.ts`):

  ```ts
  // relation.to was a bare model-name string
  readonly to: 'User';
  ```

  After:

  ```ts
  // relation.to is now an explicit { namespace, model }
  readonly to: { readonly namespace: 'public' & NamespaceId; readonly model: 'User' };
  ```

- **`capabilities` removed from `defineContract`** — the `capabilities` field on the first argument of `defineContract({ … }, …)` is gone; capabilities are now contributed automatically by target components and the extension packs in `extensionPacks`. Delete the `capabilities: { … }` block from every call site and re-emit. See the [0.11→0.12 upgrade recipe](https://github.com/prisma/prisma-next/blob/v0.12.0/skills/upgrade/prisma-next-upgrade/upgrades/0.11-to-0.12/). ([#574](https://github.com/prisma/prisma-next/pull/574))

  Before:

  ```ts
  export const contract = defineContract(
    {
      extensionPacks: { pgvector },
      capabilities: { postgres: { lateral: true, jsonAgg: true } },
    },
    ({ field, model }) => {
      // … model definitions …
    },
  );
  ```

  After:

  ```ts
  export const contract = defineContract(
    { extensionPacks: { pgvector } },
    ({ field, model }) => {
      // … model definitions …
    },
  );
  ```

- **`verifyMarker` replaces `verify` / `RuntimeVerifyOptions`** — the SQL runtime's `verify: { mode, requireMarker }` option is replaced by `verifyMarker?: 'onFirstUse' | false` (default `'onFirstUse'`), and the runtime no longer throws on contract-marker drift — it emits one `warn`-level log line per runtime instance and proceeds. The `RuntimeVerifyOptions` export is removed in favour of `VerifyMarkerOption`. Migrate `verify` call sites and switch fail-fast verification to the `db-verify` CLI. See the [0.11→0.12 upgrade recipe](https://github.com/prisma/prisma-next/blob/v0.12.0/skills/upgrade/prisma-next-upgrade/upgrades/0.11-to-0.12/). ([#592](https://github.com/prisma/prisma-next/pull/592))

  Before:

  ```ts
  const runtime = createRuntime({
    stackInstance,
    context,
    driver,
    verify: { mode: 'onFirstUse', requireMarker: false },
  });
  ```

  After:

  ```ts
  const runtime = createRuntime({
    stackInstance,
    context,
    driver,
    // verifyMarker omitted — 'onFirstUse' is the default; pass `false` to skip
  });
  ```

- **Migration manifest closed; `labels`/`hints` removed** — the on-disk `migration.json` schema is now closed and no longer carries `labels` or `hints`; a manifest still holding either key fails to load with `INVALID_MANIFEST`. Both fields also leave the content-addressed migration identity, so `migrationHash` changes. Run the colocated codemod to strip the keys and recompute each hash. See the [0.11→0.12 upgrade recipe](https://github.com/prisma/prisma-next/blob/v0.12.0/skills/upgrade/prisma-next-upgrade/upgrades/0.11-to-0.12/). ([#615](https://github.com/prisma/prisma-next/pull/615))
- **MongoDB emits closed `$jsonSchema` validators by default** — every emitted object schema (collection validators, nested objects, and `oneOf` branches) now carries `additionalProperties: false`, and each non-variant Mongo model must resolve to an `objectId` `_id` before emit succeeds. Re-emit your Mongo contracts and apply the open→closed validator change (the planner classifies it as destructive). See the [0.11→0.12 upgrade recipe](https://github.com/prisma/prisma-next/blob/v0.12.0/skills/upgrade/prisma-next-upgrade/upgrades/0.11-to-0.12/). ([#637](https://github.com/prisma/prisma-next/pull/637))
- **`mongodb` is now a user-supplied peer dependency** — `@prisma-next/driver-mongo`, `@prisma-next/adapter-mongo`, and `@prisma-next/mongo` no longer bundle `mongodb`; install `mongodb@^7` yourself as a peer dependency. ([#597](https://github.com/prisma/prisma-next/pull/597))
- **`.distinct(cols)` now collapses to one row per group** — `.distinct(cols)` on the SQL ORM `Collection` (and on nested `.include(…)`) now keeps a single representative row per `(cols)` group, matching Prisma semantics; previously it did not collapse when the projection carried other distinguishing columns. No call-site change is required, but query results change — review any logic or fixtures that relied on the old non-collapsing output. Extension authors implementing `ExprVisitor` / exhaustive `expr.kind` switches must handle the new `WindowFuncExpr` variant — see the [extension-author recipe](https://github.com/prisma/prisma-next/blob/v0.12.0/skills/extension-author/prisma-next-extension-upgrade/upgrades/0.11-to-0.12/). ([#576](https://github.com/prisma/prisma-next/pull/576))
- **In-repo CipherStash extension removed** — `@prisma-next/extension-cipherstash` is no longer published from this repo; CipherStash's encrypted-field support now ships from CipherStash's own repository as `@cipherstash/prisma-next`. Depend on that package instead. ([#650](https://github.com/prisma/prisma-next/pull/650))

### Features

- Customize where the contract emitter writes via `outputPath` in `prisma-next.config.ts` or `--output-path` on `prisma-next contract emit`. ([#584](https://github.com/prisma/prisma-next/pull/584))
- Raw SQL in the typed query builder (`rawSql`) for Postgres and SQLite, so escape-hatch expressions compose with the rest of the builder. ([#594](https://github.com/prisma/prisma-next/pull/594))
- `migration list` rewritten to show the complete migration set, ref/graph context, and multi-space output instead of only the migrations along a single chain. ([#603](https://github.com/prisma/prisma-next/pull/603))
- `migration graph --tree` renders a condensed annotated-tree view of the migration topology. ([#658](https://github.com/prisma/prisma-next/pull/658))
- Roll back migrations without editing contract source: reverse edges are now plannable and applyable via `--to`. ([#635](https://github.com/prisma/prisma-next/pull/635))
- Single-query include aggregates in the SQL ORM client — counts and aggregates on included relations are fetched in one query rather than fanning out. ([#596](https://github.com/prisma/prisma-next/pull/596))
- `planExecutionId` on `RuntimeMiddlewareContext`, a fresh per-`execute()` identity letting middleware correlate `beforeExecute` and `afterExecute` for the same call. ([#605](https://github.com/prisma/prisma-next/pull/605))
- Mongo middleware can rewrite query parameters in `beforeExecute` before they are encoded, restoring parity with the SQL param-mutator seam. ([#652](https://github.com/prisma/prisma-next/pull/652))
- `emptyContract({ target })` lets contract-space extensions that contribute only migration invariants (e.g. installing a Postgres extension) omit a contract source instead of hand-authoring an empty one. ([#651](https://github.com/prisma/prisma-next/pull/651))

### Fixes

- Mongo: optional fields that are `undefined` are omitted when deserializing `createIndex`, instead of being written out. ([#580](https://github.com/prisma/prisma-next/pull/580))
- Foreign-key referential actions (`onDelete` / `onUpdate`) are now preserved in the schema IR. ([#608](https://github.com/prisma/prisma-next/pull/608))
- Mongo `db update`: adding an optional field to an existing model now applies cleanly — the validator-widening op is classified and applied correctly instead of being gated or dropped. ([#624](https://github.com/prisma/prisma-next/pull/624))
- The dev→ship transition is fixed: the first `migration plan` after `db update` now succeeds via ref-paired snapshots and an auto-baseline on an empty graph. ([#582](https://github.com/prisma/prisma-next/pull/582))
- `prisma-next init` scaffolds into the canonical `src/prisma/` layout, matching the rest of the framework, so fresh projects start in the expected shape. ([#581](https://github.com/prisma/prisma-next/pull/581))
- In-process contracts built with `defineContract` and passed to `createExecutionContext` now carry the same adapter + driver capability matrix as CLI-emitted contracts. ([#602](https://github.com/prisma/prisma-next/pull/602))

### New contributors

- [@xxiaoxiong](https://github.com/xxiaoxiong) made their first contribution in [#580](https://github.com/prisma/prisma-next/pull/580)
- [@medz](https://github.com/medz) made their first contribution in [#608](https://github.com/prisma/prisma-next/pull/608)
