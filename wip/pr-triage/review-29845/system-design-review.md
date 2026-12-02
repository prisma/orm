# System-design review: prisma/orm#29845

Range: `origin/v7...pull/29845/head` (`4c3db4a2cd...bda9205a8a`). Two files: `packages/internals/src/schemaEngineCommands.ts`, its test file. No `.drive/CODE-REVIEW.md` exists on v7.

## What changes

A new exported helper `formatSchemaEngineError(logs, stderr)` builds the text after `Schema engine error:`. It joins the non-blank `fields.message` values of the parsed log lines, and when there are none it returns the raw stderr. `parseJsonFromStderr` is now exported and drops blank lines.

## Is the bug real on v7

Yes. On v7, `parseJsonFromStderr` drops the first stderr line unconditionally (`schemaEngineCommands.ts:51`). With a one-line stderr, `logs` is `[]`, and the fallback at `:97` (`canConnectToDatabase`), `:135` (`createDatabase`) and `:161` (`dropDatabase`) yields `Schema engine error:\n` with nothing after it. `migrate deploy` reaches this path: `MigrateDeploy.ts:113` calls `ensureDatabaseExists`, which calls `canConnectToDatabase` (`ensureDatabaseExists.ts:138`). That matches the issue's output, which stops right after the `Datasource` line.

## Does it fix the cause

It fixes the cause of the *empty message*, not the cause of the *failed deploy*. The root of the empty message is the blind `.slice(1)` combined with a formatter that only reads `fields.message`. The PR's fallback is the right place for the fix: it lives in the one module that owns engine stderr parsing, and all three call sites share it.

The pull request's explanation of the cause is probably wrong, though. The first stderr line is normally the engine's INFO banner, `Starting schema engine CLI` (documented at `schemaEngineCommands.ts:17-21`). `DbDrop.test.ts:78-85` relies on the ERROR line coming second. So a one-line stderr most likely means the engine printed its banner and exited non-zero without the ERROR line its contract promises (`schemaEngineCommands.ts:10`). In that case the fallback shows the banner JSON, which does not explain the failure. The exit code or signal would. See code-review F02.

## Boundaries and naming

- The helper stays inside `@prisma/internals`; it is not re-exported from `packages/internals/src/index.ts`, so no public surface grows. Good.
- `formatSchemaEngineError` names what it does. No typology concerns.
- `parseJsonFromStderr` is exported only so a test can call it. Acceptable on v7, which has no rule against it, but worth noting.

## The class of defect

The real class is "an engine failure whose stderr we cannot interpret produces an error that hides the stderr". The PR fixes one instance (no usable message). A second instance remains: any non-JSON line after the first makes `parseJsonFromStderr` throw `Could not parse schema engine response: SyntaxError…` (`:56-61`), discarding the stderr. A Rust panic printed by the default panic hook, or a backtrace (the engine runs with `RUST_BACKTRACE=1`, `:188`), would hit it. See code-review F05.

## Test strategy

The tests exercise the helper in isolation. The property users need, "a failed engine call never produces an empty error", is never asserted at the call sites. `canConnectToDatabase` accepts a `schemaEnginePath` (`:71`), so a test can point it at a small script that writes one line to stderr and exits 1. See code-review F03.

## Issue linkage

"Closes #29838" would close the user's issue on merge while their `migrate deploy` still fails. The PR itself says the MariaDB failure may be separate. It should say "Refs #29838".
