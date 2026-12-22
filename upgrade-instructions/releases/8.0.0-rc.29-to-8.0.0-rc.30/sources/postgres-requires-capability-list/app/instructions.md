---
changes:
  - id: postgres-schema-lists-capabilities
    summary: |
      On PostgreSQL, a Prisma schema that lists its required capabilities neither in a `capabilities` block nor in the config's contract entry is now refused when its contract is loaded, as on MySQL, MariaDB and SQLite. Before, it got the newest PostgreSQL version's list and the driver's, and `prisma contract emit` warned with `CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED`. Add the block the warning showed, `capabilities { +postgres18 +postgresDriver }`, one member per line, to the schema.
    detection:
      glob: "**/prisma.config.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-postgres/config[''"])[\s\S]*\bcontract\s*:\s*(?:[''"`][^''"`]*(?<!\.[mc]?ts)[''"`]\s*[,}\n]|\{\s*path\s*:\s*[''"`][^''"`]*(?<!\.[mc]?ts)[''"`]\s*,?\s*\})'
  - id: postgres-define-contract-lists-capabilities
    summary: |
      The PostgreSQL `defineContract` now requires `requiredCapabilities`: leaving it out is a type error, and is refused when the contract is built with `CONTRACT.ARGUMENT_INVALID`. Before, such a contract got the newest PostgreSQL version's list and the driver's, with the warning `CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED`. Add `requiredCapabilities: [...postgres18, ...postgresDriver]`, and import both lists from `@prisma/orm-postgres/contract-builder`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-postgres/contract-builder[''"])(?=[\s\S]*(?<![\w$.])defineContract\s*\()(?![\s\S]*(?<![\w$])requiredCapabilities(?![\w$]))'
  - id: prisma7-schema-lists-capabilities
    summary: |
      `prisma7Schema` now requires its options and their `requiredCapabilities`, since a Prisma 7 schema has no `capabilities` block: a call without them is a type error, and is refused with `CONTRACT.ARGUMENT_INVALID`. Before, it got the newest PostgreSQL version's list and the driver's, with the warning `CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED`. Write `prisma7Schema(path, { requiredCapabilities: [...postgres18, ...postgresDriver] })`, and import both lists from `@prisma/orm-postgres/config`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '(?<![\w$.])prisma7Schema\s*\('
  - id: postgres-built-source-lists-capabilities
    summary: |
      A contract source a config builds itself and passes to the PostgreSQL `defineConfig`, `prismaContract(path, { ... })` or `prisma7Contract(path, { ... })`, without `requiredCapabilities`, no longer gets PostgreSQL's mixins or the default list. A schema whose `capabilities` block includes `+postgres18` now needs `capabilityMixins` from `@prisma/orm-postgres/config` in the options of `prismaContract`, or the inclusion is a mixin that cannot be found. A source with neither a block nor a list is refused with `CONTRACT.ARGUMENT_INVALID`. Pass `capabilityMixins`, and list the capabilities in the schema's block or in `requiredCapabilities`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-postgres/config[''"])(?=[\s\S]*(?<![\w$.])prisma7?Contract\s*\()'
  - id: postgres-adapter-capabilities-removed
    summary: |
      `postgresAdapterCapabilities` is no longer exported from `@prisma/orm-target-postgres/adapter/adapter`. It was an empty list, since the PostgreSQL adapter declares no capabilities. Delete the import and every use. The capabilities of each PostgreSQL version are in `postgresCapabilitiesByVersion` from `@prisma/orm-target-postgres/target/server-version`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\w$])postgresAdapterCapabilities(?![\w$])'
---

# PostgreSQL requires the list of capabilities a contract requires

These changes apply to a project on `@prisma/orm-postgres`. Each change that adds a list adds the one the warning `CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED` showed. That list is the one the project's contract already required by default. Writing the list does not change what the contract requires. This release does add keys to the PostgreSQL lists, though, so the contract's profile hash changes once, and each database is signed again, as `capability-lists-gain-outer-joins` and `postgres-lists-gain-index-nulls-order` say.

## `postgres-schema-lists-capabilities`

`detection` finds each PostgreSQL config whose contract entry is a Prisma schema with no list beside it: `contract: './prisma/contract.prisma'`, or `contract: { path: './prisma/contract.prisma' }`. It does not find a contract path the config computes, such as one held in a variable or chosen by a condition; for such a config, open each schema it can name. `prisma contract emit` also refuses a schema that needs the block, and shows the block to add. Open the schema it names. When the path is a glob, open every `.prisma` file it matches. A path that names a folder is refused: change it to a glob such as `./prisma/*.prisma` first. If one of the files has a top-level `capabilities` block, leave the project as it is. Otherwise add this block to one file, after its `// use prisma-8` line:

```prisma
capabilities {
  +postgres18
  +postgresDriver
}
```

Then run `prisma contract emit`. Without the block, emit now fails with `CONTRACT.SOURCE_LOAD_FAILED` and this finding, at the start of the first schema file:

```text
State the capabilities your contract requires in a capabilities block in your schema. The schema has none, and the config lists none. Add this to your schema:

capabilities {
  +postgres18
  +postgresDriver
}
```

## `postgres-define-contract-lists-capabilities`

In each `defineContract` call from `@prisma/orm-postgres/contract-builder` that has no `requiredCapabilities`, add the list to its first argument. Before:

```ts
import { defineContract } from '@prisma/orm-postgres/contract-builder';

export const contract = defineContract({ extensions: { pgvector } }, ({ field, model }) => ({
  // ...
}));
```

After:

```ts
import { defineContract, postgres18, postgresDriver } from '@prisma/orm-postgres/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver], extensions: { pgvector } },
  ({ field, model }) => ({
    // ...
  }),
);
```

`detection` finds a file only when no call in it has the list. A file with several calls can still have one without it; type-check the project, which reports each one. At run time, a call without the list throws `CONTRACT.ARGUMENT_INVALID`:

```text
State the capabilities your contract requires in requiredCapabilities in defineContract. The list is missing. Write this in defineContract, with its import:

requiredCapabilities: [...postgres18, ...postgresDriver]

import { postgres18, postgresDriver } from '@prisma/orm-postgres/contract-builder';
```

Then run `prisma contract emit`.

## `prisma7-schema-lists-capabilities`

Give each `prisma7Schema` call the list as its second argument, and import the lists beside `prisma7Schema`. Before:

```ts
import { defineConfig as ormConfig, prisma7Schema } from '@prisma/orm-postgres/config';
import { definePrismaConfig } from 'prisma/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: prisma7Schema('prisma/schema.prisma'),
  }),
});
```

After:

```ts
import {
  defineConfig as ormConfig,
  postgres18,
  postgresDriver,
  prisma7Schema,
} from '@prisma/orm-postgres/config';
import { definePrismaConfig } from 'prisma/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: prisma7Schema('prisma/schema.prisma', {
      requiredCapabilities: [...postgres18, ...postgresDriver],
    }),
  }),
});
```

`detection` finds every file that calls `prisma7Schema`, including a call that already has the list: check each one. A call with an empty second argument, `prisma7Schema(path, {})`, or whose path is itself a call, such as `prisma7Schema(join(root, 'schema.prisma'))`, needs the same list. Type-check the project, which reports each call without the list. Then run `prisma contract emit`.

## `postgres-built-source-lists-capabilities`

`detection` finds every such config, including one that already passes `requiredCapabilities` or `capabilityMixins`: read each call's options, and its schema, to see whether it already lists its capabilities. This applies only to a config that builds its contract source itself with `prismaContract` from `@prisma/orm-family-sql/contract-psl/provider`, or `prisma7Contract` from `@prisma/orm-family-sql/contract-prisma7/provider`, and passes it to the `defineConfig` of `@prisma/orm-postgres/config`.

- For `prismaContract`, add `capabilityMixins` to its options, imported from `@prisma/orm-postgres/config`, so the schema's `capabilities` block can include `+postgres18` and `+postgresDriver`. If the schema has no block, add the block from `postgres-schema-lists-capabilities` to it, or add `requiredCapabilities: [...postgres18, ...postgresDriver]` to the options instead, not both.
- For `prisma7Contract`, add `requiredCapabilities: [...postgres18, ...postgresDriver]` to its options, imported from `@prisma/orm-postgres/config`. Or replace the source with `prisma7Schema(path, { requiredCapabilities: [...postgres18, ...postgresDriver] })`.

Before:

```ts
import { prismaContract } from '@prisma/orm-family-sql/contract-psl/provider';
import { defineConfig as ormConfig } from '@prisma/orm-postgres/config';

    contract: prismaContract('./prisma/contract.prisma', {
      target: postgresPack,
      createNamespace: postgresCreateNamespace,
      defaultControlPolicy: 'external',
    }),
```

After:

```ts
import { prismaContract } from '@prisma/orm-family-sql/contract-psl/provider';
import { capabilityMixins, defineConfig as ormConfig } from '@prisma/orm-postgres/config';

    contract: prismaContract('./prisma/contract.prisma', {
      target: postgresPack,
      createNamespace: postgresCreateNamespace,
      capabilityMixins,
      defaultControlPolicy: 'external',
    }),
```

Then run `prisma contract emit`. A source left with neither a block nor a list is refused with `CONTRACT.ARGUMENT_INVALID`, which names both places to write the list; `built-source-lists-capabilities` covers the same refusal on MySQL, MariaDB and SQLite. Do not pass `requiredCapabilities: []` to get past it: the contract then requires nothing, so `transaction()` and the other features that need a capability are refused.

## `postgres-adapter-capabilities-removed`

Delete each import of `postgresAdapterCapabilities` and each use of it. It was always empty, so code that spread it or checked it for a key keeps its behavior without it.
