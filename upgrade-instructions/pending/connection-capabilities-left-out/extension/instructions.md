---
changes:
  - id: mysql-config-components-driver-list
    summary: |
      `MysqlConfigComponents`, which `createMysqlDefineConfig` from `@prisma/orm-mysql/config` takes, has a new required member `driverCapabilityList`: the name the target's config and contract-builder modules export its driver's list under, such as `'mariadbDriver'`. Add it beside `requiredCapabilityLists`, and supply a mixin of that name in `capabilityMixins`; `createMysqlDefineConfig` refuses components that name a list they supply no mixin for.
    detection:
      glob: "**/*.{ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bcreateMysqlDefineConfig\s*\('
---

# A target built on MySQL names its driver's list

The commands that load a contract source now warn when the contract requires no connection capability, and say which list to add. A target whose `defineConfig` comes from `createMysqlDefineConfig` gives the name of that list as `driverCapabilityList`:

```ts
export const defineConfig = createMysqlDefineConfig({
  // ...
  requiredCapabilityLists: ['mariadb10_11', 'mariadbDriver'],
  driverCapabilityList: 'mariadbDriver',
  capabilityMixins,
});
```
