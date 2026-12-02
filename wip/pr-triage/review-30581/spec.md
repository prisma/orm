# Review spec for prisma/orm#30581 (inferred)

> Constructed by the reviewer (orchestrator role). Inferred from: the PR title and body, the commit message of c2986c1e81, and the diff. No in-repo spec, no linked ticket.

Range reviewed: `origin/v7...9bcb058999` (origin/v7 = 7b02b628c4; branch contains it).

## Intent

A batch (`$transaction([...])` array) that contains `createMany` or `createManyAndReturn` must not be stored in the batch query plan cache, the same rule the single-query path already applies.

## Functional requirements

- FR1: single-query path behaviour is unchanged (same exclusion of createMany/createManyAndReturn).
- FR2: batch path skips cache read and write when any query is createMany/createManyAndReturn.
- FR3: v7's existing rule (batch with a raw query is not cached) still holds.

## Non-goals

- Bounding the cache by memory size. Changing parameterization of object lists. Nested createMany inside create/update.

## Acceptance criteria

- AC1: batch with createMany produces no batch cache entry.
- AC2: batch without createMany or raw queries is still cached.
- AC3: batch with a raw query is still not cached.
- AC4: a test proves AC1.

## Risks

- Performance: such batches now compile on every call (body measures 17 ms to 46 ms at 2,000 rows).
