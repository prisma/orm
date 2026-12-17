---
changes:
  - id: removed-renamed-type-names
    summary: |
      The type names renamed during the release candidates are no longer accepted. On PostgreSQL, `SmallInt`, `BigIntNumber`, `Numeric`, `UnboundedInt`, `Real`, `VarChar` and `VarBit` are now `Int2`, `Int8Number`, `NumericString`, `NumericBigInt`, `Float4`, `Varchar` and `Varbit`. On SQLite, `BigIntNumber` is now `IntegerNumber`. On MongoDB, `Int64` is now `Int64BigInt`. On every SQL target, `sql.String` is now `sql.Varchar`. A schema that writes an old name fails to emit with `PSL_UNRESOLVED_REFERENCE`, and a TypeScript contract that calls an old `type.*` helper no longer compiles. This covers an extension's own contract, its example and test projects, and PSL written inside TypeScript strings in its tests.
    detection:
      glob: "**/*.{prisma,psl}"
      matches:
        - '(?<![\s\S])(?![\s\S]*(?<![\w$])datasource[ \t]+\w+[ \t]*\{)[\s\S]*\n[ \t]+[A-Za-z_]\w*[ \t]+(?:=[ \t]*)?(?:SmallInt|BigIntNumber|Numeric|UnboundedInt|Real|VarChar|VarBit|Int64|sql\.String)(?![\w$.])'
    script: scripts/rename-removed-type-names.ts
  - id: removed-renamed-type-helpers
    summary: |
      In a TypeScript contract, `type.SmallInt()`, `type.BigIntNumber()`, `type.Numeric(...)`, `type.UnboundedInt()`, `type.Real()`, `type.VarChar(...)`, `type.VarBit(...)` and `type.sql.String(...)` are removed. The script rewrites each call in a file that imports a target's `contract-builder` entry to the helper of the replacement name, such as `type.Int2()` and `type.sql.Varchar(n)`.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\w$])type\s*\.\s*(?:SmallInt|BigIntNumber|Numeric|UnboundedInt|Real|VarChar|VarBit|sql\s*\.\s*String)\s*\('
    script: scripts/rename-removed-type-names.ts
  - id: removed-scalar-type-set-keys
    summary: |
      The scalar type sets a target or the SQL family exports no longer hold the removed names. `sqliteScalarTypeConstructors`, from `@prisma/orm-target-sqlite/target` and `@prisma/orm-target-sqlite/target/control`, has no `BigIntNumber`. The `sql` namespace that `sqlTargetTypeConstructors(...)`, from `@prisma/orm-family-sql/family/pack`, returns has no `String`. The `authoring.type` of each target's pack and control descriptor, and of `prisma7PostgresBinding` from `@prisma/orm-target-postgres/target/prisma7-binding`, no longer holds the PostgreSQL names, SQLite's `BigIntNumber`, MongoDB's `Int64` or `sql.String`. Code that reads one of those keys reads `undefined` now, or fails to compile.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?<![\w$])(?:sqliteScalarTypeConstructors|sqlTargetTypeConstructors|prisma7PostgresBinding)(?![\w$])'
---

# The renamed type names are removed

Release 8.0 starts with one name for each type. The names that were renamed during the release candidates, and kept since then as deprecated aliases that warned with `PSL_DEPRECATED_SCALAR_NAME`, are removed. Each replacement gives the same codec, so rewriting a name does not change a contract.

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

Run the script from the extension's root:

```sh
node <path to this guide>/scripts/rename-removed-type-names.ts
```

It finds each `prisma.config.*`, reads which target it imports, and rewrites the schemas that config reads and the TypeScript and JavaScript contracts that import a target's `contract-builder` entry. A name is rewritten only on the target where it was renamed: SQLite's `Real` and MySQL's types are current names and stay. Schemas with a `datasource` block, which are Prisma 6 or Prisma 7 schemas, are left alone. A schema that declares its own model, type or enum with an old name keeps that name, and the script prints a line for it.

The script does not reach two places an extension often writes types:

- **PSL inside TypeScript strings**, such as a schema a test builds and interprets. Search for the old names and rewrite each one by the table, for the target the test uses:

  ```sh
  grep -rnwE 'SmallInt|BigIntNumber|Numeric|UnboundedInt|Real|VarChar|VarBit|Int64|sql\.String' --include='*.ts' --include='*.mts' --include='*.cts' .
  ```

  `Real` is a current SQLite type, and a test may declare its own type namespace with these names; rewrite only a type name the test writes against a real target.
- **A `.prisma` or `.psl` file that no `prisma.config.*` reads**, such as a fixture loaded by a test. The script cannot tell its target; rewrite it by hand.

Update comments and documentation that name an old type the same way.

## `removed-scalar-type-set-keys`

Where the extension reads a type from one of these sets by name, read the new name instead: `sqliteScalarTypeConstructors.IntegerNumber` for `BigIntNumber`, `sqlTargetTypeConstructors({ sizeType }).sql.Varchar` for `sql.String`, and the new name from the table for a key of a descriptor's `authoring.type`. Code that spreads or lists a whole set needs no change.
