# Review spec for prisma/orm#29845

> **Inferred spec.** Written by the reviewing agent, not the author. Sources: the pull request title and body (https://github.com/prisma/orm/pull/29845), issue #29838, the diff `origin/v7...pull/29845/head` (head `bda9205a8a`, merge base `4c3db4a2cd`), and the v7 source of `packages/internals/src/schemaEngineCommands.ts`. No Linear ticket. Expectations are inferred.

## Intent

When the schema engine's `cli` subcommands (`can-connect-to-database`, `create-database`, `drop-database`) fail, the error the user sees must carry the engine's diagnostic output. Today `prisma migrate deploy` on MariaDB prints `Error: Schema engine error:` and nothing else (issue #29838).

## Functional requirements

- FR1: When no parsed stderr log line has a non-empty message, the thrown error includes the raw stderr.
- FR2: All three call sites (`canConnectToDatabase`, `createDatabase`, `dropDatabase`) use the same formatting.
- FR3: A trailing blank line in stderr does not make the parser throw.

## Non-goals

- Fixing why `migrate deploy` fails on MariaDB 11. The pull request says this may be an engine-side issue.

## Constraints

- Prisma 7 line (`v7`), bug fix only, no API change for users.
- The connection string must stay redacted in anything shown to the user.

## Acceptance criteria

- AC1: A single-line stderr from the engine produces a non-empty error message at each call site.
- AC2: Whitespace-only or empty messages fall back to raw stderr.
- AC3: Messages from multiple log lines are still joined as before.
- AC4: `parseJsonFromStderr` does not throw on a trailing newline.
- AC5: Tests fail without the change.

## Risks

- Security: raw stderr is now printed whole; redaction must cover it.
- The pull request says "Closes #29838" but does not fix the reported migrate failure.
