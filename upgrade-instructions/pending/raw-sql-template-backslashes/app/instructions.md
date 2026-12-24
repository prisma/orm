---
changes:
  - id: raw-sql-template-backslashes
    summary: |
      A `raw.sql` or `fns.raw` template now sends a backslash that used to vanish, such as the one in `'\s+'`, and refuses `\b` and `\x41` with `RUNTIME.RAW_SQL_ESCAPE_UNSUPPORTED`. A `tsquery` template also sends a backslash that used to vanish. `\n`, `\t`, `\'`, `\\` and the other escapes JavaScript knows are unchanged.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '(?:(?<!\bString\s*\.\s*)\braw\s*(?:(?:\?\s*)?\.\s*sql\s*)?`|\btsquery\s*[(`])[\s\S]*(?:(?<!\\)(?:\\\\)*\\(?![\\`$"''nrtvf\r\n]|0(?!\d)|u(?:[\da-fA-F]{4}|\{))|(?<![''\\])''\\''(?!\\?''))'
---

## `raw-sql-template-backslashes`

Look at the single backslashes inside each `db.raw.sql`, `tx.raw.sql`, `fns.raw` or `tsquery` template, including one whose tag you stored under another name. Only these need a decision:

- **`\b`, and `\x` with two hexadecimal digits**, now throw in raw SQL when the template is evaluated. They used to send a backspace, or the character with that code. Double the backslash: `'\\bword'`, `'\\x6869'::bytea`. If you did want the character, write `\u0008` or `\u0068`.
- **A backslash that used to vanish is now sent**, as in `\s`, `\d`, `\.`, `\%` or `\1`. If the database should receive it, leave it. If the statement gave the right result without it, as `'a\/b'` did when you wanted `a/b`, remove it.
- **`'\'` alone between quotes**, as in `LIKE 'a\_b' ESCAPE '\'`, is now sent as written. It used to be sent as `''`.

`\$` still sends `$`, because it is how a template writes `\${`. A literal dollar sign in a regular expression is `\\$`: `'^\\$\d+'`.

On MySQL and MariaDB, the database itself drops an unknown backslash inside a string literal, so a backslash it should receive there takes four in the template: `'\\\\s+'`, `'\\\\bword'`, `ESCAPE '\\\\'`.

**Check what such a statement has written.** In a raw SQL template, `'\s+'` matched the letter "s", and a part of the template with `\1`, or with `\x` or `\u` without its digits, was not sent at all. If a statement like that has changed data, check that data.

**Migrations.** A migration's `ops.json` holds the SQL as it was rendered, so upgrading does not change it. If a `migration.ts` has such a template, compare the SQL in its `ops.json` with the template. When they differ and the migration has not run on a shared database, correct the template and run `node migration.ts` to write `ops.json` again. When it has already run there, leave it as it is and repair the data in a new migration.
