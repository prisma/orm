---
changes:
  - id: remove-default-sql
    summary: |
      `.defaultSql('...')` on the TypeScript contract builder is removed; a call to it no longer compiles. Write `.default(now())`, `.default(autoincrement())` or `` .default(sql`...`) `` instead.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '\.\s*defaultSql\s*\('
---

## `remove-default-sql`

Rewrite every `.defaultSql('<expression>')` call by its expression:

| Call | Replacement | Import |
| --- | --- | --- |
| `.defaultSql('now()')` | `.default(now())` | `now` |
| `.defaultSql('autoincrement()')` | `.default(autoincrement())` | `autoincrement` |
| `.defaultSql('<anything else>')` | `` .default(sql`<anything else>`) `` | `sql` |

The first two rows are required, also when the expression has spaces around it: `.default()` refuses `` sql`now()` `` and `` sql`autoincrement()` `` with `CONTRACT.DEFAULT_INVALID`. `.default()` also refuses an expression holding `;`, `--`, `/*`, `$$` or `SELECT` (`CONTRACT.DEFAULT_INVALID`, reason `unsafe-sql`), which `.defaultSql()` stored without checking. Prisma's migrations never accepted such a default either, so create it outside the contract, or write a default without them.

Import `sql`, `now` and `autoincrement` from the contract builder entry the file already imports from (the one that gives `defineContract`, or `field` and `model`), such as `@prisma/orm-postgres/contract-builder`, or `@prisma/orm-family-sql/contract-ts/contract-builder` for an extension not tied to one database. In the `defineContract(..., ({ field, model }) => ...)` form, `field` and `model` come from the callback, but these three must still be imported.

Copy the expression's value, not its source string: first undo the string's own escaping, so `.defaultSql('it\'s')` gives `it's`. Then, inside the `sql` tag, write each backslash that is followed by another backslash, a backtick or `$`, or that ends the expression, as `\\`; each backtick as `` \` ``; and each `${` as `\${`. The tag reads `\\`, `` \` `` and `\$` as escapes and keeps every other backslash as written, so `E'a\\b'` is written `` sql`E'a\\\\b'` ``.

Run `prisma contract emit` afterwards. A `sql` value stores its canonical text, while `.defaultSql()` stored the string as written, so `contract.json` changes only when the expression has leading whitespace on every line (including a one-line expression that starts with a space), blank lines at its start or end, a line holding only whitespace, or a CR or CRLF line break. If it changes, plan a migration as for any other contract change.
