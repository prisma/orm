# #31162 fix(sql-orm-client): make include chains type-check in linear time

Author: SiKreuz. Base: `main`. Opened 2026-11-21. No reply from the team yet.

## What it changes

`Including<C, Added>` was `C & HasRow<CollectionRowOf<C> & Added>`, so each `.include()` re-embedded the whole previous row and type-check time grew about 4x per include. It becomes `C & HasRow<Added>`; the row still comes out as the intersection, because `HasRow` is a branded property and intersecting two of them intersects their row types.

## Evidence

- **Issue real, open, matching.** #31161, filed by the same author 2026-11-21, open, with timings (14 includes: 15 s).
- **Bug in current source.** `packages/3-extensions/sql-orm-client/src/collection-types.ts:54`. `CollectionRowOf` (line 75) reads `C[typeof RowType]`, which for `HasRow<A> & HasRow<B>` is `A & B`, so the row is unchanged.
- **Right layer.** Yes, the type itself.
- **Test that fails without it.** `include-chain-length.types.test-d.ts` checks a 16-include chain has the same row as a 6-include one and keeps the collection class. It pins correctness; the speed claim is only in the PR body. Not executed; needs CI.
- **Same mistake elsewhere.** The author checked the write terminals (`Self & HasRow<CollectionRowOf<this>>` at `collection.ts:2396,2466,2550,2584`, built once per call) and the Mongo ORM. Agreed.
- **Missing.** `packages/9-public/@prisma/orm-family-sql/api.txt:4334` records the old definition of `Including`, so `pnpm api:check` will fail until it is regenerated. ADR 265 quotes the old definition at line 52; worth updating the declaration block so the doc matches the code (doc-maintenance rule).
- **Safety.** One type change and one type test.
- **Direction.** A fix; ADR 265 (a collection keeps its class through the chain) still holds, and the test pins it.

## Verdict: Approve CI and review

Small, correct as far as reading can tell, with a clear cause. Needs the `api.txt` line regenerated; an agent can push that.

## Draft reply

Thank you, this is a lovely find, and the timings make the case clearly. One thing CI will trip on: `packages/9-public/@prisma/orm-family-sql/api.txt` records the public type of `Including`, so it needs regenerating (`pnpm api:update` after a build). We can push that for you if you prefer. We will also update the declaration quoted in ADR 265 so it matches.
