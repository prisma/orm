---
changes:
  - id: db-init-db-update-ref-rule
    summary: |
      `prisma db init` and `prisma db update` now advance refs by the rule `prisma db migrate` follows. Without `--advance-ref`, they no longer advance the `db` ref when the CLI detects CI, and say so with `MIGRATION.REF_NOT_ADVANCED_IN_CI`; they still advance nothing with `--db`. Both take the new `--no-advance-ref`, which a pipeline passes to write no ref and silence the notice. A ref they cannot write is now a warning and the command exits 0, which matters to a script that checks their exit code. A pipeline or script that runs `db init` or `db update` from the config in CI and needs `migrations/app/refs/db.json` written passes `--advance-ref db`. The detection finds `db init` and `db update` commands that pass `--advance-ref`, and those that pass neither `--db` nor `--no-advance-ref`, including a Dockerfile's exec form, a YAML list and a command split with a backslash between `db` and the command; it reads the flags only on the line where `init` or `update` is; check each against the cases below, and look for others in files it does not search.
    detection:
      glob: "**/{*.json,*.sh,*.bash,*.zsh,*.yml,*.yaml,*.toml,*.md,*.mdx,*.ts,*.mts,*.js,*.mjs,*.cjs,Dockerfile*,*.dockerfile,Procfile*,Makefile,justfile}"
      matches:
        - '(?<![\w-])db(?:\s+|\s*\\\n\s*|["'']?\s*[,\n]\s*(?:-\s+)?["'']?)(?:init|update)\b(?:(?=[^\n]*--advance-ref\b)|(?![^\n]*--(?:db|no-advance-ref)\b))'
---

# `db init` and `db update` advance the `db` ref by the same rule as `db migrate`

`prisma db init` and `prisma db update` move the `db` ref to the contract the database is at only when the connection comes from `db.connection` in `prisma.config.ts` and the CLI does not detect CI, as `prisma db migrate` does. Unless the `CI` environment variable is `false`, which turns detection off whatever else is set, the CLI detects CI when `CI` is set or when a variable that CI services set is present, such as `BUILD_NUMBER`, `BUILD_ID` or `GITHUB_ACTIONS`. When CI detection is what stops the advance, the command says so with `MIGRATION.REF_NOT_ADVANCED_IN_CI`.

| Situation | Before | Now |
| --- | --- | --- |
| Connection from `prisma.config.ts`, CI not detected | `db` | `db` |
| Connection from `prisma.config.ts`, CI detected | `db` | None, and the run says so |
| `--db <url>` | None | None |
| `--advance-ref <name>` | `<name>` | `<name>`, in every case above |
| `--no-advance-ref` | Not accepted | None, and no notice |
| `--dry-run` in CI | Reports `db` as `plannedAdvanceRef` | Reports none |

Change the commands the project runs:

- Where `db init` or `db update` runs from the config in a CI job and a later step needs the `db` ref, for example a job that commits `migrations/app/refs/db.json` or runs `migration plan` from it, add `--advance-ref db`.

  ```bash
  # Before
  prisma db update
  # After, in CI, when the job needs the db ref
  prisma db update --advance-ref db
  ```

- Where `db init` or `db update` runs from the config in a pipeline that does not need the ref, add `--no-advance-ref`, which writes no ref and silences the notice.
- On a development machine where the notice appears, a variable in the shell, or in a `.env` file that `prisma.config.ts` loads, made the CLI detect CI. Unset it, or set `CI=false`.

A ref that `db init` or `db update` cannot write, for example on a read-only filesystem, is now a warning, `MIGRATION.REF_NOT_WRITTEN`, and the command exits 0. Before, the command failed after the database had changed. A script that checked the exit code to detect that failure reads the warning from the `--json` result's diagnostics instead. The warning's next action is the same command with `--advance-ref <name>`, which changes nothing in the database and writes the ref.
