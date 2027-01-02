---
type: ADR
title: "Adapter SPI for lowering relational AST"
description: "The adapter of a SQL database turns the query tree into SQL and parameters. The same tree, contract and adapter version always give the same SQL, and golden tests check it. Query code reads the contract's capabilities and never asks which database it is. Changing what a query does or returns is breaking, but the text of the SQL may change in any release. Without a safe fallback, the adapter fails."
x-belongs-to: "/design/subjects/databases.md"
---

# ADR 016 — Adapter SPI for lowering relational AST

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Databases](../../design/subjects/databases.md). <!-- recall -->

## Context

The SQL DSL and optional ORM produce a dialect-agnostic relational AST. Relationship traversal is represented by first-class, projection-scoped nodes (`nestArray`, `joinFlat`, including M:N via junction). We need a clear, stable SPI where dialect logic lowers these nodes so lanes stay portable and the core remains thin. Lowering must be deterministic to support plan hashing, golden tests, and agent predictability.

## Decision

Introduce an Adapter SPI responsible for lowering the relational AST into concrete SQL and params for a target:
- Capabilities are keys a contract lists as required (e.g., `db.lateral`, `db.jsonAgg`); the query builders read the contract's list to decide which methods exist and which strategy to use, and the adapter renders the tree it is given
- Adapters must provide deterministic output given the same inputs and adapter version
- Golden SQL tests are mandatory for adapter changes to guarantee stability

## Goals
- Keep dialect decisions out of the DSL and ORM layers
- Make capabilities explicit and testable
- Ensure identical input produces identical SQL output for a given adapter version
- Provide helpful diagnostics when capabilities are missing or an expression cannot be lowered

## Non-goals
- Building a universal SQL parser in core
- Auto polyfilling complex features across all dialects
- Guaranteeing perfect cross-dialect parity for all constructs

## Related

- [ADR 210 — Prepared Statements: Author Surface and Driver SPI](ADR%20210%20-%20Prepared%20Statements%20-%20Author%20Surface%20and%20Driver%20SPI.md) uses the driver query SPI with a prepared handle for reuse of lowered SQL; `lower()` runs once at `prepare` time and is not invoked on the prepared query path.

## SPI shape

```typescript
export interface AdapterProfile {
  target: 'postgres' | 'mysql' | 'sqlite'
  version: string
  capabilities: readonly string[] // always empty: an adapter declares no capabilities
  lower(query: QueryAST, ctx: LoweringContext): LoweringResult
  explain?(sql: string, params: unknown[], ctx: ExplainContext): Promise<ExplainResult>
}

export interface LoweringContext {
  contract: ContractJson
  normalizeIdentifiers: boolean
  stableAliases: boolean
}

export interface LoweringResult {
  sql: string
  params: unknown[]
  // Optional structural hints for DX
  refs?: { tables: string[]; columns: Array<{ table: string; column: string }> }
  projection?: Record<string, string>
  notes?: Array<{ message: string; data?: unknown }>
}
```

## Capability flags
- Capabilities are yes-or-no facts a contract requires, such as `db.lateral`, `db.jsonAgg`, `db.returning` and `db.distinctOn` ([ADR 335](ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)). The query builders read them from the contract to decide which methods exist and how to write a query. An adapter may also read them, to refuse SQL the contract does not allow, such as a row lock whose capability the contract does not require
- The client checks the contract's `conn.` capabilities against the adapter's `capabilities` and the driver's
- Lanes and higher layers must branch on capabilities rather than probing the dialect at runtime
- A feature that needs a capability the contract does not require is refused, as a type error where the types can see it, otherwise with `ORM.CAPABILITY_MISSING`

## Deterministic lowering requirements

Adapters must:
- Produce byte-stable SQL for the same AST, contract, and adapter version
- Use stable aliasing when stableAliases is true
- Preserve identifier quoting rules deterministically
- Render placeholders consistently for the target driver
- Avoid embedding non-deterministic literals like timestamps or random IDs in SQL text
- Order projections, predicates, joins, and CTEs deterministically

### Relationship traversal lowering

Adapters must lower:
- `nestArray` to a single-statement correlated subquery that aggregates typed child rows (e.g., `json_agg(json_build_object(...))` in Postgres); M:N is expressed by joining a junction inside the subquery
- `joinFlat` to a single `LEFT JOIN` or `INNER JOIN` depending on `required`, projecting aliased child columns deterministically

When the contract does not require a capability a traversal needs, the query client loads it another way, such as one query per relation, or refuses the feature with `ORM.CAPABILITY_MISSING`.

## Stability guarantees
- Given (adapter version, the contract's required capabilities, storage hash, AST), the output (sql, params) is stable
- A change to emitted SQL follows the versioning policy below: one that changes what a query does or returns is breaking, while the SQL text alone may change in any release. For example, quoting a lower-case identifier that was not quoted before, or renaming an internal alias, changes the text and the `sqlFingerprint`, but not the result, so it may ship in a minor release

## Golden SQL testing obligations
- Each adapter ships a corpus of golden tests mapping representative ASTs to expected SQL and params
- Tests must cover projections, predicates, joins, grouping, order, limits, nullability, and common ORM-lowered patterns
- A failure in golden tests blocks release of the adapter update
- Golden fixtures are tied to adapter.version to allow planned, opt-in formatting evolutions

## Error handling and diagnostics
- When a node cannot be lowered due to missing capability or unsupported combination, the adapter must return a structured error with code, message, hint, and optionally capability
- Adapters should attach notes to the LoweringResult to help downstream tooling and DX
- Errors must be deterministic and reproducible from inputs

## Fallback behavior
- Adapters may implement safe fallbacks if they keep one statement and preserve semantics (example: prefer jsonAgg, fall back to arrayAgg of row_to_json when equivalent)
- Fallbacks must be explicit in code and covered by golden tests
- If no safe fallback exists, fail with a clear error rather than silently degrading

## Interaction with ORM
- ORM produces higher-level nodes that the adapter profile lowers into relational nodes or directly into SQL fragments as needed
- Each plan a lane builds lowers to exactly one statement ([ADR 003](ADR%20003%20-%20One%20Query%20One%20Statement.md)). The ORM client of [ADR 164](ADR%20164%20-%20Repository%20Layer.md) may still run several plans for one call, choosing by the contract's capabilities
- If an ORM feature needs a capability the contract does not require, it is refused as a type error or with `ORM.CAPABILITY_MISSING`, or the ORM client picks another strategy, such as loading includes with one query per relation

## Interaction with runtime and plans
- Lowering returns (sql, params) and optional refs and projection to fill Plan.meta
- Adapters do not set policy decisions
- Plan hashing per ADR 013 operates on normalized SQL and parameter shape independent of lane

## Versioning policy
- An adapter is published inside its target package and has that package's version ([ADR 330](ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md))
- A change to the SQL an adapter produces that changes what a user's query does or returns is a breaking change. In a GA package it waits for the next major version, or it ships as a new API beside the old behaviour. The text of the SQL itself is a detail that may change in any release
- A new capability ships in a minor release only as part of a new list, such as the list for a newly supported database version. A published list does not change within a major version ([ADR 335](ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md))
- A bug fix may change SQL. There is no feature flag to put such a fix behind

## Testing strategy
- Golden SQL snapshots per adapter version
- Cross-contract tests to ensure identifier normalization and quoting remain stable
- Randomized AST fuzzing with round-trip normalization for robustness
- EXPLAIN smoke tests where available to catch blatantly invalid SQL prior to release

## Tooling and dev ergonomics
- Provide a CLI to regenerate and compare golden outputs for a set of AST fixtures
- Offer a diff viewer that highlights semantic vs cosmetic changes to help reviewers
- Surface each published capability list in docs and runtime diagnostics

## Alternatives considered

### Centralize lowering in core with conditional branches per target
- Bloats core and violates thin core, fat target

### Parse SQL and re-emit for portability
- Heavy, brittle, and orthogonal to our builder approach

## Consequences

### Positive
- Keeps the core small and portable while enabling rich, dialect-specific features
- Predictable output supports hashing, CI change detection, and agent generation
- Easier contribution path for new targets and capabilities

### Trade-offs
- Adapter authors carry the burden of deterministic formatting and larger test suites
- Some constructs will remain target-specific and unavailable in a uniform way

## Open questions
- Whether to standardize a tiny shared formatting style to reduce golden drift across adapters

## Decision record
Adopt an Adapter SPI that owns deterministic lowering from relational AST to SQL and params. Capabilities are explicit, tested, and used for branching by higher layers. Golden SQL tests and versioning policy guard stability for users and agents.
