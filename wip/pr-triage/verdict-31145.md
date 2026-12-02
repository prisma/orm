# #31145 fix(cli): keep {bin} out of migration status --json output

Author: seyiogunjuyigbe. Base: `main`. Opened 2026-11-20, last push 2026-11-23. No reply from the team yet. Merge state: conflicting.

## What it changes

`migration status` stops writing commands into its `summary` text (which reaches `--json` with a literal `{bin}`) and returns them as next actions instead, where the CLI engine substitutes the binary name. Two finding hints drop the `{bin}` prefix.

## Evidence

- **Issue real, open, matching.** #30496 (linked as "Refs"), opened by `wmadden-electric` (team). Its 2026-09-30 comment says the remaining work is `{bin}` inside `--json` result data, naming `migration status --json` `summary`. Open. Matches.
- **Bug in current source.** `packages/1-framework/3-tooling/cli/src/orm/migration/status.ts:257` returns `` `… run \`{bin} db migrate --to …\`` `` as the headline; `status-findings.ts:50,97,98` put `'{bin} …'` in `--json` hints.
- **Right layer.** Yes: moving commands into next actions is one of the two fixes the issue names, and the engine already substitutes `{bin}` there.
- **Test that fails without it.** New cases in `status-summary.test.ts` and `migration-status-json.test.ts` assert the new shape. Not executed; needs CI.
- **Same mistake elsewhere (step 6).** Not complete:
  - `status-findings.ts:33-35` (`unreadableFileFinding`) still copies `action.command`, which carries `{bin}`, into the `--json` `hints`. The PR leaves it.
  - The hints it does change now read `Run 'db sign'`, which is not a runnable command. Better to drop command text from `hints`, as the issue suggests, or keep it consistent with the next actions.
  - The author lists `migration check` `nextActions` and `db verify` `meta.violations[].remediation` as still carrying `{bin}`, and leaves both.
- **Safety.** Only source, tests and a skill reference. Nothing CI runs beyond tests.
- **Mechanics.** DCO passes. CI never approved. Conflicts with `main`: `status.ts` changed since in #31214 (2026-11-26) and #31200 (2026-11-28, which added a `migrationsLeftOut` branch to `buildNoPathSummary`).

## Verdict: Approve CI and review

A fix the team asked for, at the right layer, but partial. Ask for the conflict to be resolved and the remaining `{bin}` sites in `migration status --json` covered (or list the other two commands for a follow-up the issue already tracks).

## Draft reply

Thanks for picking this up, and sorry for the wait. Moving the commands into next actions is the fix we wanted. Three things before we run CI:

1. `main` has moved under `status.ts` (#31214 and #31200, which added a `migrationsLeftOut` case to `buildNoPathSummary`). Could you merge `main` in?
2. `unreadableFileFinding` in `status-findings.ts` still copies each next action's `command` into `hints`, so `{bin}` still reaches `--json` there.
3. The hints you changed now say `Run 'db sign'`, which a user cannot run as written. Since the next actions already carry the commands, could the hints describe the step without a command?

The `migration check` and `db verify` cases you found are welcome here too; if you would rather keep this PR small, say so and we will track them on #30496.
