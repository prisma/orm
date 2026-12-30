---
changes:
  - id: type-text-names-its-schema
    summary: |
      On PostgreSQL, a data type's text that names a schema, such as `pdb.vector({length})`, now claims a column of the type in that schema. Before, the schema was always removed from the reported type, so such a data type also had to claim the text without the schema, which collides with another extension's type of the same name.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,mjs}"
      matches:
        - '(?<![\s\S])(?=[\s\S]*\bsqlDataType\b)[\s\S]*\btext:\s*["''`][a-z0-9_]+\.[a-z0-9_]'
---

# A data type's text can name its schema

## `type-text-names-its-schema`

Applies to a PostgreSQL extension that declares a type with `sqlDataType` from `@prisma/orm-family-sql/contract/data-type` and writes it with its schema. Add `catalog: true` to the text with the schema: a text marked only `written` never recognises a column. Remove the text without the schema. If users can install the type in a schema other than the one the text names, keep it without marks, `{ text: 'vector({length})' }`; it then still collides with another extension that claims `vector({length})`.

Before:

```ts
texts: [
  { text: 'pdb.vector({length})', written: true },
  { text: 'vector({length})', catalog: true },
],
```

After:

```ts
texts: [{ text: 'pdb.vector({length})', written: true, catalog: true }],
```

The declaration then no longer collides with another extension that claims `vector({length})`, such as `@prisma/orm-extension-pgvector`, and a project can use both. The old declaration fails `db verify` on a database that also has another type named `vector`, because the column is reported as `pdb.vector(8)`. It still passes only where `vector` alone finds your type, with `pdb` first on the `search_path`.
