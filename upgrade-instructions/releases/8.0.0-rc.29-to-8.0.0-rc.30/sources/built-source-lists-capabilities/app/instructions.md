---
changes:
  - id: built-source-lists-capabilities
    summary: |
      A contract source a config builds itself with `prismaContract(path, options)` from `@prisma/orm-family-sql/contract-psl/provider` is now refused with `CONTRACT.ARGUMENT_INVALID`, on every SQL database, when its schema has no `capabilities` block and its options have no `requiredCapabilities`. Before, it emitted a contract that requires no capabilities, or, given to the `defineConfig` of `@prisma/orm-postgres/config`, the PostgreSQL default list. Add the block to the schema and pass `capabilityMixins`, or pass `requiredCapabilities`. The block and the lists' names are the database package's.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*(?<![\w$.])prismaContract\s*\()(?![\s\S]*(?<![\w$])requiredCapabilities(?![\w$]))'
  - id: built-prisma7-source-lists-capabilities
    summary: |
      `prisma7Contract(path, options)` from `@prisma/orm-family-sql/contract-prisma7/provider` now requires `requiredCapabilities` in its options: leaving it out is a type error, and is refused with `CONTRACT.ARGUMENT_INVALID` when the config loads. Before, it emitted a contract that requires no capabilities, or, given to the `defineConfig` of `@prisma/orm-postgres/config`, the PostgreSQL default list. Pass `requiredCapabilities: [...postgres18, ...postgresDriver]`, imported from `@prisma/orm-postgres/config`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*(?<![\w$.])prisma7Contract\s*\()(?![\s\S]*(?<![\w$])requiredCapabilities(?![\w$]))'
---

# A contract source the config builds itself lists its capabilities

These changes apply only to a config that calls `prismaContract` or `prisma7Contract` itself. On PostgreSQL, `postgres-built-source-lists-capabilities` covers the same case; do it once. A config that gives `defineConfig` a schema path is not affected.

## `built-source-lists-capabilities`

`detection` finds each file that calls `prismaContract` and names no `requiredCapabilities`. Open the schema the call names; when the path is a glob, open every file it matches. If one of them has a top-level `capabilities` block, leave it as it is, but if the block includes a list by name, such as `+postgres18`, make sure the options have `capabilityMixins` from the database package's `/config`. Otherwise do one of these, not both, with the lists of the project's database:

| Database | Import from | Lists |
| --- | --- | --- |
| PostgreSQL | `@prisma/orm-postgres/config` | `postgres18`, `postgresDriver` |
| MySQL | `@prisma/orm-mysql/config` | `mysql8_4`, `mysqlDriver` |
| MariaDB | `@prisma/orm-mariadb/config` | `mariadb10_11`, `mariadbDriver` |
| SQLite | `@prisma/orm-sqlite/config` | `sqlite3_39` (`sqlite3_38` for a SQLite library older than 3.39), `sqliteDriver` |

- **In the schema.** Add a `capabilities` block after the `// use prisma-8` line, and pass `capabilityMixins`, imported from the same `/config`, in the options of `prismaContract`:

  ```prisma
  capabilities {
    +mysql8_4
    +mysqlDriver
  }
  ```

- **In the config.** Pass the list in the options of `prismaContract`: `requiredCapabilities: [...mysql8_4, ...mysqlDriver]`.

The refusal names both places. To include the lists by name in the block, as `+mysql8_4`, the source also needs `capabilityMixins` from the same `/config`. Without it, the inclusion fails with `Cannot find mixin "mysql8_4"`, and the `PSL_CAPABILITIES_UNKNOWN` error beside it says to pass `capabilityMixins`.

Then run `prisma contract emit`. If the emitted `contract.json` listed no capabilities before, it now lists them and has a new profile hash, so commit it, deploy, and sign each database once, as `capability-lists-gain-outer-joins` says in its steps 2 to 4. Do not pass `requiredCapabilities: []` to get past the refusal: it is accepted, but the contract then requires nothing, and `transaction()` and the other features that need a capability are refused.

## `built-prisma7-source-lists-capabilities`

Add `requiredCapabilities: [...postgres18, ...postgresDriver]` to the options of each `prisma7Contract` call, with both lists imported from `@prisma/orm-postgres/config`. A file with several calls can still have one without it; type-check the project, which reports each one. Then run `prisma contract emit`, and sign each database again if the profile hash changed.
