---
type: ADR
title: "Execution mutation defaults"
description: "If a write leaves out a field, the client can generate its value, such as an ID by `cuid()`. The contract names only the generator, in its part `execution`, and not in `storage`, so a change of generator needs no migration. A value that the caller gives wins, then the generator, then the database's own default. A field may have both a generator and a database default."
x-belongs-to: "/design/subjects/types-and-values.md"
---

# ADR 158 — Execution mutation defaults

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Types and values](../../design/subjects/types-and-values.md). <!-- recall -->

**Amended by [ADR 275](ADR%20275%20-%20Client%20generators%20are%20field%20attributes%2C%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md):** generators are authored with `@onCreate(fn())` and `@onUpdate(fn())`, so §1's update scope is no longer future work. §3's compatibility check is a binding of a generator function to codec ids, which the stack assembles. §4's precedence covers `@default(...)` with `@onCreate(...)` on one column: the client writes its value on writes through the ORM and the database default fills other inserts.

## Context

We want to support **execution-time value generation** for columns during mutation operations (for example, generating IDs via `cuid()`), similar to behaviors found in many existing ORMs and query builders.

Prisma Next already has a clear notion of **database column defaults** under `storage.tables.*.columns.*.default`. That is the right place for defaults the **database** provides (literals, `now()`, `gen_random_uuid()`, sequences, etc.).

However, a generator like `cuid()` is not something the database provides. It is a rule for how the **execution plane fills omitted values** when authoring a mutation.

This ADR introduces a contract representation for these **mutation defaults** while preserving the separation between DB-verifiable storage facts and execution-plane authoring semantics.

## Terminology

- **database default**: a default applied by the database itself; belongs in `storage`.
- **mutation default**: a value filled in by the execution plane when a mutation omits a column; belongs in `execution`.

Mutation defaults are often authored “on a column” for ergonomics, but they are not storage requirements.

## What problem are we solving?

The primary problem is to support **client/execution-generated defaults** in a contract-first system whose `storage` section is reserved for DB-verifiable facts.

We specifically need:

- a place to record mutation-default intent that is addressable by **(table, column)** so SQL lanes can use it
- one shared implementation so lanes don’t drift
- a hashing/verification story where changing mutation defaults does **not** force unnecessary contract signature updates

## Design constraints

- **Storage must remain DB-verifiable**: `storage` must describe only facts the database can satisfy and we can verify against a live schema.
- **Table/column addressing**: SQL lanes operate on tables and columns; mutation defaults must be discoverable without consulting models.
- **Shared execution behavior**: we don’t want each lane reimplementing defaulting rules.
- **Generator compatibility**: a generator must be compatible with the backing column type (at minimum by `codecId`, and later by column facets like length/precision when available).
- **No unnecessary signature updates**: edits to execution-only semantics (like mutation defaults) must not require updating contract signature verification state.

## Decision

### 1) Introduce `execution.mutations.defaults`

We introduce a new top-level sibling section alongside `storage`:

- `storage`: DB-satisfied facts and constraints (tables, columns, keys, indexes, FKs, DB defaults)
- `execution`: declarative execution-plane semantics used when authoring and executing Plans (no generator implementations embedded in the contract)

Mutation defaults live at:

- `execution.mutations.defaults`

Each default is keyed by a reference to a stored field:

- `ref: { namespace, entry, field }`

`entry` names the storage entry that holds the field and `field` the stored field in it. For SQL these are the table and column names; for Mongo they are the collection and the stored document field. The names are family-neutral so every family uses the same framework type.

This ADR defines defaults for create mutations (`onCreate`). Generators on update (`onUpdate`) followed; PSL writes the two as `@onCreate(fn())` and `@onUpdate(fn())` ([ADR 275](ADR%20275%20-%20Client%20generators%20are%20field%20attributes%2C%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md)).

### 2) Execution-plane behavior is provided as a shared helper (via `ExecutionContext`)

Mutation defaults are applied in the execution plane, not in adapters.

Conceptually, the execution context provides:

- a lookup of `execution.mutations.defaults` by `(namespace, entry)`
- a single helper:
  - `applyMutationDefaults({ op, namespace, entry, values }) → appliedDefaults`, where each applied default is `{ field, value }`

Lanes call this once per mutation and then build a Plan normally. The helper, the generator registry, and the availability check are framework runtime code shared by every family; see [ADR 256](ADR%20256%20-%20Mutation-default%20generators%20are%20a%20framework%20runtime%20concern.md).

### 3) Generator registry + compatibility validation

Mutation defaults refer to generators by stable IDs (built-in + extension-provided).

Key design decision: generators produce JS/domain values for columns. Those values are then encoded as bound parameters via the column codec as part of normal Plan execution (see ADR 155).

Generators must be registered with:

- an implementation (to produce values at execution time)
- a static descriptor used for validation, for example:
  - JS/domain output shape (must be accepted by the backing column codec’s `encode`)
  - optional constraints (maxLength, etc.)
  - supported column codecs (or a predicate over `{ codecId, dataType, typeParams, ... }`)

The contract stores only generator references (for example `{ kind: "generator", id: "cuid" }`), not executable code. Implementations live in the generator registry provided by the execution plane (built-ins and extension packs).

During execution context creation, we validate that every mutation default’s generator is compatible with its backing column.

This fails fast with a clear error rather than discovering mismatches at query execution time.

### 4) Precedence rules

When authoring a mutation:

1. **Caller-provided value wins** (including explicit `null` when allowed).
2. Else, apply **execution mutation default** from `execution.mutations.defaults`.
3. Else, allow **database default** to apply by omitting the column when `storage.tables.*.columns.*.default` exists.
4. Else, if the column is non-nullable, fail mutation authoring with a missing required value error.

If both an execution mutation default and a database default exist for the same column, the execution default shadows the database default on writes through the ORM, and a write outside the ORM gets the database default. This is allowed, and authoring emits no diagnostic: the user wrote both on purpose, as in Prisma 7's `@default(now()) @updatedAt` ([`explicit-opt-in-over-diagnostics.mdc`](../../../.agents/rules/explicit-opt-in-over-diagnostics.mdc)).

## Hashing and contract signature verification

Today, the contract’s hashing split (for example, `coreHash` vs `profileHash`) is too coarse for execution-only semantics.

Mutation defaults change how the execution plane fills omitted values, but they do **not** change what the database must satisfy. We should not have to update the database's contract signature for those edits.

### Proposed hash model: section-owned hashes

Move to section-owned hashes, where each top-level section computes its own hash:

- `storageHash`: hash of the `storage` section
- `profileHash`: hash of `requiredCapabilities`
- `executionHash`: hash of `execution` (including `execution.mutations.defaults`)
- `contractHash` (optional): hash of `{ storageHash, executionHash, ... }` for distribution/debugging

### Contract signature verification under the new scheme

The database's contract signature verifies only what the database must satisfy:

- verify `storageHash` and `profileHash`
- do **not** require signature updates when `executionHash` changes

## Worked example (proposed contract shape)

```json
{
  "schemaVersion": "1",
  "targetFamily": "sql",
  "target": "postgres",

  "storageHash": "<storage>",
  "executionHash": "<execution>",
  "profileHash": "<requiredCapabilities>",
  "contractHash": "<root>",

  "requiredCapabilities": ["db.returning"],

  "storage": {
    "tables": {
      "user": {
        "columns": {
          "id": { "codecId": "pg/text@1", "dataType": "pg/text", "nullable": false },
          "email": { "codecId": "pg/text@1", "dataType": "pg/text", "nullable": false }
        },
        "primaryKey": { "columns": ["id"] },
        "uniques": [],
        "indexes": [],
        "foreignKeys": []
      }
    }
  },

  "execution": {
    "mutations": {
      "defaults": [
        {
          "ref": { "namespace": "public", "entry": "user", "field": "id" },
          "onCreate": { "kind": "generator", "id": "cuid" }
        }
      ]
    }
  }
}
```

Note: the exact JSON layout for defaults can be an array (as shown) or a map keyed by entry and field. The requirement is that defaults are addressable by `(namespace, entry, field)`.

## Diagram (contract branches and verification)

```mermaid
flowchart TD
  C[contract.json] --> S[storage]
  C --> E[execution]
  C --> Caps[requiredCapabilities]

  S --> SH[storageHash]
  E --> EH[executionHash]

  SH --> Root[contractHash]
  EH --> Root

  SH --> Signature[(contract signature)]
  Caps --> PH[profileHash]
  PH --> Signature
  EH -. not required .-> Signature
```

## Consequences

### Benefits

- Storage remains DB-verifiable and contract signature semantics stay crisp.
- Mutation defaults work for SQL lanes (table/column addressing).
- One shared defaulting implementation reduces drift across lanes.
- Execution-only changes don’t require contract signature updates.

### Costs

- Adds a new contract section (`execution`) and associated hashing model changes.
- Requires a generator registry + compatibility validation infrastructure in the execution plane.
- Requires evolving existing hashing and signature ADRs (follow-up work) to match the new scheme.

## Related

- ADR 021 — Contract Signature Storage
- ADR 004 — Storage Hash vs Profile Hash (this ADR proposes an evolution beyond that split)
- ADR 155 — Driver/Codec boundary value representation and responsibilities (codecId-based compatibility reasoning)

