---
changes:
  - id: remove-default-sql
    summary: |
      `.defaultSql('...')` on the TypeScript contract builder is removed; a call to it no longer compiles. Write `.default(now())`, `.default(autoincrement())` or `` .default(sql`...`) `` instead.
    detection:
      glob: "**/*.{ts,mts,cts,tsx,js,mjs,cjs}"
      matches:
        - '(?:\.\s*defaultSql|\[\s*[''"`]defaultSql[''"`]\s*\])\s*(?:\?\.\s*)?\('
---

## `remove-default-sql`

Rewrite every `.defaultSql('<expression>')` call by its expression:

| Call | Replacement | Import |
| --- | --- | --- |
| `.defaultSql('now()')` | `.default(now())` | `now` |
| `.defaultSql('autoincrement()')` | `.default(autoincrement())` | `autoincrement` |
| `.defaultSql('<anything else>')` | `` .default(sql`<anything else>`) `` | `sql` |

The first two rows are required, also when the expression has spaces around it: `.default()` refuses `` sql`now()` `` and `` sql`autoincrement()` `` with `CONTRACT.DEFAULT_INVALID`. `.default()` also refuses an expression holding `;`, `--`, `/*`, `$$` or the word `SELECT` (`CONTRACT.DEFAULT_INVALID`, reason `unsafe-sql`), which `.defaultSql()` stored without checking. Prisma's migrations never applied a default holding one of those either. The `sql` tag also refuses a NUL character, or text still over 65536 bytes once normalized (`CONTRACT.SQL_EXPRESSION_INVALID`); migrations had no such size limit, so create a default that long outside the contract. When a refused expression is only a quoted string constant, such as `'a;b'`, write a literal default instead. On a text column, write the string the SQL literal stands for: the text between the quotes, read by the database's own rules (each doubled quote `''` is one quote; in MySQL and MariaDB a backslash escape such as `\n` is the character it names), so `'a;b'` becomes `.default('a;b')` and `'it''s;'` becomes `.default("it's;")`. On a JSON column, write the JSON value itself, so `'{"note":"a;b"}'` becomes `.default({ note: 'a;b' })`: the string would compile too, but would store a JSON string. On any other column, write a value the field's type accepts. Create any other refused default outside the contract.

Import `sql`, `now` and `autoincrement` from the contract builder entry the file already imports from (the one that gives `defineContract`, or `field` and `model`), such as `@prisma/orm-postgres/contract-builder`, or `@prisma/orm-family-sql/contract-ts/contract-builder` for an extension not tied to one database. In the `defineContract(..., ({ field, model }) => ...)` form, `field` and `model` come from the callback, but these three must still be imported.

When the argument is not a string literal, for example a helper that takes `expression: string` and calls `.defaultSql(expression)`, change the helper to take what `.default()` takes, typed `SqlExpression | ColumnDefault` (with `import type`: a database's `contract-builder` entry, such as `@prisma/orm-postgres/contract-builder`, gives both; from `@prisma/orm-family-sql/contract-ts/contract-builder`, take `SqlExpression` from there and `ColumnDefault` from `@prisma/orm-framework/contract/types`), and pass it to `.default()`; then rewrite each caller's string with the table above, so a caller passing `'now()'` passes `now()`. A caller whose string becomes a literal default passes `{ kind: 'literal', value: 'a;b' }`, with `value` chosen by the column's type as above. An extension can also build one from a string at run time with `new SqlExpression(text)` from `@prisma/orm-family-sql/contract`, which `.default()` checks and canonicalizes the same way.

Copy the expression's value, not its source string: first undo the string's own escaping, so `.defaultSql('it\'s')` gives `it's`. Then, inside the `sql` tag and in this order, write each backslash as `\\` (first, so the backslashes the next steps add are not doubled), each backtick as `` \` ``, and each `${` as `\${`. The tag reads `\\` as one backslash, so `E'a\\b'` is written `` sql`E'a\\\\b'` ``.

Run `prisma contract emit` afterwards. A `sql` value stores its canonical text, while `.defaultSql()` stored the string as written, so `contract.json` changes when you replaced a quoted constant with a literal default, when `now()` or `autoincrement()` had spaces around it, and otherwise only when the expression has leading whitespace shared by every non-blank line (including a one-line expression that starts with a space), blank lines or a line break at its start or end, a line holding only whitespace, or a CR or CRLF line break. If it changes, its storage hash changes, so plan a migration as for any other contract change. Defaults are compared with whitespace outside quotes ignored, so the database's default changes only when the removed whitespace was inside a quoted string.
