# Review spec: prisma/orm#30957 (inferred)

> **This spec was constructed by the reviewer (orchestrator role), not the author.** Sources: PR #30957 title and body; issue #30934 and its comments (bratsos, wmadden, SevInf); wmadden's comment on #30936 asking for `prepare: "client" | "database"`; ADR 210 (Prepared Statements: Author Surface and Driver SPI); the diff `origin/main...refs/review/pr-30957` (head d4f0184b8a, merge base 7703944428). Expectations are inferred from these, not from an in-repo spec.

## Intent

Let an application behind a pooler that cannot keep database-level prepared statements (PgBouncer in transaction mode, Supavisor and similar) still use `db.prepare()`, keeping the client-side half of the benefit (lowering once) while sending unnamed statements to the database.

## Functional requirements

- FR1. `postgres()` and `postgresServerless()` accept `prepare?: 'client' | 'database'`; the default is `'database'`, which keeps today's behaviour.
- FR2. With `'client'`, prepared `query` and `execute` reuse the lowered SQL and send no prepared-statement handle, so the driver runs an unnamed statement.
- FR3. The option has a doc comment on the interface saying `'client'` keeps framework-level pre-lowering but opts out of database-level prepared statements (wmadden's request on #30936).
- FR4. Every client that exposes `prepare` in its options type honours it.

## Non-goals

- Exposing the driver's `preparedStatements` boolean on the facade (rejected on #30934 as confusing).
- Auto-detecting poolers (ADR 210, alternative D).

## Constraints

- No change to `packages/1-framework`.
- Additive public API; default behaviour unchanged.
- Repository rules: tests before code, no bare casts in production code, docs and ADRs kept current, public API changes named in the description.

## Acceptance criteria

- AC1. Default and `'database'` send a handle; `'client'` sends none, for both `query` and `execute`, on both facades.
- AC2. Tests fail without the change.
- AC3. Interface doc comment and README describe both modes.
- AC4. No facade whose options type includes `prepare` silently ignores it.
- AC5. Recorded design (ADR 210) and the agent skill match the new behaviour.
- AC6. CI green, including the API-changes description check.

## Risks

- A second opt-out mechanism (runtime) beside the driver's, with the ADR still naming only the driver's.
- Option reaching a client type that does not wire it.
