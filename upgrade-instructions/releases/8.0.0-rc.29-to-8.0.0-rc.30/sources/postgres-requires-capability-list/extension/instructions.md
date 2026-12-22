---
changes:
  - id: postgres-define-contract-lists-capabilities
    summary: |
      The PostgreSQL `defineContract` now requires `requiredCapabilities`: leaving it out is a type error, and is refused when the contract is built with `CONTRACT.ARGUMENT_INVALID`. Before, such a contract got the newest PostgreSQL version's list and the driver's. Add `requiredCapabilities: [...postgres18, ...postgresDriver]`, and import both lists from `@prisma/orm-postgres/contract-builder`, or list exactly the capabilities the extension's contract uses.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-postgres/contract-builder[''"])(?=[\s\S]*(?<![\w$.])defineContract\s*\()(?![\s\S]*(?<![\w$])requiredCapabilities(?![\w$]))'
        - '(?<![\s\S])(?=[\s\S]*@prisma/orm-postgres/config[''"])[\s\S]*\bcontract\s*:\s*(?:[''"`][^''"`]*(?<!\.[mc]?ts)[''"`]\s*[,}\n]|\{\s*path\s*:\s*[''"`][^''"`]*(?<!\.[mc]?ts)[''"`]\s*,?\s*\})'
        - '(?<![\w$.])prisma7Schema\s*\('
  - id: missing-capability-list-default-removed
    summary: |
      `MissingRequiredCapabilities`, the `missingRequiredCapabilities` option of `prismaContract` from `@prisma/orm-family-sql/contract-psl/provider`, is now only a refusal, `{ message }`: the form `{ kind: 'default', requiredCapabilities, onDefaulted }` is removed, and the refusal `{ kind: 'refuse', message }` loses its `kind`. `rebuildOfSourceGivenNoCapabilities`, `SourceRebuild`, `RebuildWithRequiredCapabilities`, `RebuildWithTargetCapabilities` and `TargetCapabilityOptions` are removed from the same path, with no replacement. A target's config refuses a Prisma schema that lists no capabilities, with the block to add, and passes its `capabilityMixins` to `prismaContract` itself.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\w$])(?:rebuildOfSourceGivenNoCapabilities|SourceRebuild|RebuildWithRequiredCapabilities|RebuildWithTargetCapabilities|TargetCapabilityOptions)(?![\w$])'
        - '(?<![\w$])kind\s*:\s*[''"]default[''"]\s*,\s*requiredCapabilities(?![\w$])'
        - '(?<![\w$])missingRequiredCapabilities\s*:\s*\{\s*kind\s*:'
  - id: create-execution-context-takes-no-driver
    summary: |
      `createExecutionContext` from `@prisma/orm-family-sql/runtime` no longer takes the `driver` option, which it ignored. Remove it from the call.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\w$.])createExecutionContext\s*\(\s*\{(?:[^{}]|\{[^{}]*\})*?(?<![\w$.])driver(?![\w$])'
  - id: postgres-adapter-capabilities-removed
    summary: |
      `postgresAdapterCapabilities` is no longer exported from `@prisma/orm-target-postgres/adapter/adapter`. It was an empty list, since the PostgreSQL adapter declares no capabilities. Delete the import and every use. The capabilities of each PostgreSQL version are in `postgresCapabilitiesByVersion` from `@prisma/orm-target-postgres/target/server-version`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\w$])postgresAdapterCapabilities(?![\w$])'
---

# PostgreSQL requires the list of capabilities a contract requires

## `postgres-define-contract-lists-capabilities`

In each `defineContract` call from `@prisma/orm-postgres/contract-builder` that has no `requiredCapabilities`, add the list to its first argument, as an application does:

```ts
import { defineContract, postgres18, postgresDriver } from '@prisma/orm-postgres/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver], extensions: { pgvector } },
  ({ field, model }) => ({
    // ...
  }),
);
```

`[...postgres18, ...postgresDriver]` is the list the contract required before by default. Writing the list does not change what the contract requires. This release does add keys to the PostgreSQL lists, though, so the contract's profile hash changes once, and each database is signed again, as `capability-lists-gain-outer-joins` and `postgres-lists-gain-index-nulls-order` say. A contract space the extension ships may list less, only the capabilities its own tables use. `detection` finds a file only when no call in it has the list; type-check the extension, which reports each call without it.

The PostgreSQL configs of the extension's example and test projects need the list too. `detection` finds a config whose contract entry is a schema path, and every file that calls `prisma7Schema`; a source the config builds itself is found by `built-source-lists-capabilities`:

- **A Prisma schema given by path,** such as `contract: './prisma/contract.prisma'`: if neither the schema nor the config entry lists capabilities, add a top-level block to the schema, one member per line: `capabilities {`, `+postgres18`, `+postgresDriver`, `}`. Without it, `prisma contract emit` fails and shows the block.
- **`prisma7Schema(path)`:** pass `{ requiredCapabilities: [...postgres18, ...postgresDriver] }` as its second argument, with both lists from `@prisma/orm-postgres/config`. Without it, the call is a type error and is refused.
- **A source the config builds itself** with `prismaContract(path, { ... })` or `prisma7Contract(path, { ... })`: add `requiredCapabilities: [...postgres18, ...postgresDriver]` to its options, unless the schema has a `capabilities` block. A schema whose block includes `+postgres18` needs `capabilityMixins` from `@prisma/orm-postgres/config` in the options of `prismaContract` instead. Without either, it is refused with `CONTRACT.ARGUMENT_INVALID`.

## `missing-capability-list-default-removed`

A target's config that passed `missingRequiredCapabilities: { kind: 'default', requiredCapabilities, onDefaulted }` to `prismaContract` passes a refusal instead, with the block the author adds, as the MySQL, MariaDB, SQLite and PostgreSQL configs do. A config that passed `{ kind: 'refuse', message }` deletes `kind`:

```ts
import { capabilitiesBlockMissing } from '@prisma/orm-family-sql/contract/required-capabilities';

prismaContract(path, {
  // ...
  capabilityMixins,
  missingRequiredCapabilities: {
    message: capabilitiesBlockMissing(['postgres18', 'postgresDriver']),
  },
});
```

Delete code that called `rebuildOfSourceGivenNoCapabilities` to build a ready source again, and the types it used. A config that receives a ready `ContractConfig` uses it as it is; the author who built it passes `requiredCapabilities` or `capabilityMixins` to it.

## `create-execution-context-takes-no-driver`

Delete the `driver` option from each `createExecutionContext({ contract, stack, driver })` call. Nothing read it.

## `postgres-adapter-capabilities-removed`

Delete each import of `postgresAdapterCapabilities` and each use of it. It was always empty, so code that spread it or checked it for a key keeps its behavior without it.
