# System-design review: prisma/orm#31129

Range: `origin/v7...refs/review/pr-31129` (head 1103af9; contributor commit 11ec0b9 plus a clean merge of `v7`). Spec: `spec.md` (inferred).

## What problem is solved

On `v7`, `PrismaLibSqlAdapter` has no `getConnectionInfo` (`packages/adapter-libsql/src/libsql.ts:146-194` on `origin/v7`). `LocalExecutor` therefore passes `connectionInfo: undefined` to the interpreter (`packages/client/src/runtime/core/engines/client/LocalExecutor.ts:35-41`), and `QueryInterpreter.#maxChunkSize` falls back to 999 for `sqlite` (`packages/client-engine-runtime/src/interpreter/query-interpreter.ts:564-584`). `renderQuery` raises P2029 for any statement that is not chunkable and has more than 999 arguments (`packages/client-engine-runtime/src/interpreter/render-query.ts:30-35`). libSQL's bundled SQLite allows 32766. The bug is real.

The change adds one guarantee: the libSQL adapter reports the bind limit its database was built with, or nothing when it cannot find out.

## Subsystem fit

The concept already exists: `ConnectionInfo.maxBindValues` (`packages/driver-adapter-utils/src/types.ts:199`), used by D1, MSSQL, PPG and, since #30867, better-sqlite3 (`packages/adapter-better-sqlite3/src/better-sqlite3.ts:182-195, 276-286`). The PR introduces no new concept, name or layer. The value is owned by the adapter, which is the component that knows the database. Dependency direction is unchanged.

The one structural difference from better-sqlite3: the libSQL client is async, so the read moves from the adapter constructor into the factory (`libsql.ts:223-235` on the PR head) and the value is passed in as a third constructor argument. That is the right place; the constructor cannot await.

## Naming and typology

- `readMaxBindValues` duplicates the better-sqlite3 helper's name and parsing. Two copies of ten lines across two adapter packages is acceptable; `driver-adapter-utils` would be a home for a shared parser, but that is a refactor outside this PR.
- The functional test folder is named `libsql-max-bind-values`, but its matrix is all SQLite adapters (libsql and better-sqlite3; D1 skipped). The name describes the trigger, not what the suite checks. A name such as `sqlite-max-bind-values` reads correctly cold. Nit.

## Boundary concern: one limit for several transports

libSQL is three transports behind one factory: a local file (native libsql), a remote server over HTTP or WebSocket (`libsql-web.ts`, or `libsql:`/`https:` URLs in `libsql-node.ts`), and an embedded replica (local file, writes forwarded to the primary). The PR applies one rule to all three: whatever `PRAGMA compile_options` returns is the limit. That is exact for a local file and the in-memory shadow database. For a remote server, the pragma reports the server's compile-time ceiling, not a runtime `sqlite3_limit` setting and not any request-size limit of the server or of Turso's hosted service. For an embedded replica, it reports the local build, while writes run on the primary. The fallback for a refused pragma is safe; a server that answers with a number it does not honour is not, because queries the interpreter used to split into 999-argument chunks would now go out as one statement. The PR says this was not tested against a remote server, and CI only runs `js_libsql` against a local file (`packages/client/tests/functional/_utils/setupTestSuiteEnv.ts:479`).

## Test strategy at the architectural level

The property to prove is "reported limit = enforced limit" per transport. The unit test proves it for local in-memory (`libsql.test.ts:224-239`), both connect paths, by running a query at the limit and at limit+1. That is a strong test. Nothing proves it for remote. The functional test proves the user-visible P2029 symptom is gone.

## Out of scope, routed

Failure modes, latency of the extra round trip, test vacuity: see `code-review.md`.
