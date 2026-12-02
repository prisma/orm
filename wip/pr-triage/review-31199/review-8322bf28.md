# Review of commit 8322bf28 (PR #31199, base v7)

The commit answers two CodeRabbit comments: the missing idle-error listener on an external pool, and a percent-encoded `db` key in a socket URL. Reviewed by reading `git show 8322bf28:<path>` against `8322bf28^`, and pg-connection-string 2.14.0 `parse`. pg-connection-string was called on hand-built strings to confirm the behaviour below; no contributor code, tests or builds were run.

## Listener fix: correct

- `attachIdleClientErrorListener` (pg.ts:454-463) adds one listener and returns a function that removes that same listener.
- External pool in `connectToShadowDb` (pg.ts:487-496): one listener per call, attached before `CREATE DATABASE`. It is removed on every exit: on CREATE failure (`conn.dispose()` at pg.ts:500), and on shadow dispose in the innermost `finally` (pg.ts:512), which runs even when `client.end()` or `DROP DATABASE` throws. The release never ends the user's pool, even with `disposeExternalPool`, which is what a shadow connection should do.
- `withDatabase` runs before the listener is attached, so a rewrite error leaks nothing.
- `connect()` behaviour is unchanged.
- The new test (pg.test.ts:790-815) fails on the parent commit (emitting `error` with no listener throws) and would catch a double attach (`onPoolError` called once) or a leak (`listenerCount` 0). The test at pg.test.ts:51 shows `pg.Pool` has no default `error` listener, so the count of 0 is a sound check.

## Encoded db key fix: correct for the `db` key, one narrow regression for other parameters

`URLSearchParams` decodes keys exactly as pg-connection-string does (it uses `URL.searchParams`), so `delete('db')` removes every form pg would read as `db`: `%64b`, `%64%62`, `d%62`, and repeated keys (pg's socket branch reads the first). `%44b` decodes to `Db`, which pg also ignores. Parameter order and values survive the round trip in the normal case. The new test fails on the parent commit.

### F1 (should fix): re-serialising the query changes other parameters when the rest of the URL triggers pg-connection-string's re-encoding

pg.ts:426-429. `params.toString()` re-encodes every value (`=` becomes `%3D`, `/` becomes `%2F`, `,` becomes `%2C`, space becomes `+`). pg-connection-string runs `encodeURI` over the whole string when it contains a space or a malformed `%` anywhere, then restores only `%25` followed by two digits. `%3D`, `%2F` and `%2C` contain a letter, so they become literal text. The base (socket path, credentials) and fragment are kept verbatim, so a space or raw `%` there still triggers this on the rewritten string.

Scenario, confirmed with pg-connection-string 2.14.0:

- Main: `socket:/var/run/my pg?options=-c search_path=app&db=maindb` gives options `-c search_path=app`.
- Shadow after this commit: `socket:/var/run/my pg?options=-c+search_path%3Dapp&db=prisma_migrate_shadow_db_…` gives options `-c search_path%3Dapp`, which Postgres rejects at startup.
- Same with credentials holding a raw `%`: `socket://u:50%off@/var/run/postgresql?options=-c search_path=app&db=maindb`.

The parent commit kept other parameters verbatim and did not have this problem. It is rare (needs a space or raw `%` outside the query plus a value with such characters), but the fix is small and keeps exact semantics: keep each parameter's text verbatim and drop only those whose decoded key is `db`, for example `query.split('&').filter((param) => new URLSearchParams(param).keys().next().value !== 'db')`, then append `db=${encodeURIComponent(database)}`. Add a test for the space-in-path case asserting `connectionParameters.options`.

### F2 (nit): tests cover only one encoding

pg.test.ts:620-625 covers `%64b`. A test with `?db=a&db=b` and `?%64%62=a&application_name=x` would pin repeated keys, the fully encoded key and preservation of another parameter.

### F3 (nit): no test that the listener is removed when `CREATE DATABASE` fails on an external pool

pg.ts:497-501. The code is right (`conn.dispose()` removes it), but a regression that skipped the dispose in that branch would pass every test.

## Verdict

Both review comments are fixed. F1 is a narrow regression introduced by the switch to `URLSearchParams`; worth fixing before merge. F2 and F3 are test gaps.
