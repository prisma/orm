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

`shebangLineFor` writes a shebang for `'node'` and `'bun'` only. A call with `'deno'` now throws `MIGRATION.SCAFFOLD_RUNTIME_UNKNOWN`. `ScaffoldRuntime` no longer lists `'deno'`.

```ts
// Before
shebangLineFor('deno');

// After
shebangLineFor(detectScaffoldRuntime());
```
