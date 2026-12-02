# Review spec for prisma/orm#30486 (inferred)

> **Inferred spec.** Written by the reviewing agent (orchestrator role), not by the author. Sources: the pull request title and body, the maintainer comment of 2026-11-18 on the pull request, ADR 265 (`docs/architecture docs/adrs/ADR 265 - A collection keeps its class through the chain.md`), `docs/reference/model-and-result-types.md`, and the diff. Review range: `origin/main` (7703944428) `...` pull request head 3f4a4a9397.

## Intent

Since rc.10 every refined to-one include is typed `| null`, even when the refinement cannot drop the row (for example `include('reviewer', (r) => r.select('id'))` on a required relation). Restore the relation's own nullability for refinements that cannot drop the row, and keep `| null` for refinements that can (`where`, `variant`, `limit`, `offset`, `cursor`).

## Functional requirements

- FR1: A refinement whose type records a filter (`hasWhere`) or paging keeps `| null` on a to-one include.
- FR2: A refinement that only selects, orders or nests includes follows the relation's nullability, as a plain include does.
- FR3: `limit`, `offset` and `cursor` record paging in the type state as a fact `HasPaging`, written `Paged<C>`, beside `Filtered` and `Ordered`.
- FR4: A fragment made with the client's `fragment` method records paging from its body, so `r.with(fragment)` keeps `| null` when the body pages.
- FR5: The updated rule is in `docs/reference/model-and-result-types.md`; ADR 265 is not edited (maintainer request).

## Non-goals

- Runtime behaviour does not change. Mongo client is unchanged.

## Constraints

- No code that compiled against rc.10+ breaks (maintainer: no upgrade note expected if the coverage check agrees).
- ADR 265: facts are intersections that only go from not known to known; "losing a fact refuses more calls, never fewer".

## Acceptance criteria

- AC1: select-only refinement on a required to-one include is non-null.
- AC2: orderBy-only refinement on a required to-one include is non-null.
- AC3: `where` / `variant` refinements stay nullable.
- AC4: `limit`, `offset`, `cursor` refinements stay nullable.
- AC5: a `client.fragment` that pages keeps the include nullable; one that only orders does not.
- AC6: CI green, including API compatibility and upgrade coverage.

## Risks

- Soundness: the new rule reads a missing fact as "cannot drop the row". Any refinement whose type loses a filter fact becomes non-null while the runtime can return `null`.
- Exact-type assertions in users' and examples' type tests change (`Paged<...>` after paging).
