---
changes:
  - id: read-model-storage-of-views
    summary: "A SQL contract can hold database views: code that walks a contract's models finds `storage.view` on a model read from a view, and no `storage.table`"
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\bSqlModelStorage\b'
        - '\bstorage(?:\.|\?\.)table\b'
  - id: entity-kind-view-taken
    summary: "The SQL family has a built-in entity kind `view`, so an extension can't use one with that name"
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - "\\b(?:kind|entityKind|discriminator): ['\"]view['\"]"
---

## `read-model-storage-of-views`

A model of a SQL contract is stored in a table or read from a database view. `SqlModelStorage` from `@prisma/orm-family-sql/contract/types` still describes a model stored in a table. A model read from a view has `SqlViewModelStorage`, with `view` where a table-backed model has `table`. `SqlTableOrViewModelStorage` is either.

Code that casts every model's storage to `SqlModelStorage` reads `undefined` as the table's name for a model read from a view. Check for `view` first, and skip the model or read its columns from `entries.view`:

```ts
import type { SqlTableOrViewModelStorage } from '@prisma/orm-family-sql/contract/types';

// Before
const columns = namespace.entries.table?.[storage.table]?.columns;

// After
function columnsOf(storage: SqlTableOrViewModelStorage) {
  return 'view' in storage
    ? namespace.entries.view?.[storage.view]?.columns
    : namespace.entries.table?.[storage.table]?.columns;
}
```

A view is never written: don't offer writes for such a model, and don't plan changes to the view.

If your extension contributes collection methods, `methodsFor(model)` is also called for a model read from a view. Its `model.table` then has the view's columns, and no primary key, index, unique constraint or foreign key. A method that names an index has none to offer there; one that reads a field works as on a table.

## `entity-kind-view-taken`

Prisma now reads what a contract has under `entries.view` as database views. If your extension contributes an entity kind named `view`, the TypeScript builder refuses to attach one with `CONTRACT.ENTITY_KIND_INVALID`, a contract serializer that you create with the kind refuses it with `CONTRACT.PACK_CONTRIBUTION_INVALID`, and a contract that already has such an entity fails validation when it is read.

Give the kind another name, with a prefix of your own, as in `acme-view`: a later release may use any name without one. The kind is part of a contract's storage hash. So emit the contracts that use it again, and sign the databases that were signed with them again. A contract saved with an earlier migration can't be emitted again: if your extension has published migrations with such a contract, or an application that uses the kind has migrations of its own, stay on the release you use and [open an issue](https://github.com/prisma/orm/issues/new/choose), because renaming the kind doesn't repair them.
