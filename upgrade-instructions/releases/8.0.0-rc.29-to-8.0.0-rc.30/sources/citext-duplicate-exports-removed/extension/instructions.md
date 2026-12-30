---
changes:
  - id: citext-column-removed
    summary: |
      `citextColumn` is no longer exported from `@prisma/orm-postgres-contrib/citext/column-types`. Use `citext`, from the same entrypoint: `citextColumn()` becomes `citext()`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\{[^{}]*(?<![\w$])citextColumn(?![\w$])[^{}]*\}\s*from\s*[''"]@prisma/orm-postgres-contrib/citext/column-types[''"]'
        - '\.\s*citextColumn(?![\w$])'
  - id: citext-extension-descriptor-removed
    summary: |
      `citextExtensionDescriptor` is no longer exported by name from `@prisma/orm-postgres-contrib/citext/control`. The default export is the same descriptor.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\{[^{}]*(?<![\w$])citextExtensionDescriptor(?![\w$])[^{}]*\}\s*from\s*[''"]@prisma/orm-postgres-contrib/citext/control[''"]'
        - '\.\s*citextExtensionDescriptor(?![\w$])'
---

# Two duplicate citext exports are removed

Each was a second name for something the same entrypoint already exports, and the replacement gives the same contract.

## `citext-column-removed`

```typescript
// before
import { citextColumn } from '@prisma/orm-postgres-contrib/citext/column-types';
email: field.column(citextColumn()),

// after
import { citext } from '@prisma/orm-postgres-contrib/citext/column-types';
email: field.column(citext()),
```

If the file already uses the name `citext`, for example for the pack, rename one of the two imports, such as `import citextPack from '@prisma/orm-postgres-contrib/citext/pack'`.

## `citext-extension-descriptor-removed`

```typescript
// before
import { citextExtensionDescriptor } from '@prisma/orm-postgres-contrib/citext/control';

// after
import citext from '@prisma/orm-postgres-contrib/citext/control';
```

Rename the uses in the file to the name you import it under. An import through a namespace (`import * as control`) reads `control.default`.
