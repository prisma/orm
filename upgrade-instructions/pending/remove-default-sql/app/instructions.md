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

The first two rows are required: `.default()` refuses `` sql`now()` `` and `` sql`autoincrement()` `` with `CONTRACT.DEFAULT_INVALID`. Import the helpers from the module the file already imports `field` and `model` from, such as `@prisma/orm-postgres/contract-builder` or `@prisma/orm-sqlite/contract-builder`.

Copy the expression's value, not its source string: first undo the string's own escaping, so `.defaultSql('it\'s')` gives `it's`. Then write each backtick as `` \` ``, a backslash before a dollar sign as `\\$`, and `${` as `\${`.

Run `prisma contract emit` afterwards. A `sql` value stores its canonical text, while `.defaultSql()` stored the string as written, so `contract.json` changes only when the expression had indentation shared by every line, blank lines at its start or end, a line holding only whitespace, or CRLF line breaks. If it changes, plan a migration as for any other contract change.
