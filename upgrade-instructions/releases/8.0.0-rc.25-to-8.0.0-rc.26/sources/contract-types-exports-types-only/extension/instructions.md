---
changes:
  - id: contract-types-exports-types-only
    summary: |
      The `contract-types` entry of `@prisma/orm-postgres`, `@prisma/orm-sqlite`, `@prisma/orm-mysql`, `@prisma/orm-mariadb` and `@prisma/orm-mongo` now declares types only, as it always exported at run time. Its declarations used to list runtime values, such as `coreHash`, that it never exported, so importing one compiled and then failed when the module loaded. Such an import now fails to compile with TS1362 or TS1361. Import the type with `import type`, or import the value from the path of the same package that exports it: `contract/types` or `family-contract/types` (`family-contract` on MongoDB). Imports of types do not change, and neither do generated `contract.d.ts` files.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '@prisma/orm-(?:postgres|sqlite|mysql|mariadb|mongo)/contract-types[''"]'
---

# `contract-types` exports types only

## `contract-types-exports-types-only`

`contract-types` is the entry a generated `contract.d.ts` imports its types from. At run time it exports nothing. Its type declarations used to say it also exported runtime values, such as `coreHash` or `CODEC_INSTANCE_KIND`, so this compiled and then failed when the module loaded, with `SyntaxError: The requested module '@prisma/orm-postgres/contract-types' does not provide an export named 'coreHash'`:

```ts
import { coreHash } from '@prisma/orm-postgres/contract-types';
```

It now fails to compile: `error TS1362: 'coreHash' cannot be used as a value because it was exported using 'export type'`. Code that worked before still compiles: importing a type, and `typeof coreHash`, are unchanged.

In each file the detection matches, look at each import from `contract-types`:

- If it imports only types, nothing changes. You may write it as `import type`.
- If the compiler reports a name in it as a value, import that name from the path of the same database package that exports it. Look for the name in `contract/types`, then in `family-contract/types` (on MongoDB, `family-contract`). No value comes from the codec types entry. Keep the type names in the `contract-types` import.

```ts
// before
import { coreHash, type Contract } from '@prisma/orm-postgres/contract-types';
// after
import type { Contract } from '@prisma/orm-postgres/contract-types';
import { coreHash } from '@prisma/orm-postgres/contract/types';
```

An extension that builds on the platform packages can import the same value from the platform package instead, as the `facade-paths-an-application-uses` script does for the other paths. Run the type checker after that script.
