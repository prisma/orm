# System-design review: prisma/orm#30486

Range: `origin/main` 7703944428 `...` 3f4a4a9397 (branch is level with main). Read: ADR 265 in full, ADR index and steering list, `docs/reference/model-and-result-types.md`, `skills/prisma-8/references/queries-postgres.md`, the sql-orm-client sources around include refinement, fragments and contributed methods. No `.drive/CODE-REVIEW.md` exists.

## What changes in the system

A new type-state fact, `HasPaging` / `Paged<C>`, set by `limit`, `offset` and `cursor`, and by `client.fragment` bodies that page. The refined to-one include type (`RefinedIncludeRelationValue`, `packages/3-extensions/sql-orm-client/src/collection-internal-types.ts` 128–159 on the branch) now reads the refinement's facts: `hasWhere` or `hasPaging` keeps `| null`; anything else follows the relation like a plain include. Before, every refined to-one include was `| null` (main, same file 141–151).

## Is the problem real, and is this the cause?

Yes. On main, `RefinedIncludeRelationValue` returns `IncludedRow | null` for every to-one refinement, with no look at what the refinement did (main `collection-internal-types.ts` 141–151), and main's own test pins `reviewer: { id: number } | null` for a select-only refinement (main `test/model-types.test-d.ts` 294–296). The change fixes the type rule itself, which is the cause.

## Fit with ADR 265 (the main design finding)

ADR 265 builds the facts on one property: a fact only goes from "not known" to "known true", a flag that is not established is `boolean` ("not known"), and therefore "losing a fact refuses more calls, never fewer" and "conditionals are sound" (ADR 265, sections on the type state, conditionals and the class-body limit). Every existing consumer of a fact uses it as permission (writes need `hasWhere`, `cursor` needs `hasOrderBy`), so a lost fact only makes the types stricter.

This pull request is the first consumer that reads a missing fact as evidence of absence: "no `hasWhere` in the type" becomes "the refinement cannot drop the row", and the result is non-null. A lost fact now makes the type looser than the runtime. The design cannot express "known not filtered", because the child collection starts with `hasWhere: boolean` and `where` intersects it with `true`; so the unsound cases cannot be fixed inside this approach. Known cases where the type is non-null and the runtime can return `null`:

1. A conditional refinement, `(r) => cond ? r.where(...) : r`. The union reduces to the unfiltered type. The pull request pins this with a test (branch `test/model-types.test-d.ts` 269–279).
2. A contributed collection method that filters but declares `filters: false`. The repository's own pgvector method does this: `<field>_nearest(vector, maxDistance)` declares `filters: false` and adds a `where` when `maxDistance` is given (`packages/3-extensions/pgvector/src/core/nearest-collection-method.ts` 33–38, 69–84). `using` is available on the refinement collection, because `IncludeRefinementCollection` does not omit it.
3. Any helper the user annotates without the fact, such as `(c: C): C => c.where(...)` or `QueryFragment<C, C>`.

Main was sound but over-strict (the contributor reports 486 false errors). The branch is precise in the common case and unsound in the cases above. This is a deliberate reversal of the ADR 265 soundness property for one consumer; the maintainer comment of 2026-11-18 agreed the approach, but did not discuss these cases. It needs that trade-off accepted knowingly, and the reference doc should name the cases.

## Naming and typology

`HasPaging` / `Paged<C>` follow the existing triple (`hasWhere` / `HasWhere` / `Filtered<C>`) exactly: flag, interface, alias. "Paging" covers `limit`, `offset` and `cursor`; `cursor` is keyset paging, so the name is accurate. No qualifier prefix, no clash with an existing type. Placement in `collection-types.ts` next to the other facts is right. Discriminator completeness: the facts that can drop a row are filter (`where`, `variant`, `whereUnique` is not available in refinements) and paging; `distinct`, `distinctOn`, `select`, `orderBy`, nested `include` cannot drop the only child row, and locks throw inside a refinement (main `collection.ts` 2641–2647). So the two facts cover the built-in methods.

`FragmentFacts.hasPaging` is optional where `hasWhere` and `hasOrderBy` are required (branch `src/fragments.ts` 108–112). The asymmetry exists to avoid touching every facts literal; it reads as an afterthought. Minor.

## Documents that now disagree with the code

- ADR 265's method table says `limit`, `offset`, `distinct`, `distinctOn`, `cursor` return `Self` and add "nothing", and its list of public names lacks `Paged` and `HasPaging`. The maintainer asked that ADR 265 not be edited in place; then a short amending ADR (or a maintainer follow-up) should record the new fact and the soundness trade-off.
- `with()`'s doc comment still says the result is the type "plus the filter and order the fragment's body established" (branch `src/collection.ts` 592).
- The user skill teaches the facts as `Filtered` and `Ordered` only (`skills/prisma-8/references/queries-postgres.md` 406). The pull request says no skill describes the rule; this one describes the vocabulary the change extends.

## Test strategy at the architectural level

The property to prove is "nullable exactly when the refinement's type records a filter or paging". Tests cover select-only, orderBy-only, each paging method, a paging fragment and an ordering fragment, and the known conditional limit. Missing: a fact that survives a later method (`r.offset(1).select('id')`, `r.where(...).select('id')`), since `select` rebuilds the collection type from an inferred state.

## Out of scope for this pass

Whether 486 false errors justify accepting the unsoundness is a product decision. Routed to the maintainer.
