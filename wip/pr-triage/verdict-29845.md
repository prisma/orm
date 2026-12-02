# #29845 fix(internals): fall back to raw stderr when schema engine error has no message

Base `v7`, author `santichausis`, opened 2026-07-30, rebased and signed off 2026-11-20.

**What it changes.** In `packages/internals/src/schemaEngineCommands.ts` it adds `formatSchemaEngineError`. When no parsed log line has a message, the thrown "Schema engine error:" shows the engine's raw stderr instead of nothing. It is used by `canConnectToDatabase`, `createDatabase` and `dropDatabase`. `parseJsonFromStderr` now skips blank lines. Unit tests.

**Safety.** Source and unit tests. Nothing addressed to a reviewer.

**Checks.**
1. Issue #29838 is open, filed by someone else (`NiRuWU`): `migrate deploy` on MariaDB ends with an empty "Schema engine error:".
2. Bug present: `schemaEngineCommands.ts:50` on `v7` drops the first stderr line (`.slice(1)`). When that is the only line, the joined message at lines 98, 135 and 161 is empty.
3. Partly the right fix. It makes the error say something, but it does not fix the MariaDB failure itself. The issue should stay open after merge, so the PR should not say "Closes #29838".
4. Tests: unit tests for the new function and the blank-line case. Not executed; CI never approved.
5. Same mistake elsewhere: `SchemaEngineCLI` (`packages/migrate/src/SchemaEngineCLI.ts:429`) already falls back to the process messages, so it is not affected.

**Must fix before merge: credentials in the error.** `execaCommand` passes the connection string to the engine and redacts it from stderr with `e.stderr.replace(connectionString, '<REDACTED>')` (around line 200). `String.replace` with a string replaces only the first occurrence. Before this change raw stderr never reached the user. Now it does, so a second copy of the URL, for example in a panic message or echoed arguments, would print the password. A JSON-escaped copy of the URL would not match either. Redaction should use `replaceAll` (and cover the JSON form) before raw stderr is shown.

**Verdict: Approve CI and review.** Waiting on us since 2026-11-20. We told the author we would handle anything else, so we add the redaction fix ourselves.

**Next step.** Push a commit to the branch that redacts every copy of the connection string, add a test for it, change "Closes" to "Refs #29838", then approve CI.
