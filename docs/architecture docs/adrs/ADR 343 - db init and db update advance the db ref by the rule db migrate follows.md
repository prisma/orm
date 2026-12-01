# ADR 343 — db init and db update advance the db ref by the rule db migrate follows

**Status:** Accepted
**Date:** 2026-12-01
**Amends:** [ADR 218 — Refs with paired contract snapshots and universal graph-node invariant](ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md), its `db init` and `db update` rows; extends [ADR 327 — db migrate advances the db ref when the connection comes from the config](ADR%20327%20-%20db%20migrate%20advances%20the%20db%20ref%20when%20the%20connection%20comes%20from%20the%20config.md) to these two commands

## At a glance

`db update` is run in development, where it advances `db` as it always has. Some projects also run it from a pipeline or a container, for example to set up a preview database from the project's config:

```bash
# in a GitHub Actions job, where GITHUB_ACTIONS=true
prisma db update
```

The database is updated. No ref is written, and the run says why, in one line:

```text
ℹ [MIGRATION.REF_NOT_ADVANCED_IN_CI] Ref db not advanced because CI was detected. Silence this warning with --no-advance-ref.
  docs: https://docs.prisma.io/docs/orm/v8/reference/error-reference/MIGRATION.REF_NOT_ADVANCED_IN_CI
```

The checkout's `migrations/app/refs/db.json` stays as committed. A job that does need the ref passes `--advance-ref db`; one that wants no notice passes `--no-advance-ref`.

## Decision

`db init`, `db update` and `db migrate` advance refs by one rule:

| Situation | Ref advancement |
| --- | --- |
| Connection from `prisma.config.ts`, CI not detected | Advance `db` |
| Connection from `prisma.config.ts`, CI detected | None, and the run says so (`MIGRATION.REF_NOT_ADVANCED_IN_CI`, `info`) |
| `--db <url>` | None |
| `--advance-ref <name>` | Advance `<name>` instead, in every case above |
| `--no-advance-ref` | None, and no notice |
| `--advance-ref` and `--no-advance-ref` together | Refused before anything runs (`CLI.ADVANCE_REF_ARG_CONFLICT`) |
| A ref that cannot be written after the database changed | The warning `MIGRATION.REF_NOT_WRITTEN`; the command exits 0 |

A `--dry-run` of `db init` or `db update` reports the ref an apply would write as `plannedAdvanceRef`, by the same rule, and writes nothing. So a dry run with `--advance-ref <name>` plans `<name>`, in CI and with `--db` too. When CI is the only reason no ref would move, it reports none and gives the same one-line notice, worded for a preview. The rows of ADR 327 about a run that ends at the empty contract apply only to `db migrate`: `db init` ends at the emitted contract, and `db update` at the emitted contract or at a migration's destination.

The warning's next action is a command that writes the ref later:

- When a migration on disk ends at the contract the database is at and its snapshot is stored, it is `migration ref set <name> <hash>`, which needs no database.
- Otherwise it is the run's command with `--advance-ref <name>` in place of its ref flags and without its statements (`--rename`, `--delete`, `--allow`; `db update` refuses `--convert` and `--backfill`, so a run that got this far carried neither). It keeps `--to`, `--permit-policy-change`, `--config` and `--db`. It applies nothing if the contract has not changed since, and writes the snapshot and the ref. The exception is a `db update` whose contract snapshot could not be written and carried an answer: then the command keeps the statements, since without them the run would ask again, and it records the answer and writes the ref.

The choice depends on that fact, not on which command ran: `migration ref set` names only a migration's destination, which a `db migrate` target always is and a `db init` or `db update` target often is not.

A snapshot store that cannot be read stops a run that needs it to plan. `db migrate` reads every migration's destination from it, so it refuses before applying anything (`MIGRATION.CONTRACT_SPACE_VIOLATION`). `db update` reads from it the contract the database records, so against such a database it fails before applying anything. `db init`, and `db update` against a database that records no contract, read from it only the head snapshot of each extension and, with `--to`, the destination, so without either they plan without it; an apply then reports `MIGRATION.CONTRACT_SNAPSHOT_NOT_WRITTEN`, and `MIGRATION.REF_NOT_WRITTEN` when it advances a ref.

**The CI notice is one line**, for all three commands: `Ref db not advanced because CI was detected. Silence this warning with --no-advance-ref.`, and on a dry run `Ref db would not be advanced because CI was detected. Silence this warning with --no-advance-ref.` It has no explanation and no next actions. A pipeline prints it on every run, and a longer notice would make every run pay for the rare case it helps: a development environment that sets a CI variable by accident. That case is served by the error reference entry for `MIGRATION.REF_NOT_ADVANCED_IN_CI`, which the notice's code links to: it says how CI is detected, how to turn detection off (unset the variable or set `CI=false`), and the command that moves the ref now for each of the three commands.

## Why

ADR 327 gave `db migrate` this rule for three reasons, and each holds for `db init` and `db update`:

- **A pipeline must not rewrite a tracked file.** `db init` and `db update` are development commands, but some projects also run them from pipelines or containers with the config, for example to set up a preview or staging database. On a persistent checkout, a rewritten `db.json` makes the next `git pull` that touches it refuse, and a job that commits its results commits a ref for a database that is not the development database.
- **The `db` ref records the development database.** A run that CI detection marks as a pipeline is, by the CLI's own judgement, not that database. The CLI engine already uses the same answer to decide whether to prompt, so a `db update` there is already treated as unattended.
- **A failed ref write must not report a schema change as failed.** See the next section.

`db update` is the everyday development command, so the cost of the rule falls on a development environment that sets a CI variable by accident. These make `db update` keep `db` where it was:

- a development shell or a dev container that sets `CI`;
- a coding agent's shell, or another tool, that sets `CI` to suppress prompts;
- a `.env` file that `prisma.config.ts` loads.

The run reports the one-line notice on every apply and dry run where CI is the only reason. Its error reference entry says what to do: unset the variable or set `CI=false`, or run the command again with `--advance-ref db` (for `db update`, without its statements, which fail when run again), which applies nothing if the contract has not changed since.

A setup script that runs `db init` from the config outside CI still advances `db`, as before.

## What separates these commands from `db sign`

`db sign` also changes the database before it writes a ref: it writes the contract signatures. It still fails on a failed ref write (`MIGRATION.SIGN_REFS_NOT_WRITTEN`), and it ignores `--db` and CI. What separates it is what the command is run for:

- The main effect of `db init`, `db update` and `db migrate` is a change to the schema, and the ref is bookkeeping beside it. A non-zero exit tells a pipeline that the schema change failed, and the pipeline's answer is to retry or roll back. Neither fits a schema change that happened. A retry is not always even possible: a `db update --delete <field>` or `--rename <old>:<new>` run again fails, with `CLI.CONSENT_UNUSED` or `MIGRATION.STATEMENT_UNRESOLVED`, because the question it answered no longer arises.
- `db sign` changes none of the application's schema; at most it brings Prisma's own records in the database up to date. Its effects are the contract signatures and the refs, which are both records of what the database already is. When it cannot write a ref, it has not done what it was asked, and the same command line run again verifies, finds the contract signatures already written, and writes only the refs. Adoption normally names the database with `--db`, which is why `--db` does not suppress it either.

## Consequences

- A pipeline that runs `db init` or `db update` from `prisma.config.ts` in CI no longer writes `migrations/app/refs/db.json`. One that needs the ref passes `--advance-ref db`.
- The ref rule does not decide whether `db init` and `db update` store the snapshot of the contract they applied. They record it under its storage hash on every apply, with or without a ref, by the rule in [ADR 240](ADR%20240%20-%20Contract%20snapshots%20live%20in%20a%20content-addressed%20store.md). A later `db update` reads it as the contract the database is at, so statements such as `--rename`, the names in its questions and the pairing of stored-name changes ([ADR 324](ADR%20324%20-%20The%20same%20coordinate%20is%20the%20same%20object.md)) work after a run in CI or with `--db` as they do after one that advanced `db`.
- A pipeline that runs `db init` or `db update` now writes into `migrations/snapshots/`: an apply adds an entry, and an apply that answered questions at a storage that did not change replaces one, which is a tracked file. That is the harm this record's first reason avoids for refs. It is accepted because an unrecorded answer is worse: the next `db update` at that storage asks again, and `--delete` there deletes the renamed data. The entry helps later runs only where the store is kept, on a persistent checkout or by committing it; a fresh checkout per job loses it.
- A `db init` or `db update` whose ref cannot be written exits 0. A script that checked the exit code for that reads the warning from the `--json` result's diagnostics.
- `computeRefAdvancementName` in the control API module no longer states the CLI's rule; the CLI commands decide with `refAdvancementDecision` in the CLI's `orm/db/ref-advancement.ts`. The control API's own `dbInit`, `dbUpdate` and `migrate` still write no ref. Removing `computeRefAdvancementName`, `buildRefAdvancementFields`, `NO_REF_ADVANCEMENT` and `RefAdvancementFields` from `@prisma/orm-toolchain/cli/control-api` is left for an API cleanup.

## Alternatives considered

- **Keep `db init` and `db update` advancing `db` in CI.** ADR 218 says advancing a local ref is part of what these commands mean. It is, for the development database, and a run the CLI judges to be a pipeline is not that database. Keeping it would leave pipelines rewriting the tracked ref, the harm ADR 327 removed for `db migrate`, and would give the three commands two rules for one question.
- **Fail on a failed write, as `db sign` does.** That reports a schema change that happened as a failure, and for `db update` with statements invites a retry that cannot succeed. The section above gives the difference from `db sign`.
- **A notice that explains itself**, with a `why` of several sentences and next actions for a development machine. It would be printed on every CI run to help the rare development machine that looks like CI. The error reference entry holds that explanation instead.
- **Store the snapshot only together with a ref.** A run that advances no ref would then leave no record of the contract it applied, and a later `db update --rename` against that database would fail with `MIGRATION.STATEMENT_ORIGIN_UNKNOWN`. Storing it is a decision about the snapshot store, not about the ref, so ADR 240 makes it: an entry is the contract whose questions were last answered at its storage.
