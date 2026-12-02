# System-design review: prisma/orm#30581

Range: `origin/v7...9bcb058999`. One file: `packages/client/src/runtime/core/engines/client/ClientEngine.ts`.

## Problem and where the fault lies

The plan cache (`query-plan-cache.ts:6-91` on v7) holds up to `maxSize` entries per map (default 1000, line 11) and evicts by count only. Its key is the JSON of the parameterized query or batch (`ClientEngine.ts:486`, `:562`).

The parameterizer keeps arrays of input objects as arrays, one parameterized object per element (`client-engine-runtime/src/parameterization/parameterize.ts:306-309`, the `ListObject` branch). So `createMany({ data: rows })` gives a different key for each row count, and the compiled plan grows with the row count. This is not a wrong cache hit: keys differ, so no plan is reused for the wrong input. It is a memory problem: up to 1000 entries, each sized by the row count.

The single path already excludes these two actions (`ClientEngine.ts:490-493`). The batch path does not (`:566-567`). The PR closes that asymmetry.

## Is skipping the cache the right size of fix?

Yes, for v7. The deeper causes are the count-only eviction and the per-element keys for object lists. Fixing either is a design change to the cache or the parameterizer, larger than a bug fix on a maintenance line. The PR applies an existing, deliberate rule consistently. The body notes related PRs (#29774, #29784, #29785) that bound the batch cache by count, which do not help here.

## Shape and naming

`isCacheableQuery(query)` sits beside `isRawQuery` (`:788`). The name overclaims a little: raw queries are also not cacheable in a batch, but `isCacheableQuery` returns true for them. The batch condition reads `!queries.some(isRawQuery) && queries.every(isCacheableQuery)`, so the full rule is split across two helpers. Folding raw into the helper is not correct for the single path, where raw queries never reach the cache check (`:482-483`), so the split is defensible.

## Missed cases (same class, both paths)

Any query whose arguments hold a variable-length array of objects has the same key growth: a nested `createMany` or `create: [...]` inside `create`/`update`/`upsert`, `connect: [...]`, `OR: [...]` with a varying number of branches. Neither path excludes these. Out of scope for this PR; it matches the single path's rule exactly.

## Test strategy

The property to prove is "a batch containing createMany adds no batch cache entry". The PR adds no test. v7 has a precedent for a cache-eligibility change with a functional test (#31025, `5ecbc765d3`).
