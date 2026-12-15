---
changes:
  - id: extension-index-types-checked-for-prisma-schemas
    summary: |
      A Prisma schema read through `defineConfig` now receives each configured extension's index types, and checks them when it loads, as a TypeScript contract already did. An extension whose `indexTypes` registers a type another extension or the target also registers, or registers a type whose `accessMethod` differs from its literal, now makes every such schema fail to load with `CONTRACT.PACK_CONTRIBUTION_INVALID`, even a schema that does not use the type. Rename the conflicting type, or remove its `accessMethod`.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bdefineIndexTypes\s*\('
---
