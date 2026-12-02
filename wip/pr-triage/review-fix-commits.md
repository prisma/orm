# Review of the three follow-up commits

Reviewed by reading only (no install, build, typecheck or tests run). CI read with `gh pr checks` on 2026-12-01. On all three heads the only failed check is `Benchmark`, which fails with CodSpeed's "Unsupported system" before any benchmark runs; it is an infrastructure fault unrelated to the changes.

## #29845, commit `03e767cefa`: fit to merge

What the earlier review asked, and what the commit does:

| Finding | Status |
| --- | --- |
| F01 "Closes #29838" | Fixed in the description: now "Refs #29838". |
| F02 exit code or signal in the fallback, correct the JSDoc | Fixed. `schemaEngineCommands.ts:83-84` reports `signal X` or `exit code N` plus raw stderr. JSDoc at `:70-74` now says the dropped line is normally the INFO banner. |
| F03 test through a call site | Fixed. `schemaEngineCommands.test.ts:115-123` runs `canConnectToDatabase` against a script. |
| F04 `replaceAll` | Fixed at `:217`, `:220`, `:223`. |
| F07 one argument form | Fixed: all three call sites (`:117`, `:155`, `:181`) pass `e`. |
| F05 non-JSON lines hide stderr | Not addressed. Pre-existing on `v7`, not introduced by this pull request. Acceptable to leave. |
| F06 comment on the blank-line filter | `:54` no longer claims a production path. Fine. |

Checks asked for:

- Expected message, character for character. The script writes `Starting schema engine CLI\n` to stderr and exits 1. execa 8.0.1 strips the final newline, so `e.stderr` is `Starting schema engine CLI`. `parseJsonFromStderr` drops that one line, so `logs` is `[]` and `error` is undefined; `canConnectToDatabase` throws at `:117`. execa sets `exitCode` 1 and `signal` undefined (it turns `null` into `undefined`), so the text is `Schema engine error:\nThe schema engine stopped with exit code 1 and logged no error message. Its stderr was:\nStarting schema engine CLI`. This equals the expected string at test `:121`. `toThrow(string)` checks for a substring, and here the strings are equal anyway. The internals test jobs on this head pass, which agrees.
- Script executable as invoked. `execaCommand` (`:202-212`) spawns `schemaEnginePath` directly, without a shell, with arguments `--datasource … cli can-connect-to-database`. The file is written with mode `0o755` (under the usual 022 umask it stays executable) and starts with `#!/bin/sh`, so Linux and macOS run it and ignore the extra arguments. The test is skipped on Windows (`testIf(process.platform !== 'win32')`, helper defined at `:24`), which is right: Windows cannot run a shebang script, and replacing it with `node` would break on the `--datasource` argument.
- The test can fail. On the contributor's previous head the message was `Schema engine error:\nStarting schema engine CLI`; on `v7` it was `Schema engine error:\n`. Neither contains the expected text.
- Types. `Pick<ExecaError, 'stderr' | 'exitCode' | 'signal'>` matches execa 8 (`exitCode: number`, `signal?: string`, `stderr: string`). The test fixture `{ signal: undefined }` compiles because the repository does not turn on `exactOptionalPropertyTypes`. `replaceAll` is in the `ES2022` lib the repository uses.
- Secrets. The new message uses only `stderr`, `exitCode` and `signal`; it never reads `command`, `escapedCommand` or `shortMessage`, which hold the unredacted `--datasource` argument.
- Scope: stays within finishing the contributor's change.

Nits, not blockers:

- If execa ever reports stderr with neither an exit code nor a signal, the text says `exit code undefined` (`:83`). Rare (for example a cancelled or buffer-overflow run).
- Redaction matches the connection string as written. If the engine writes it inside a JSON string, characters JSON escapes (`"`, `\`) make the match fail. Pre-existing for `message` too; now more stderr is shown, so it is slightly more visible. Low likelihood.

## #29956, commit `e7829cdfdf`: fit to merge

- `git diff origin/v7 refs/review/c-29956 -- packages/adapter-pg/src/pg.ts` shows only the new `isPgPoolLike` function (`pg.ts:31-45`) and the one-line replacement of `instanceof pg.Pool` at `:350`. `type StdClient = pg.Pool`, `underlyingDriver(): pg.Pool` (`:335`), the constructor parameter `pg.Pool | pg.PoolConfig | string` (`:347`) and `externalPool: pg.Pool | null` are as on `v7`. F01 is fixed.
- `pg.test.ts` is identical to `v7` again (no diff), so the casts the narrowed type needed are gone.
- Types: the guard is `poolOrConfig is pg.Pool`, so the true branch narrows to `pg.Pool` and the false branches to `string` and `pg.PoolConfig`, as the `instanceof` check did. The new test file casts its stand-in pools with `as unknown as pg.Pool`, which compiles. The config-like object is still accepted as `pg.PoolConfig` (it shares `host` and `port`, and `options` is a string).
- Tests: the two "accepts a compatible pool" tests still fail on `v7` (the object fails `instanceof`, a new pool is created, `toBe(pool)` fails). The new `expect(pool).not.toBeInstanceOf(pg.Pool)` makes the premise explicit. No test opens a database connection; the config test creates a lazy `pg.Pool` and ends it.
- F04 (long comments) also addressed. F02 and F03 were optional nits; F03 is moot.
- Scope: stays within finishing the contributor's change.

## #31017, commit `851a47127e`: fit to merge

- The new test (`tests.ts:734-743`) is the array-form twin of the existing callback test (`:719-732`), as F01 asked.
- It can fail. On `v7` the nested array call runs as its own batch and commits, the outer callback resolves, and `rejects.toThrow` fails. If the new MongoDB check at `getPrismaClient.ts:832-837` were removed, the array would go into `_withInteractiveTransaction` instead of throwing this message; the callback-form check at `:997-1003` does not cover the array path.
- It is correct. `tx.user.create(...)` inside the array is a lazy Prisma promise, so building the array runs nothing, and the never-awaited promise cannot cause an unhandled rejection. `_nestedTransactionWithArray` throws synchronously; inside the `async` callback that becomes a rejection of the outer transaction, which rolls back `user_1`, so `findMany` returning 0 rows matches the existing twin.
- `testIf`, `Providers` and `(tx as any)` follow the existing test's pattern. The test runs only for MongoDB.
- F02 and F04 (description) are now addressed in the pull request description: it lists the three behaviour changes and the four tests. F03 (a promise listed twice runs once) is still unmentioned; it is a rare nit.
- Scope: test only.
- CI: one Wasm Edge libsql job still pending at reading time; everything else except the Benchmark infrastructure failure passes.
