---
changes:
  - id: raw-sql-template-backslashes
    summary: |
      A `raw.sql` or `fns.raw` template now sends a backslash that used to vanish, such as the one in `'\s+'`, and refuses `\b` and `\x41` with `RUNTIME.RAW_SQL_ESCAPE_UNSUPPORTED`. A `tsquery` template also sends a backslash that used to vanish. `\n`, `\t`, `\'`, `\\` and the other escapes JavaScript knows are unchanged.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '(?:(?<!\bString\s*\.\s*)\braw\b|\btsquery\b)[\s\S]*(?:(?<!\\)(?:\\\\)*\\(?![\\`$"''nrtvf\r\n]|0(?!\d)|u(?:[\da-fA-F]{4}|\{))|(?<![''\\])''\\''(?!\\?''))'
---

## `raw-sql-template-backslashes`

Look at the single backslashes inside each `db.raw.sql`, `tx.raw.sql`, `fns.raw` or `tsquery` template, including one whose tag you stored under another name. Only these need a decision:

- **`\b`, and `\x` with two hexadecimal digits**, now throw in raw SQL when the template is evaluated. They used to send a backspace, or the character with that code. Double the backslash: `'\\bword'`, `'\\x6869'::bytea`. If you did want the character, write `\u0008` or `\u0068`.
- **A backslash that used to vanish is now sent**, as in `\s`, `\d`, `\.` or `\%`, and in raw SQL also `\1`. If the database should receive it, leave it. If the statement gave the right result without it, as `'a\/b'` did when you wanted `a/b`, remove it. A `tsquery` template still refuses a malformed escape such as `\1` with `RUNTIME.ARGUMENT_INVALID`.
- **`'\'` alone between quotes** in raw SQL, as in `LIKE 'a\_b' ESCAPE '\'`, is now sent as written. It used to be sent as `''`.

`\$` still sends `$`, because it is how a template writes `\${`. A literal dollar sign in a regular expression is `\\$`: `'^\\$\d+'`.

On MySQL and MariaDB, the database itself drops an unknown backslash inside a string literal, so a backslash it should receive there takes four in the template: `'\\\\s+'`, `'\\\\bword'`, `ESCAPE '\\\\'`.

**Check what such a statement has written.** In a raw SQL template, `'\s+'` matched the letter "s", and a part of the template with `\1`, or with `\x` or `\u` without its digits, was not sent at all. If a statement like that has changed data, check that data.

**Migrations.** A migration's `ops.json` holds the SQL as it was rendered, so upgrading does not change it. If a `migration.ts` has such a template, compare the SQL in its `ops.json` with the template. When they differ:

- **No database has run it:** correct the template and run `node migration.ts` to write `ops.json` again.
- **Only local, development, staging or preview databases have run it:** do the same. Correcting the migration doesn't reach a database that has already run it, so if the rows there matter, run the corrected statement on that database yourself.
- **A production database has run it:** leave the migration as it is, and repair the data in a new one. A new migration at an unchanged contract runs only when the ref you deploy to requires it: give the step that repairs the rows a new `invariantId`, and run `prisma migration ref invariant add <ref> <invariantId>`. Without that the repair is skipped with no error. The Prisma 8 skill has every step, and the form for each database: *Change what a deployed migration did* in `references/deployed-migrations.md`, and `references/migrations.md`.
