# System-design review: PR #31199 (base v7)

Range: `origin/v7...refs/review/pr-31199` (head 0ee90422f6). Spec: `spec.md` (inferred).

## Problem and fit
On v7, `connectToShadowDb` builds the shadow pool with `{ ...this.config, database }` (packages/adapter-pg/src/pg.ts:433). `pg` merges the parsed connection string over the config object (`Object.assign({}, config, parse(config.connectionString))`, pg/lib/connection-parameters.js:59-60), so the URL's database wins. If the URL names no database, `parse` returns `database: null`, which also overrides the shadow name. Built from a string (pg.ts:396-398) or a pool whose options carry a connection string (pg.ts:393-395), the "shadow" pool is the main database. Anything a migration tool resets there would hit the main database. The bug is real; the fix addresses the cause (the merge order) by rewriting the connection string, which is the right place.

The fix stays inside the adapter that owns pg config. No public surface: `withDatabase` is exported from `pg.ts` but `index.ts` re-exports only `PrismaPgAdapterFactory as PrismaPg`.

The disposal reorder (pool `end()` before `DROP DATABASE`) is a required consequence: now that the pool really connects to the shadow database, Postgres would refuse to drop it while idle connections remain.

## Design concerns
- The helper re-implements part of `pg-connection-string`'s grammar (bare socket path, `socket:` URLs, URLs) with WHATWG `URL`, which is stricter than `pg`'s parser (it does not retry with a dummy host). Two parsers for one format will drift. An alternative that avoids the drift: parse with `pg-connection-string` (already a `pg` dependency) into fields, drop `connectionString`, set `database`. That changes precedence for other fields, so it needs its own care; the URL rewrite is acceptable if the gap below is closed.
- Validation happens after `CREATE DATABASE` (pg.ts:461 vs 463 at head). Config derivation should come first so failure creates nothing.

## Sibling adapters
`adapter-neon` and `adapter-ppg` have no `connectToShadowDb` on v7 (grep of `origin/v7`). Nothing to fix there.

## Fit with today's v7 changes
Constructor `PrismaPgAdapter(client, pgOptions, release)` is unchanged (pg.ts:305-311); the query lock (`serializeQueries = false` for pools) and the transaction discard change do not touch this path. The merge is clean and consistent.

## Test strategy
Helper tests are good, but nothing proves `connectToShadowDb` uses the helper with a connection string. See code-review F02.
