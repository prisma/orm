---
changes:
  - id: removed-renamed-type-names
    summary: |
      The type names renamed during the release candidates are no longer accepted. On PostgreSQL, `SmallInt`, `BigIntNumber`, `Numeric`, `UnboundedInt`, `Real`, `VarChar` and `VarBit` are now `Int2`, `Int8Number`, `NumericString`, `NumericBigInt`, `Float4`, `Varchar` and `Varbit`. On SQLite, `BigIntNumber` is now `IntegerNumber`. On MongoDB, `Int64` is now `Int64BigInt`. On every SQL target, `sql.String` is now `sql.Varchar`. A schema that writes an old name fails to emit with `PSL_UNRESOLVED_REFERENCE`, and a TypeScript contract that calls an old `type.*` helper no longer compiles. The script rewrites each to its replacement; the contract does not change.
    detection:
      glob: "**/*.{prisma,psl}"
      matches:
        - '(?<![\s\S])(?![\s\S]*(?:^|\n)[ \t]*datasource[ \t]+\w+[ \t]*\{)[\s\S]*?(?:^|\n)[ \t]*(?!(?:model|type|enum|view|types|datasource|generator)(?![\w$]))[A-Za-z_]\w*[ \t]+(?:=[ \t]*)?(?:SmallInt|BigIntNumber|Numeric|UnboundedInt|Real|VarChar|VarBit|Int64|sql\.String)(?![\w$.])'
        - '(?<![\s\S])(?![\s\S]*(?:^|\n)[ \t]*datasource[ \t]+\w+[ \t]*\{)[\s\S]*?(?:^|\n)[ \t]*types[ \t]*\{[^}]*?(?<![\w$.])[A-Za-z_]\w*[ \t]*=[ \t]*(?:SmallInt|BigIntNumber|Numeric|UnboundedInt|Real|VarChar|VarBit|Int64|sql\.String)(?![\w$.])'
    script: scripts/rename-removed-type-names.ts
  - id: removed-renamed-type-helpers
    summary: |
      In a TypeScript contract, `type.SmallInt()`, `type.BigIntNumber()`, `type.Numeric(...)`, `type.UnboundedInt()`, `type.Real()`, `type.VarChar(...)`, `type.VarBit(...)` and `type.sql.String(...)` are removed. The script rewrites each call to the helper of the replacement name, such as `type.Int2()` and `type.sql.Varchar(n)`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\w$])[A-Za-z_$][\w$]*\s*\.\s*(?:SmallInt|BigIntNumber|Numeric|UnboundedInt|Real|VarChar|VarBit|sql\s*\.\s*String)\s*\('
    script: scripts/rename-removed-type-names.ts
---

# The renamed type names are removed

Release 8.0 starts with one name for each type. The names that were renamed during the release candidates, and kept since then as deprecated aliases that warned with `PSL_DEPRECATED_SCALAR_NAME`, are removed. Each replacement gives the same codec, so rewriting a name does not change the contract.

| Target | Old name | Write instead |
| --- | --- | --- |
| PostgreSQL | `SmallInt` | `Int2` |
| PostgreSQL | `BigIntNumber` | `Int8Number` |
| PostgreSQL | `Numeric(p, s)` | `NumericString(p, s)` |
| PostgreSQL | `UnboundedInt` | `NumericBigInt` |
| PostgreSQL | `Real` | `Float4` |
| PostgreSQL | `VarChar(n)` | `Varchar(n)` |
| PostgreSQL | `VarBit(n)` | `Varbit(n)` |
| SQLite | `BigIntNumber` | `IntegerNumber` |
| MongoDB | `Int64` | `Int64BigInt` |
| PostgreSQL, SQLite, MySQL and MariaDB | `sql.String(n)` | `sql.Varchar(n)` |

The convenience calls give the same types too, such as `Int(storage: int2)` for `Int2` and `BigInt(as: number)` for `Int8Number` or SQLite's `IntegerNumber`; either form is correct.

## `removed-renamed-type-names` and `removed-renamed-type-helpers`

Run the script from the project's root:

```sh
node <path to this guide>/scripts/rename-removed-type-names.ts
```

What it rewrites:

- It finds each `prisma.config.*` and reads which target it imports. It rewrites the schemas that config reads, as a path or a contract entry's `path`, and the TypeScript and JavaScript contracts that import a target's `contract-builder` entry.
- It also rewrites every other `.prisma` file under that config's folder, with that config's target, even one the config does not read, such as a test fixture. Review those changes.
- It rewrites the `contract.prisma` copies in migration folders, so they match the schema. No `prisma` command reads those copies, and they are not part of a migration's hash, so rewriting them changes no migration and fails no check.

What it leaves alone:

- A name on a target where it is current: SQLite's `Real` and MySQL's types stay.
- Schemas with a `datasource` block, which are Prisma 6 or Prisma 7 schemas, and every file a config reads with `prisma6Schema(...)` or `prisma7Schema(...)`, a file or a folder.
- A name that a schema file under the same config declares as a model, type or enum, or as a `types {}` alias. The check covers every schema file under that config's folder, so a declaration in an unrelated file keeps the name everywhere. An alias of the same name whose base is the removed type, such as `Real = Real`, keeps its name and gets the new base, `Real = Float4`. The script prints a line for each name it keeps: check it, and where the name is the removed type, rewrite it by the table.
- In a schema, comments, strings and backtick literals. In a TypeScript or JavaScript contract, anything but a call on the builder's `type` helpers: a `type` imported from the `contract-builder` entry, or the `type` the `defineContract` callback receives, under any name. The script reads schemas with the PSL parser of the project's `@prisma/orm-framework` and contracts with its `typescript` package; run it from the project's root after installing its dependencies. If either package is missing, it says so and stops.

The detection cannot tell which target a file is for, so it also matches SQLite's `Real`; the script leaves that name as it is. Update comments and documentation that name an old type the same way. Then re-emit the contract with `prisma contract emit`: it is the same as before.
