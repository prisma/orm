---
changes:
  - id: built-source-lists-capabilities
    summary: |
      A contract source built with `prismaContract(path, options)` from `@prisma/orm-family-sql/contract-psl/provider`, as the config of an extension's contract space builds it, is now refused with `CONTRACT.ARGUMENT_INVALID` when its schema has no `capabilities` block and its options have no `requiredCapabilities`. Before, it emitted a contract that requires no capabilities, or, given to the `defineConfig` of `@prisma/orm-postgres/config`, the PostgreSQL default list. List the capabilities the contract uses, or pass `requiredCapabilities: []` when it uses none.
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

## `built-source-lists-capabilities`

`detection` finds each file that calls `prismaContract` and names no `requiredCapabilities`: the config of the extension's contract space, and the configs and tests of its example projects. If the schema the call names has a top-level `capabilities` block, leave it as it is, but if the block includes a list by name, such as `+postgres18`, make sure the options have `capabilityMixins` from that database's `/config`. Otherwise:

- **A contract space the extension ships** lists only what its own tables use, so that it does not require more of an application's database than it needs. Pass those keys in the options, such as `requiredCapabilities: ['db.scalarList']` for a schema with a scalar list. If its tables use none, pass `requiredCapabilities: []`. Under the core `defineConfig` the emitted contract is then the one it emitted before. Under the PostgreSQL `defineConfig` it got the default list before, so its profile hash changes: sign the database again, as `capability-lists-gain-outer-joins` says in its steps 2 to 4.
- **A contract of an example project or a test** lists what an application would: `requiredCapabilities: [...postgres18, ...postgresDriver]`, imported from `@prisma/orm-postgres/config`, or the lists of the database it uses, from that database's `/config`. A `capabilities` block that includes the lists by name works too, when the options also have `capabilityMixins` from the same `/config`.

Then run `prisma contract emit`, and commit what it writes.

A target package that gives `prismaContract` its own refusal, in `missingRequiredCapabilities`, changes nothing: its message is still the one shown.

## `built-prisma7-source-lists-capabilities`

Add `requiredCapabilities: [...postgres18, ...postgresDriver]` to the options of each `prisma7Contract` call, with both lists imported from `@prisma/orm-postgres/config`. A file with several calls can still have one without it; type-check the extension, which reports each one.
