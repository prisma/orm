---
changes:
  - id: extension-unbound-namespace-id
    summary: |
      The late-binding namespace, whose database or schema comes from the connection, has the id `unbound` in every file Prisma writes; until now `contract.json`, `contract.d.ts` and a migration's operations called it `__unbound__`. If your extension's contract has the namespace, for example because it declares a PostgreSQL database extension that the connection's search path finds, its storage hash changes, and so do its snapshots, its migrations and its head ref. Upgrade the extension's Prisma dependencies, run the colocated script on the extension's package, rename `__unbound__` in its code and PSL, emit its contract again, and publish a new version for this Prisma release.
    detection:
      glob: "**/*.{json,ts,mts,cts,tsx,js,mjs,cjs,prisma}"
      matches:
        - '__unbound__'
    script: ./scripts/unbound-namespace-id.ts
  - id: unbound-namespace-id-constant
    summary: |
      One constant, `UNBOUND_NAMESPACE_ID`, holds the late-binding namespace's id on both the storage and the domain plane, and it moved to `@prisma/orm-framework/contract`. `UNBOUND_DOMAIN_NAMESPACE_ID`, which held the same id for the domain plane, is removed, and `@prisma/orm-framework/components/ir` and `@prisma/orm-framework/components` no longer export `UNBOUND_NAMESPACE_ID`. Import `UNBOUND_NAMESPACE_ID` from `@prisma/orm-framework/contract` instead of from either of those entry points, and use it in place of `UNBOUND_DOMAIN_NAMESPACE_ID`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bUNBOUND_DOMAIN_NAMESPACE_ID\b'
        - "(?:import|export)\\s*(type\\s*)?\\{[^}]*\\bUNBOUND_NAMESPACE_ID\\b[^}]*\\}\\s*from\\s*['\"]@prisma/orm-framework/components(/ir)?['\"]"
  - id: unbound-psl-namespace-name-removed
    summary: |
      `UNBOUND_PSL_NAMESPACE_NAME` is removed from `@prisma/orm-framework/components/psl-ast` and `@prisma/orm-framework/components`. PSL writes the late-binding namespace under its id, so use `UNBOUND_NAMESPACE_ID` from `@prisma/orm-framework/contract`, whose value is `'unbound'`, and drop any mapping between the two names.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bUNBOUND_PSL_NAMESPACE_NAME\b'
---

# The late-binding namespace is `unbound` everywhere

## `extension-unbound-namespace-id`

Some declarations name no database schema. They are in the late-binding namespace, whose database or schema comes from the connection. PSL writes it as `namespace unbound { … }`, but every file Prisma writes called it `__unbound__`. Now every file calls it `unbound`, and the constant that holds the id, `UNBOUND_NAMESPACE_ID` from `@prisma/orm-framework/contract`, is `'unbound'` where it was `'__unbound__'` (see [`unbound-namespace-id-constant`](#unbound-namespace-id-constant)).

An extension's contract has the namespace when the extension declares something in it. pgvector, PostGIS and citext do: each declares the PostgreSQL extension it installs there, so that the connection's search path finds it:

```diff
 "storage": {
   "namespaces": {
-    "__unbound__": {
-      "id": "__unbound__",
+    "unbound": {
+      "id": "unbound",
       "kind": "postgres-unbound-schema",
```

The storage hash covers the namespace id, so such an extension's contract gets a new storage hash. The snapshot named by the old hash, the `from`, `to` and `migrationHash` of the migrations that lead to it, and the head ref, `migrations/refs/head.json`, all change with it. An application that uses the extension keeps a copy of its migrations under `migrations/<extension>/`. The application's upgrade script rewrites that copy the same way, so it holds what your new version ships, with the same hashes.

If your extension's contract has no `__unbound__`, the script changes nothing in it, and you release the extension for this Prisma release as you would for any other.

### Steps

1. Commit your work, so the script's changes can be reviewed and undone with git.
2. Upgrade the `@prisma/orm-*` packages the extension depends on to this release.
3. From the extension's package root, run the script; `<path-to-this-guide>` is the folder this file is in:

   ```sh
   node <path-to-this-guide>/scripts/unbound-namespace-id.ts
   ```

   It renames the id and rewrites every hash in the package's contract, `contract.d.ts`, snapshots, migrations, `migration.ts` files and refs, keeping every other byte. A second run changes nothing. It exits 1 in two cases:

   - **A check failed.** Before it changes anything, it checks each file's hashes against its content and that `__unbound__` appears only as a namespace id. If a check fails, it changes no file and prints each problem, usually with what to do.
   - **It could not rewrite some files.** It upgrades everything else and lists the files it left unchanged with the reason, such as a migration that names a contract no snapshot in the package has. Restore the missing snapshot from git and run it again.
4. Rename `__unbound__` where the extension's code, tests or PSL name it. In code, use the constant or the string `'unbound'`:

   ```diff
   -const namespace = contract.storage.namespaces['__unbound__'];
   +const namespace = contract.storage.namespaces[UNBOUND_NAMESPACE_ID];
   ```

   with `import { UNBOUND_NAMESPACE_ID } from '@prisma/orm-framework/contract';`. In PSL, write `namespace unbound { … }` where it says `namespace __unbound__ { … }`, and `unbound.Name` where a type is written `__unbound__.Name`: PSL now reads `__unbound__` as an ordinary namespace of that name. Do this before step 5 emits the contract.
5. Emit the extension's contract again with `prisma contract emit`, run its tests, and publish a new version for this Prisma release. Put no other change to its contract or migrations in that version: an application's upgrade script rewrites its copy of your migrations by the same rule, and the copy matches what you publish only if this rename is all that changed. If the next version also needs another contract or migration change, publish the rename on its own first, then the other change in a later version.

The rewritten migrations change no operation except the name of the namespace, so a database that already applied them needs no new migration. Each application signs its databases again when it upgrades.

## `unbound-namespace-id-constant`

The late-binding namespace had two constants with the same value: `UNBOUND_NAMESPACE_ID` for the storage plane, exported from `@prisma/orm-framework/components/ir` and `@prisma/orm-framework/components`, and `UNBOUND_DOMAIN_NAMESPACE_ID` for the domain plane, exported from `@prisma/orm-framework/contract` and `@prisma/orm-family-sql/family/runtime`. Now one constant, `UNBOUND_NAMESPACE_ID`, is exported from `@prisma/orm-framework/contract` and serves both planes; `@prisma/orm-family-sql/family/runtime` exports it in place of `UNBOUND_DOMAIN_NAMESPACE_ID`. Change the import, and rename `UNBOUND_DOMAIN_NAMESPACE_ID` where the code uses it:

```diff
-import { UNBOUND_NAMESPACE_ID } from '@prisma/orm-framework/components/ir';
-import { UNBOUND_DOMAIN_NAMESPACE_ID } from '@prisma/orm-framework/contract';
+import { UNBOUND_NAMESPACE_ID } from '@prisma/orm-framework/contract';

-const domain = contract.domain.namespaces[UNBOUND_DOMAIN_NAMESPACE_ID];
+const domain = contract.domain.namespaces[UNBOUND_NAMESPACE_ID];
```

## `unbound-psl-namespace-name-removed`

`UNBOUND_PSL_NAMESPACE_NAME`, the name PSL wrote the late-binding namespace under, was `'unbound'` while the namespace's id was `'__unbound__'`, and code that read or wrote PSL mapped one to the other. The two are now the same, so the constant is removed. Use `UNBOUND_NAMESPACE_ID`, and drop the mapping:

```diff
-import { UNBOUND_PSL_NAMESPACE_NAME } from '@prisma/orm-framework/components/psl-ast';
-import { UNBOUND_NAMESPACE_ID } from '@prisma/orm-framework/components/ir';
-
-const pslName = (id: string) => (id === UNBOUND_NAMESPACE_ID ? UNBOUND_PSL_NAMESPACE_NAME : id);
-const message = `declared in namespace "${pslName(namespaceId)}"`;
+const message = `declared in namespace "${namespaceId}"`;
```
