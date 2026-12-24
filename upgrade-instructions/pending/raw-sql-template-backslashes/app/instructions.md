---
changes:
  - id: raw-sql-template-backslashes
    summary: |
      A `raw.sql` or `fns.raw` template now sends a backslash that used to vanish, such as the one in `'\s+'`, and refuses `\b` and `\x41` with `RUNTIME.RAW_SQL_ESCAPE_UNSUPPORTED`. A `tsquery` template also sends a backslash that used to vanish. `\n`, `\t`, `\'`, `\\` and the other escapes JavaScript knows are unchanged.
    detection:
      glob: "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      matches:
        - '(?<![\s\S])(?:(?!(?:(?<!\bString\s*\.\s*)\braw\b|\btsquery\b))[\s\S])*?(?:(?<!\bString\s*\.\s*)\braw\b|\btsquery\b)[\s\S]*(?:(?<!\\)(?:\\\\)*\\(?![\\`$"''nrtvf\r\n]|0(?!\d)|u(?:[\da-fA-F]{4}|\{))|(?<![''\\])''\\''(?!\\?''))'
---

## `raw-sql-template-backslashes`

Look at the single backslashes inside each `db.raw.sql`, `tx.raw.sql`, `fns.raw` or `tsquery` template, including one whose tag you stored under another name. Only these need a decision:

- **`\b`, and `\x` with two hexadecimal digits**, now throw in raw SQL when the template is evaluated. They used to send a backspace, or the character with that code. Double the backslash: `'\\bword'`, `'\\x6869'::bytea`. If you did want the character, write `\u0008` or `\u0068`.
- **A backslash that used to vanish is now sent**, as in `\s`, `\d`, `\.` or `\%`, and in raw SQL also `\1`. If the database should receive it, leave it. If the statement gave the right result without it, as `'a\/b'` did when you wanted `a/b`, remove it. A `tsquery` template still refuses a malformed escape such as `\1` with `RUNTIME.ARGUMENT_INVALID`.
- **`'\'` alone between quotes** in raw SQL, as in `LIKE 'a\_b' ESCAPE '\'`, is now sent as written. It used to be sent as `''`.

`\$` still sends `$`, because it is how a template writes `\${`. A literal dollar sign in a regular expression is `\\$`: `'^\\$\d+'`.

On MySQL and MariaDB, the database itself drops an unknown backslash inside a string literal, so a backslash it should receive there takes four in the template: `'\\\\s+'`, `'\\\\bword'`, `ESCAPE '\\\\'`.

**Check what such a statement has written.** In a raw SQL template, `'\s+'` matched the letter "s", and a part of the template with `\1`, or with `\x` or `\u` without its digits, was not sent at all. If such a statement has run, find out which happened, because the repair differs:

- **It did nothing**, because the part that did the work was not sent. The corrected statement does the missing work.
- **It changed rows.** The corrected statement doesn't bring back what was lost: `'\s+'` deleted every "s", and running the corrected one over those rows only deletes the spaces too. Find the original values first, in a backup or another table, and work out the right value from them. Write it only to rows that still hold what the wrong statement left: a row that has changed since then keeps its newer value. If there are no original values, ask the user.

**Migrations.** A migration's `ops.json` holds the SQL as it was rendered, so upgrading does not change it. If a `migration.ts` has such a template, compare the SQL in its `ops.json` with the template. When they differ, what to do depends on the databases that have run it. `prisma migration status --db <url>` shows a database's change policy.

- **None has run it:** correct the template and run `node migration.ts` to write `ops.json` again.
- **Only databases whose change policy includes `reconcile` have run it**, as local, development, staging and preview databases usually do: correct the migration in the same way. That doesn't reach a database that has already run it, so if the rows there matter, make the repair on that database yourself.
- **A database that changes only through migrations has run it**, such as production, or you can't tell: leave the migration as it is, and put the repair in a new one. A new migration at an unchanged contract runs only when the ref you deploy to requires it. Give the step that repairs the rows a new `invariantId`, run its `migration.ts` with `node`, then run `prisma migration ref invariant add <ref> <invariantId>`. Until the ref requires that id, deploys pass over the repair. *Change what a deployed migration did* in `references/deployed-migrations.md` of the Prisma 8 skill has every step.

On SQLite and MySQL, that step is a `rawSql` operation, because their data transforms can't carry an `invariantId`. For example, `replace(path, '\', '/')` in a template was sent as `replace(path, '', '/')`, which changed nothing. In the new `migration.ts`, add `rawSql` to the import from `@prisma/orm-sqlite/migration` (or `orm-mysql`, `orm-mariadb`), put `left` above the class and the step in `operations`:

```ts
const left = `EXISTS (SELECT 1 FROM "File" WHERE instr("path", '\\') > 0)`;

rawSql({
  id: 'repair-file-path',
  label: 'Repair File.path',
  operationClass: 'data',
  invariantId: 'file-path-repaired',
  target: { id: 'sqlite' }, // or 'mysql', 'mariadb'
  precheck: [{ description: 'a path needs the repair', sql: `SELECT ${left}` }],
  execute: [{ description: 'repair it', sql: `UPDATE "File" SET "path" = replace("path", '\\', '/') WHERE instr("path", '\\') > 0` }],
  postcheck: [{ description: 'no path needs it', sql: `SELECT NOT ${left}` }],
}),
```

On MySQL and MariaDB, the two lines with names and backslashes are:

```ts
const left = `EXISTS (SELECT 1 FROM \`File\` WHERE instr(\`path\`, '\\\\') > 0)`;
  execute: [{ description: 'repair it', sql: `UPDATE \`File\` SET \`path\` = replace(\`path\`, '\\\\', '/') WHERE instr(\`path\`, '\\\\') > 0` }],
```

Quote every table and column name with backticks. MySQL reads `"path"` as a text and not as the column, so the check would find no row, and the deploy would skip the step, record its `invariantId` and never run it again.
