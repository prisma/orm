---
changes:
  - id: extension-create-binder-capability-mixins
    summary: |
      `createBinder` from `@prisma/orm-framework/psl-parser` requires `capabilityMixins`: the capability mixins of the contract source whose files it binds, which a Prisma schema's `capabilities` block includes as `+postgres17`. A binder built without them reports each such inclusion as a mixin it cannot find, and an SQL source's `interpret` refuses a binder built without its own source's mixins.

      What to do: check each call of `createBinder` in the file, under whatever name the file imports it, and add `capabilityMixins` to each one that lacks it: the source's mixins where you have its source, or an empty list where it supplies none. After the change, fix every type error the compiler reports that names `capabilityMixins`, including in files that reach `createBinder` through the project's own re-exports.

      ```ts
      const { binder } = createBinder({
        sources,
        symbolTable,
        context,
        capabilityMixins: source.capabilityMixins ?? [],
      });
      ```
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bcreateBinder\b[^;]*(?:from\s*|require\(\s*|import\(\s*)[''"`](?:@prisma/orm-framework|@internal)/psl-parser[''"`]|(?:from\s*|require\(\s*|import\(\s*)[''"`](?:@prisma/orm-framework|@internal)/psl-parser[''"`][\s\S]*\bcreateBinder\b'
  - id: extension-binder-capability-members
    summary: |
      `Binder` from `@prisma/orm-framework/psl-parser` requires two members: `capabilityMixins`, the capability mixins it was built with, and `suppliedMixinOf(node)`, the supplied mixin an inclusion's name resolves to, or `undefined`. A binder from `createBinder` has both. Code that implements `Binder` itself, such as a test double, adds them: `capabilityMixins: []` and `suppliedMixinOf: () => undefined` for one that binds no `capabilities` block. Check each object in the file that is typed, declared or checked as a `Binder` (`implements Binder`, `: Binder =`, `satisfies Binder`, or under a renamed import); one that already has both, or a file that only reads a `Binder`, needs no change. After the change, fix every type error the compiler reports that names `capabilityMixins` or `suppliedMixinOf`, including in files that reach `Binder` through the project's own re-exports.
    detection:
      glob: "**/*.{ts,mts,cts,tsx}"
      matches:
        - '\bBinder\b[^;]*(?:from\s*|require\(\s*|import\(\s*)[''"`](?:@prisma/orm-framework|@internal)/psl-parser[''"`]|(?:from\s*|require\(\s*|import\(\s*)[''"`](?:@prisma/orm-framework|@internal)/psl-parser[''"`][\s\S]*\bBinder\b'
  - id: extension-mysql-components-capability-mixins
    summary: |
      `createMysqlDefineConfig` from `@prisma/orm-mysql/config` requires `capabilityMixins` in its components: the lists your target exports, each as a `CapabilityMixin` (`{ name, keys, description }`, from `@prisma/orm-framework/config`), under the names it exports them. A Prisma schema includes them in its `capabilities` block, as `+acme2_0`. Every name in `requiredCapabilityLists` must be one of them, since the refusal of a schema that lists no capabilities tells the author to include those names; `createMysqlDefineConfig` throws when one is missing.

      What to do: check each call of `createMysqlDefineConfig` in the file, under whatever name the file imports it. Where its components lack `capabilityMixins`, build the mixins from the same constants your `/config` entry exports, export them as `capabilityMixins` from it, and pass them in the components. After the change, fix every type error the compiler reports that names `capabilityMixins`, including in files that reach `createMysqlDefineConfig` through the project's own re-exports.

      ```ts
      import type { CapabilityMixin } from '@prisma/orm-framework/config';

      export const capabilityMixins: readonly CapabilityMixin[] = [
        { name: 'acme2_0', keys: acme2_0, description: 'The capabilities Acme DB 2.0 provides' },
        { name: 'acmeDriver', keys: acmeDriver, description: 'The capabilities the connection of the Acme DB driver provides' },
      ];

      export const defineConfig = createMysqlDefineConfig({ ...components, capabilityMixins });
      ```
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bcreateMysqlDefineConfig\b[^;]*(?:from\s*|require\(\s*|import\(\s*)[''"`](?:@prisma/orm-mysql|@internal/mysql)/config[''"`]|(?:from\s*|require\(\s*|import\(\s*)[''"`](?:@prisma/orm-mysql|@internal/mysql)/config[''"`][\s\S]*\bcreateMysqlDefineConfig\b'
---
