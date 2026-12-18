---
changes:
  - id: mysql-config-components-capability-lists
    summary: |
      `MysqlConfigComponents`, which `createMysqlDefineConfig` from `@prisma/orm-mysql/config` takes, names its lists by their role. `requiredCapabilityLists: ['mariadb10_11', 'mariadbDriver']` becomes `capabilityLists: { newestVersion: 'mariadb10_11', driver: 'mariadbDriver' }`, typed `CapabilityListNames`. `capabilityMixins` must supply a mixin for each of the two names; `createMysqlDefineConfig` refuses components that name a list they supply no mixin for.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\brequiredCapabilityLists\s*:'
  - id: required-capabilities-beside-schema-takes-the-path
    summary: |
      `requiredCapabilitiesBesideSchemaFor` from `@prisma/orm-family-sql/contract` takes the schema's contract path as its second argument, not the phrase naming where the list is: replace `` `beside the contract path '${path}' in the config` `` with `path`. `besideTheContractPath(path)` renders that phrase.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\brequiredCapabilitiesBesideSchemaFor\s*\('
---

# A target built on MySQL names its lists by their role

The commands that load a contract source now warn when the contract requires no connection capability, and say to include the driver's list. A target whose `defineConfig` comes from `createMysqlDefineConfig` says which of its lists is the driver's:

```ts
export const defineConfig = createMysqlDefineConfig({
  // ...
  capabilityLists: { newestVersion: 'mariadb10_11', driver: 'mariadbDriver' },
  capabilityMixins,
});
```
