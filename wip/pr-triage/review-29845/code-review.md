# Code review: prisma/orm#29845

Range: `origin/v7...pull/29845/head` (`4c3db4a2cd...bda9205a8a`). Line numbers below are on `origin/v7` unless marked "PR".

## Summary

The change stops `Schema engine error:` from being printed with nothing after it, by falling back to raw stderr. It is a real improvement and safe, but its explanation of the cause is probably wrong, its tests do not cover the call sites, and it would auto-close an issue it does not fix.

## What looks solid

- One helper used at all three call sites; no duplicated logic.
- The happy paths are unchanged: errors with `error_code` still return or throw as before (PR `:106-110`, `:147-148`).
- The contributor handled both CodeRabbit findings with regression tests and gave a sound reason for leaving the test file where it was.
- DCO passes on all commits.

## Findings

### Must fix before merge

**F01. "Closes #29838" closes the user's bug without fixing it.** Location: pull request body. The issue is that `migrate deploy` fails on MariaDB 11. This PR only makes the error readable, and its body says the failure "may be a separate, engine-side issue". Suggestion: change to "Refs #29838" so the issue stays open until the failure itself is understood.

### Should fix

**F02. The fallback likely shows the banner, not the cause; add the exit code or signal.** Location: PR `schemaEngineCommands.ts:70-80`. The first stderr line is normally the INFO banner `Starting schema engine CLI` (v7 `schemaEngineCommands.ts:17-21`; `DbDrop.test.ts:78-85` depends on the ERROR line being second). A one-line stderr therefore most likely means the engine printed its banner and exited without an ERROR line, so the raw stderr is that banner. The JSDoc says the dropped line is "the only line with real information", which is probably false. Suggestion: include `e.exitCode` and `e.signal` in the fallback, and reword the JSDoc. Do not use `e.shortMessage` or `e.command`: they contain the `--datasource` argument with the connection string, and `execaCommand` only redacts `message`, `stdout` and `stderr` (v7 `:196-204`).

**F03. No test covers the user-visible behaviour.** Location: PR test file `:40-79`. The tests call the helper directly. If someone reverted the call-site change (PR `:112`, `:150`, `:176`), every new test would still pass. Suggestion: one test that calls `canConnectToDatabase(url, cwd, schemaEnginePath)` (v7 `:68-72`) with a small fixture script that writes one line to stderr and exits 1, and asserts the thrown message is not just `Schema engine error:\n`. No database is needed.

**F04. Raw stderr widens what can leak; redaction replaces only the first match.** Location: v7 `schemaEngineCommands.ts:202-204`. `e.stderr.replace(connectionString, '<REDACTED>')` with a string pattern replaces one occurrence only. Before this PR only `fields.message` values were printed; now whole stderr lines, including every field of the banner line, can be. Suggestion: `replaceAll` for `message`, `stdout` and `stderr`. Low likelihood, cheap fix.

**F05. Non-JSON lines still hide the stderr.** Location: v7 `schemaEngineCommands.ts:54-62`. Any non-JSON line after the first throws `Could not parse schema engine response: SyntaxError…`, so the fallback never runs. A panic message or backtrace (`RUST_BACKTRACE=1`, `:188`) is the likely trigger. This is the same defect class as the PR: engine output we cannot read becomes an error that hides it. Suggestion: on a parse failure, keep the line as text or fall back to the raw stderr.

### Nits

**F06.** The blank-line filter (PR `:54`) and its test fix a case that cannot reach this code: execa 8.0.1 (`packages/internals/package.json:38`) strips the final newline by default. Harmless; the comment should not claim it is a production path.

**F07.** `dropDatabase` passes `String(e.stderr)` (PR `:176`) while the others pass `e.stderr`. Pick one.

## Deferred (out of scope)

- `dropDatabase` on exit code 0 without the success text throws `JSON.stringify(result)` (v7 `:155`), which includes the unredacted command line. Pre-existing, unrelated path; worth its own fix.
- The MariaDB failure itself (issue #29838).

## Already addressed

| Finding | Fixed in |
| --- | --- |
| CodeRabbit: trailing newline made `JSON.parse('')` throw | `a1a0fc2ab5` |
| CodeRabbit: whitespace-only messages not treated as empty | `304b2145ad` |
| CodeRabbit: JSDoc on the helper | `a1a0fc2ab5` |

## Acceptance-criteria verification

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1: one-line stderr gives a non-empty error at each call site | **WEAK** | Code does it at PR `:112`, `:150`, `:176`. Tests only assert the helper (`formatSchemaEngineError([], …)`), not the call sites (F03). |
| AC2: empty or whitespace messages fall back | **PASS** | PR `:78`; tests `[log('')]` and `[log('   ')]` assert `'raw stderr'`. |
| AC3: multiple messages still joined | **PASS** | Test asserts `'first\nsecond'`. |
| AC4: trailing newline does not throw | **PASS** | Test `parseJsonFromStderr('real error\n')` equals `[]`; on v7 logic this throws. Path unreachable via execa (F06). |
| AC5: tests fail without the change | **WEAK** | They fail on v7 because the helper and export do not exist. Only the trailing-newline test pins old behaviour. None pins the user-visible message. |

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 3 | AC2, AC3, AC4 |
| WEAK | 2 | AC1, AC5 |

## Notes

- CI test jobs on the PR have not run (no conclusion on any test job); only DCO and job detection have passed.
- The CodeRabbit reviews contain "Prompt for AI agents" blocks addressed to agents. They are the bot's standard output, not malicious, and were treated as data.
