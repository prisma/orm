# ADR 015 — ORM as an optional extension over the DSL

## Context

The base system provides a small SQL DSL that compiles to a relational AST and a Plan. Many users want higher-level ergonomics for traversing relations and shaping results. Historically, ORM concerns have leaked into core query builders, increasing complexity and limiting portability. We want an optional ORM layer that improves ergonomics without changing core semantics, safety, or portability.

## Decision

Ship the ORM as an optional package layered on top of the SQL DSL and the data contract. The ORM is purely ergonomic: it emits the same core `QueryAST` as the SQL DSL, including first-class relationship traversal nodes, and performs no dialect-specific lowering itself.

- `@prisma/orm` depends on `@prisma/sql` and `@prisma/relational-ir` but not vice versa
- The one call → one statement rule binds the lanes and the adapter's lowering: each Plan they build is exactly one SQL statement. The ORM client of [ADR 164](ADR%20164%20-%20Repository%20Layer.md) may run several statements for one call, choosing its strategy by the contract's required capabilities
- Dialect-specific lowering for relationship traversal lives in adapter profiles (per ADR 016); ORM does not lower
- Keep the SQL DSL free of ORM-only surface; both DSL and ORM can author the same core nodes (`nestArray`, `joinFlat`)

## Rationale
- One call → one statement keeps performance characteristics predictable, makes budgets and guardrails straightforward, and avoids N+1 class pitfalls
- Housing lowering in adapter profiles preserves the thin-core design and keeps dialect decisions close to capability checks, not scattered in userland or the DSL core
- Keeping ORM optional prevents feature creep into the base builder and allows teams to adopt only what they need
- Plans remain uniform across lanes, preserving verification, hashing, and telemetry

## Scope

### In scope
- Read-oriented relation traversal for 1:N and N:1 as sugar over joins and lateral subqueries
- Relation filters via EXISTS/NOT EXISTS subqueries (`where.related.<relation>.some/none/every`)
- Controlled shaping of nested results through adapter-provided lowering strategies
- Base-model writes (`create()`, `update()`, `delete()`) that compile to SQL lane DML operations
- Model-to-column mapping for writes using contract mappings
- Emitting a single Plan per ORM call with meta.lane = 'orm'

### Out of scope for this ADR
- M:N traversal strategies
- Nested writes or unit-of-work semantics
- Multi-statement orchestration under a single ORM call, which the ORM client of [ADR 164](ADR%20164%20-%20Repository%20Layer.md) owns
- Caching, identity map, or change tracking

## Adapter responsibilities
- Render the relationship traversal the query client builds; the query client reads the contract's required capabilities, such as `db.jsonAgg`, to choose the strategy
- Provide lowering routines for the core `QueryAST` nodes (`nestArray`, `joinFlat`, including M:N via junction)
- Guarantee deterministic SQL emission from the same inputs and capabilities
- Emit helpful diagnostics if a requested traversal is unsupported or lacks required capabilities

## Behavior when capabilities are missing
- When the contract does not require the capabilities the one-query include needs (`db.jsonAgg`, `db.outerReferencesInDerivedTables`, `db.jsonAggWithoutTruncation`), includes load with one query per relation ([ADR 164](ADR%20164%20-%20Repository%20Layer.md))
- A feature with no other way to run, such as a prepared read with includes that would load per relation, is refused with `ORM.CAPABILITY_MISSING`

## Error semantics and safety
- ORM-generated Plans participate in the same verification pipeline as DSL and raw Plans
- Guardrails such as no-select-star, mutation-requires-where, limit-required, and budgets apply identically
- Plan hashing per ADR 013 is lane-agnostic and thus unaffected by whether the Plan originated in ORM or DSL

## Developer experience
- Developers opt into ORM for ergonomics while retaining the ability to drop to the DSL or raw SQL lane for edge cases
- The ORM API mirrors DSL composition patterns to minimize cognitive switching
- Result typing is derived from the lowered projection and adapter guarantees

## Alternatives considered

### Embedding ORM features directly in the DSL
- Would bloat the core and entangle dialect decisions with the base AST

### Allowing a lane's Plan to hold multiple statements
- Complicates budgets and safety guarantees and undermines Plan identity; the ORM client of [ADR 164](ADR%20164%20-%20Repository%20Layer.md) runs several Plans instead

### Implementing per-dialect logic inside the ORM package
- Duplicates adapter concerns and breaks thin core, fat target

## Consequences

### Positive
- Clean separation of concerns between ergonomics (ORM), composition (DSL), and execution (runtime)
- Easier to add new dialects by implementing adapter profiles without touching ORM public API
- Predictable performance and safety due to the one Plan → one statement invariant

### Trade-offs
- Some advanced relational shaping may not be expressible as a single statement in all dialects; a lane cannot express it as one Plan, and the ORM client of [ADR 164](ADR%20164%20-%20Repository%20Layer.md) then runs several Plans, such as one query per relation for includes, or refuses the feature with `ORM.CAPABILITY_MISSING`
- Adapter profiles carry more responsibility and must be well-tested to ensure deterministic lowering

## Testing
- Golden SQL snapshots for representative ORM patterns per adapter profile
- Equivalence tests showing ORM-produced Plans match hand-written DSL Plans for the same shape
- Tests that each include strategy is chosen from the contract's required capabilities
- Performance smoke tests to confirm one statement per Plan and budget adherence

## Migration and compatibility
- Existing DSL code remains valid and unchanged
- Teams can incrementally adopt ORM constructs where it improves readability without impacting the execution pipeline
- Adding a new dialect involves only the adapter profile and tests, not changes to ORM or DSL public APIs

## Open questions
- Strategy for M:N traversal and whether single-statement lowering is feasible across all dialects
- Pagination strategies for nested collections that preserve one statement while remaining efficient
- Standardized aliasing and projection rules to ensure stable typings across adapters

## Decision record
ORM is an optional layer over the DSL whose every Plan is exactly one SQL statement; the ORM client of [ADR 164](ADR%20164%20-%20Repository%20Layer.md) may run several Plans for one call. Dialect-specific lowering resides in adapter profiles, not in DSL core. Plans produced by ORM follow the same contract, hashing, guardrails, and runtime hooks as all other lanes.
