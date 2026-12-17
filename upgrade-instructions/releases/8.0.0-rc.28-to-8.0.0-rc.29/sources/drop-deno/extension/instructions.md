---
changes:
  - id: drop-deno-shebang
    summary: |
      Prisma 8 no longer supports Deno. `shebangLineFor` from `@prisma/orm-toolchain/migration-tools` now throws `MIGRATION.SCAFFOLD_RUNTIME_UNKNOWN` for `'deno'`, and `detectScaffoldRuntime()` returns `'node'` under Deno. Pass `'node'` or `'bun'`, or the value `detectScaffoldRuntime()` returns.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs}"
      matches:
        - 'shebangLineFor\(\s*[''"`]deno[''"`]'
---

# Prisma 8 no longer supports Deno

## `drop-deno-shebang`

`ScaffoldRuntime`, from `@prisma/orm-toolchain/migration-tools`, is the type of the runtime a new migration file's shebang line names; it now lists `'node'` and `'bun'`. `shebangLineFor` writes a shebang for those two only, and a call with `'deno'` now throws `MIGRATION.SCAFFOLD_RUNTIME_UNKNOWN`.

```ts
// Before
shebangLineFor('deno');

// After
shebangLineFor(detectScaffoldRuntime());
```
