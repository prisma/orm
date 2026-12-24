---
changes:
  - id: raw-sql-template-backslashes
    summary: |
      A `raw.sql`, `fns.raw` or `tsquery` template sends its backslashes as written. `'\s'` used to be sent as `'s'`, and a malformed escape such as `'\1'` used to drop that part of the statement. An escape JavaScript reads as another character, such as `\n`, now throws `RUNTIME.TEMPLATE_ESCAPE_AMBIGUOUS`.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '(?<!\bString\s*\.\s*)\b(?:raw(?:\s*\.\s*sql)?|tsquery(?:\s*\([^()]*\))?)\s*`(?:[^`\\]|\\[`$\\])*\\[^`$\\]'
---

## `raw-sql-template-backslashes`

Look at each backslash inside a `db.raw.sql`, `tx.raw.sql`, `fns.raw` or `tsquery` template, including one whose tag you stored under another name. `` \` ``, `\\` and `\$` mean what they did, so code that already doubles its backslashes needs no change.

**An escape JavaScript reads as another character** now throws when the template is evaluated: `\n`, `\r`, `\t`, `\b`, `\f`, `\v`, `\0`, `\'`, `\"`, `\x41`, `\u0041`, `\u{41}`, and a backslash at the end of a line. Until now the database received the character JavaScript made of it. To keep that, interpolate the character, or type it in the template:

```ts
// before
fns.raw`replace(${f.body}, '\n', ' ')`.returns('pg/text@1');
// after
fns.raw`replace(${f.body}, ${'\n'}, ' ')`.returns('pg/text@1');
```

For `\'` and `\"`, remove the backslash. If you meant the database to receive the backslash, as in `E'a\nb'` or `'\x6869'::bytea`, double it: `E'a\\nb'`, `'\\x6869'::bytea`.

**Any other single backslash**, such as in `\s`, `\d`, `\.` or `\1`, is now sent, and needs no change. Until now the statement ran without it: `'\s+'` matched the letter "s", and a template part with `\1`, or `\x` or `\u` without its digits, was dropped whole. If such a statement has written data, check that data.

**Migrations.** A migration's `ops.json` holds the SQL as it was rendered, so upgrading does not change it. If a `migration.ts` has such a template, compare the SQL in its `ops.json` with the template. When they differ and the migration has not run on a shared database, correct the template and run `node migration.ts` to write `ops.json` again. When it has already run there, leave it as it is and repair the data in a new migration.
