---
changes:
  - id: db-init-db-update-ref-rule
    summary: |
      `prisma db init` and `prisma db update` now advance refs by the rule `prisma db migrate` follows. Without `--advance-ref`, they no longer advance the `db` ref when the CLI detects CI, and say so with `MIGRATION.REF_NOT_ADVANCED_IN_CI`; they still advance nothing with `--db`. Both take the new `--no-advance-ref`, which a pipeline passes to write no ref and silence the notice. A ref they cannot write is now a warning and the command exits 0, which matters to a script that checks their exit code. A pipeline or script that runs `db init` or `db update` from the config in CI and needs `migrations/app/refs/db.json` written passes `--advance-ref db`. Without a ref they also store no snapshot of the contract they applied, so a pipeline that later runs `db update` with statements such as `--rename` passes `--advance-ref <name>` on the earlier run. The detection finds `db init` and `db update` commands that pass `--advance-ref`, and those that pass neither `--db` nor `--no-advance-ref`, including a Dockerfile's exec form, a YAML list and a command split with a backslash between `db` and the command; it reads the flags only up to the end of that command on its line (a `;`, `&`, `|` or an unescaped quote, so a command in a JSON string is read alone, and an exec form such as `["prisma","db","update","--db","$URL"]` matches even with `--db`); check each against the cases below, and look for others in files it does not search.
    detection:
      glob: "**/{*.json,*.sh,*.bash,*.zsh,*.yml,*.yaml,*.toml,*.md,*.mdx,*.ts,*.mts,*.js,*.mjs,*.cjs,Dockerfile*,*.dockerfile,Procfile*,Makefile,justfile}"
      matches:
        - '(?<![\w-])db(?:[ \t]+|[ \t]*\\\n\s*|["'']\s*,\s*["'']|\s*\n\s*-\s+["'']?)(?:init|update)\b(?:(?=(?:[^\n;&|"\\]|\\.)*--advance-ref\b)|(?!(?:[^\n;&|"\\]|\\.)*--(?:db|no-advance-ref)\b))'
---

# `db init` and `db update` advance the `db` ref by the same rule as `db migrate`

`prisma db init` and `prisma db update` move the `db` ref to the contract the database is at only when the connection comes from `db.connection` in `prisma.config.ts` and the CLI does not detect CI, as `prisma db migrate` does. Unless the `CI` environment variable is `false`, which turns detection off whatever else is set, the CLI detects CI when `CI` is set or when a variable that CI services set is present, such as `BUILD_NUMBER`, `BUILD_ID` or `GITHUB_ACTIONS`. When CI detection is what stops the advance, the command says so with `MIGRATION.REF_NOT_ADVANCED_IN_CI`, in one line: `Ref db not advanced because CI was detected. Silence this warning with --no-advance-ref.` `prisma db migrate` prints the same line; its notice used to be several lines long with next actions, so a script or test that matched that text matches the code `MIGRATION.REF_NOT_ADVANCED_IN_CI` instead.

| Situation | Before | Now |
| --- | --- | --- |
| Connection from `prisma.config.ts`, CI not detected | `db` | `db` |
| Connection from `prisma.config.ts`, CI detected | `db` | None, and the run says so |
| `--db <url>` | None | None |
| `--advance-ref <name>` | `<name>` | `<name>`, in every case above |
| `--no-advance-ref` | Not accepted | None, and no notice |
| `--dry-run` in CI, connection from the config, with neither `--advance-ref` nor `--no-advance-ref` | Reports `db` as `plannedAdvanceRef` | Reports none, and says an apply would not advance one |

Change the commands the project runs:

- Where `db init` or `db update` runs from the config in a CI job and a later step needs the `db` ref, for example a job that commits `migrations/app/refs/db.json` or runs `migration plan` from it, add `--advance-ref db`.

  ```bash
  # Before
  prisma db update
  # After, in CI, when the job needs the db ref
  prisma db update --advance-ref db
  ```

- Where a pipeline runs `db update` with statements such as `--rename` against a database an earlier `db init` or `db update` in CI moved, give that earlier run `--advance-ref <name>`. A ref is how those commands store the snapshot of the contract they applied, and `db update` reads that snapshot to resolve the statements; without it, it fails with `MIGRATION.STATEMENT_ORIGIN_UNKNOWN`.
- Where `db init` or `db update` runs from the config in a pipeline that does not need the ref, add `--no-advance-ref`, which writes no ref and silences the notice.
- On a development machine where the notice appears, a variable in the shell, or in a `.env` file that `prisma.config.ts` loads, made the CLI detect CI. Unset it, or set `CI=false`.

A ref that `db init` or `db update` cannot write, for example on a read-only filesystem, is now a warning, `MIGRATION.REF_NOT_WRITTEN`, and the command exits 0. Before, the command failed after the database had changed. A script that checked the exit code to detect that failure reads the warning from the `--json` result's diagnostics instead. The warning's next action is the command it prints: `migration ref set <name> <hash>` when a migration on disk ends at the contract the database is at and its snapshot is stored, and otherwise the run's command with `--advance-ref <name>` and without its statements (`--rename`, `--delete`, `--allow`), which applies nothing if the contract has not changed since and writes the ref. Run the printed command, not the original one: a `db update` with statements fails when run again as typed.
