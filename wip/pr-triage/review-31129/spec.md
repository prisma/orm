# Review spec for prisma/orm#31129 (inferred)

> Constructed by the reviewer (orchestrator role). Sources: the PR title and body, commit 11ec0b9 message, the precedent PR #30867 (commit 599f05f73a on `v7`), and the diff `origin/v7...refs/review/pr-31129` (head 1103af9, a clean merge of `v7`). No linked issue or in-repo spec. Expectations are inferred.

## Intent

`@prisma/adapter-libsql` should report the database's real bind-parameter limit through `getConnectionInfo().maxBindValues`, so the query interpreter stops using its SQLite fallback of 999 and does not raise P2029 for queries it cannot split that the database would run.

## Functional requirements

1. The adapter returned by `connect()` and `connectToShadowDb()` implements `getConnectionInfo()`.
2. `maxBindValues` equals the limit the database enforces, read from `PRAGMA compile_options` (`MAX_VARIABLE_NUMBER=`).
3. When the limit cannot be read (option missing, pragma refused), `maxBindValues` is `undefined`, and behaviour is unchanged from today (999 fallback).
4. `supportsRelationJoins` is `false`, matching what `LocalExecutor` assumes for adapters without `getConnectionInfo`.

## Non-goals

Changing the interpreter's chunking, the provider defaults, or other adapters.

## Constraints

Same shape as #30867 for better-sqlite3. The libSQL client is async, so the read happens in the factory. Must not break remote (Turso / sqld over HTTP or WebSocket) or embedded-replica setups.

## Acceptance criteria

- AC1: both connect paths report a limit above 999 for a local libSQL database, and that limit is the one the database enforces.
- AC2: when the option is missing or the pragma fails, `maxBindValues` is `undefined`.
- AC3: `supportsRelationJoins` is `false`.
- AC4: the P2029 repro (nested `include` with `orderBy` over 1,000 parents) succeeds on `js_libsql`.
- AC5: no regression for remote or embedded-replica connections.

## Risks

Remote servers that report a compile-time limit they do not honour at runtime or over the wire; an extra round trip on every connect for remote clients.
