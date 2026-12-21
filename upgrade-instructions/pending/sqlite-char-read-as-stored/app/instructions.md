---
changes:
  - id: sqlite-char-read-as-stored
    summary: |
      On SQLite, a `sql.Char(n)` field is now read with the trailing spaces it was written with, in a row and through `include()`; it used to be read without them. PostgreSQL is unchanged.
    detection:
      glob: "**/*.{prisma,ts,mts,cts,js,mjs,cjs}"
      matches:
        - '\bsql\.Char\s*\('
---

## `sqlite-char-read-as-stored`

SQLite does not pad a `CHAR` value to its length, so a value written as `'a '` is stored as `'a '`. The SQLite codec of `sql.Char(n)` used to strip trailing spaces when it read the value, in a row and through `include()`, so the ORM returned `'a'`. A filter on the value read then did not find the row, because the database compares the stored `'a '`. The codec now returns the value as stored.

This matters only on SQLite, and only for a `sql.Char(n)` field whose stored values end in spaces. PostgreSQL pads a `char(n)` value to its length and its codec still reads it without the padding.

`detection` matches each file that declares a `sql.Char(n)` field: a Prisma schema with `sql.Char(n)`, or a TypeScript contract with `type.sql.Char(n)`. For each such field on a SQLite contract, find the code that reads it and decide:

- **Keep the value as stored.** Change nothing. Comparisons in your code now see the trailing spaces, as the database does.
- **Keep the old value.** Remove the trailing spaces where you read it, for example `row.code.replace(/ +$/, '')`; `trimEnd()` would also remove tabs and newlines. Filter with the value as stored, not the trimmed one, or the filter does not find the row.
