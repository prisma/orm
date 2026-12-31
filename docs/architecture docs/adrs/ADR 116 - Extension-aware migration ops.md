---
type: ADR
title: "Extension-aware migration ops"
description: "An extension such as pgvector brings its own migration operations, with checks and names that don't depend on chance. Its checks are in the form of the database family. A PostgreSQL extension that they need is an entity of the contract, and nothing infers it (ADR 312). A vector index is declared as an expression index, with an index type that the pgvector package registers."
x-belongs-to: "/design/subjects/migrations.md"
x-concerns:
  - "/design/subjects/extensions.md"
---

# ADR 116 — Extension-aware migration ops

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Migrations](../../design/subjects/migrations.md). <!-- recall -->

> **Note (2026-12-21):** The `createVectorIndex` migration operation this ADR describes does not exist. An HNSW or IVFFlat index is declared as an expression index whose expression names the operator class, with the `hnsw` and `ivfflat` index types the pgvector package registers. See [Indexes in the pgvector README](../../../packages/3-extensions/pgvector/README.md#indexes).

## Context

Prisma Next supports target extensions like pgvector and PostGIS. Schema evolution for these features requires migration operations that understand extension types, indexes, operator families, and catalog state. We need a first-class way to plan and run extension-aware migrations with safety guarantees, and deterministic names.

## Database extensions

A Postgres extension that these operations need is a contract entity: the planner creates it, and the verifier checks it ([ADR 312](ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity%2C%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md)). No target knows a list of extensions, and nothing infers one from `contract.extensions`.

## Problem

- Extensions introduce nonstandard DDL and catalog requirements that generic ops cannot capture safely
- Incorrect ordering or a missing extension can brick environments or degrade performance
- We need deterministic, idempotent, verifiable ops that integrate with pre/post checks
- The same migration package must run in CI and in production without network access or repository cloning

## Decision

Introduce an extension-aware operation taxonomy and execution contract. Extension ops are declared in migrations as JSON with pre/post checks and deterministic naming. An extension pack provides the ops when a migration is written. The runner executes only the finished statements in `ops.json`, and needs no code of the pack for this. If `migration.ts` is there, `db migrate` evaluates it before the run, which can load the pack, but only to compare the result with `ops.json` ([ADR 192](ADR%20192%20-%20ops.json%20is%20the%20migration%20contract.md)). No network access is required at runtime. Whether an op is already applied follows from its post checks ([ADR 038](ADR%20038%20-%20Operation%20idempotency%20classification%20&%20enforcement.md)).

## Scope

- Postgres v1 with pgvector and PostGIS packs
- Additive changes MVP: enable extension, add types and columns, create indexes, set column attributes, create operator classes where needed
- Renames and destructive changes addressed later with PSL hints

## Model

### Op schema

The example shows what an extension op describes, and how its checks are written. It isn't the form in `ops.json`: there, an op has a class and the three phases `precheck`, `execute` and `postcheck`, with finished statements ([ADR 191](ADR%20191%20-%20Generic%20three-phase%20migration%20operation%20envelope.md), [Running a migration](../../design/subjects/migrations/running.md#db-migrate-checks-the-database-before-and-after-each-operation)).

```json
{
  "kind": "ext.op",
  "extId": "pgvector",
  "op": "createVectorIndex",
  "args": {
    "table": "embedding",
    "column": "vec",
    "method": "ivfflat",
    "lists": 100,
    "metric": "cosine",
    "name": "embedding_vec_ivfflat_cosine_idx"
  },
  "pre": [
    { "description": "table \"embedding\" exists", "sql": "SELECT to_regclass('public.embedding') IS NOT NULL" },
    { "description": "column \"vec\" has the type vector(1536)", "sql": "SELECT EXISTS (SELECT 1 FROM pg_attribute a JOIN pg_type t ON t.oid = a.atttypid JOIN pg_extension e ON e.extnamespace = t.typnamespace WHERE a.attrelid = to_regclass('public.embedding') AND a.attname = 'vec' AND t.typname = 'vector' AND e.extname = 'vector' AND a.atttypmod = 1536)" },
    { "description": "extension \"vector\" is installed", "sql": "SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector')" }
  ],
  "post": [
    { "description": "index \"embedding_vec_ivfflat_cosine_idx\" exists on \"embedding\" (\"vec\"), is not unique, has no predicate, and uses ivfflat with the operator class vector_cosine_ops", "sql": "SELECT EXISTS (SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_am am ON am.oid = c.relam JOIN pg_opclass o ON o.oid = i.indclass[0] JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0] WHERE i.indexrelid = to_regclass('public.embedding_vec_ivfflat_cosine_idx') AND i.indrelid = to_regclass('public.embedding') AND i.indnkeyatts = 1 AND NOT i.indisunique AND i.indpred IS NULL AND a.attname = 'vec' AND am.amname = 'ivfflat' AND o.opcname = 'vector_cosine_ops')" }
  ]
}
```

- `extId` ties the op to a Target Extension Pack per ADR 112
- `op` is a stable identifier defined by the pack
- `args` are canonicalized and deterministically named per ADR 009 and ADR 106
- `pre` and `post` use the family's form of a check: a SQL statement that returns one boolean, or a filter on MongoDB ([ADR 028](ADR%20028%20-%20Migration%20Structure%20&%20Operations.md) for SQL, [ADR 188](ADR%20188%20-%20MongoDB%20migration%20operation%20model.md) for Mongo)
- An op has no field for transactions: whether a migration runs in one depends on the database

### Required capabilities

- Before applying, the migration runner checks that the database provides the contract's `db.` capabilities ([ADR 335](ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md))

### Deterministic naming

- All extension artifacts must have deterministic names derived from table, column, algorithm, and parameters per ADR 009
- Planners must propose names and embed them in `args.name` to avoid runtime divergence

### Idempotency

- An op has no field that says whether it can be run again. If it has post checks and all of them hold before it runs, the runner takes it as already applied and skips it. An op without post checks is never skipped ([ADR 038](ADR%20038%20-%20Operation%20idempotency%20classification%20&%20enforcement.md))
- Ops that cannot be replayed must include pre checks that guard them. After a failure, Prisma goes forward from the state the database is in ([ADR 037](ADR%20037%20-%20Transactional%20DDL%20Fallback.md))

### Canonicalization

- Op JSON is canonicalized and stable across emits per ADR 010 and ADR 106
- The migration edge digest includes op JSON to enable reproducible verification

## Initial op catalog

### pgvector examples

- **enableExtension**: Ensures `CREATE EXTENSION IF NOT EXISTS vector`
- **createVectorColumn**: Adds `vector(dim)` with optional default and nullability
- **createVectorIndex**: Creates ivfflat or hnsw index with metric, lists/M, and opclass
- **alterVectorMetric**: Changes index metric by drop-and-create with a warning
- **validateVectorDim**: Adds a constraint check function for dimension consistency

### PostGIS examples

- **enableExtension** for postgis
- **createGeometryColumn** with SRID and type
- **createSpatialIndex** with method and opclass
- **setSRID** with data rewrite guarded by node task
- **registerTopology** if used by schema

Each op lives in its pack and comes with JSON schemas for args and pre/post recipes.

## Planner responsibilities

- Detect extension diffs from old→new contract
- Emit extension ops with deterministic names and with pre and post checks. Where the full effect of an op can't be checked reliably, its post check is weaker or missing ([ADR 038](ADR%20038%20-%20Operation%20idempotency%20classification%20&%20enforcement.md#where-a-postcheck-is-weaker-than-the-full-effect))
- Refuse to emit destructive modifications without hints
- Attach advisory nodeTasks when data rewrites are implied

## Runner responsibilities

- For each op, run the post checks first, and skip the op if there are any and all hold. Otherwise run its pre checks, and halt if one fails ([ADR 038](ADR%20038%20-%20Operation%20idempotency%20classification%20&%20enforcement.md))
- Acquire advisory lock per ADR 043 with a domain including `extId` to reduce contention
- On Postgres and SQLite, run all migrations of a run in one transaction, so a halt rolls back every op. MySQL, MariaDB and MongoDB have no transaction for DDL: the ops that have run stay applied, and the next run skips those whose post checks all hold ([Running a migration](../../design/subjects/migrations/running.md#after-a-failed-run-correct-the-cause-and-run-the-same-command-again))
- Run the post checks again after the op, and halt if one fails. The ledger records the migration, not the single op
- Halt on the first failure and surface stable errors per ADR 239

## Before the apply

- No extension op runs in a shadow database first ([ADR 364](ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)). Post-checks that need the catalog run during the real apply

## Security and isolation

- Custom extension ops may be provided by packs only, not arbitrary user code
- No network and no WASM in the migration runner path by default
- Node tasks for heavy backfills run under ADR 040 sandboxing with explicit resource caps

## Performance

- Pre/post checks must be O(1) catalog lookups or bounded list scans
- An index can't be built with `CREATE INDEX CONCURRENTLY`, because PostgreSQL doesn't allow this in a transaction, and a migration runs in one
- Planner should batch ops by table to minimize lock churn

## Testing

- Golden migration fixtures per pack exercising create and idempotent replay
- Tests against a database with the extension installed, verifying post checks
- Deterministic naming snapshot tests
- Negative tests for misconfigured dimensions, SRIDs, and metrics

## Alternatives considered

- **Represent extension DDL as raw SQL ops only**
  - Rejected due to loss of pre/post invariants and idempotency semantics
- **Auto-creating indexes implicitly when extension columns are added**
  - Rejected to keep planner explicit and auditable

## Consequences

### Positive

- Safer, deterministic evolution for extension workloads
- Clear separation of planning and execution

### Negative

- Packs must maintain op catalogs and schemas
- Some operations remain non-idempotent and require explicit operator guidance

## Open questions

- Should we support extension version bumps as a first-class op with safe rollout guidance
- How do we stage index algorithm migrations with minimal downtime, although a migration runs in one transaction on PostgreSQL
- Do we expose advisor suggestions that propose extension indexes automatically
