---
type: Undivided Page
title: "Error Handling: Failures, Operational Errors, and Bugs"
description: "Decides how code tells expected failures, faults of external systems and bugs apart, and what it does with each: a structured error, a `Result` at the edge of the system, or an `InvariantError`. A plain `throw new Error` is banned. Also explains the `Result` type, and where commands, planning and execution build their errors."
x-belongs-to: "/design/subjects/errors.md"
---

# Error Handling: Failures, Operational Errors, and Bugs

> The rules on this page are binding. Its steps and its descriptions of the code are not. It belongs to [Errors](design/subjects/errors.md). <!-- recall -->

This document defines shared error concepts for Prisma 8 so we can be consistent across packages and planes (CLI, migration planning, query planning, runtime execution).

See [ADR 239 — Errors are structural envelopes with dotted namespace codes](architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md) for the concrete code format, namespace list, and the `StructuredError` mechanism that implements the taxonomy below. The [error reference](reference/error-reference.md) lists every published code; CI keeps it complete (`pnpm check:error-reference`).

## Goals

- **Make error handling composable** across modular packages (domain/layer/plane).
- **Keep failures actionable** (a clear cause and next steps) without turning every API into “Result plumbing”.
- **Preserve stack traces for bugs** and unexpected faults.
- **Ensure boundaries are predictable** (stable codes, deterministic output, consistent exit codes).

## Taxonomy

### Failure (expected)

An expected, explainable outcome where a logical condition is not met.

Examples:
- Invalid user input or config shape
- Plan-builder misuse (e.g., missing `from()` / missing `select()`)
- Capability gating (feature requires capability but it’s absent/false)

Properties:
- **Actionable**: caller can fix something deterministically.
- **Stable**: should have a stable code and structured metadata when surfaced.

Recommended handling:
- **Internals may throw** a structured failure error to abort quickly and keep context/stack.
- **System boundaries return** the same error object as the `failure` of a `Result`.

### Operational error (expected external fault)

An expected error caused by an external system state, not a bug in Prisma 8.

Examples:
- Database connection refused / timeout
- Network interruptions
- Permission/auth failures (if/when modeled)
- Driver-level errors (e.g., Postgres errors)

Properties:
- Often transient and environment-dependent.
- May be actionable but not always fixable in-process.

Recommended handling:
- **Throw through lower layers** (drivers/adapters typically throw).
- **A command reports such a fault as an error with a code,** and keeps the original in `cause`. A query on a SQL database normally throws a `SqlQueryError` or a `SqlConnectionError`.

### Bug (unexpected fault)

An invariant break or programming error where the system cannot reliably continue.

Examples:
- Unexpected `undefined` / impossible branch
- Internal assertion failure
- Serialization/type invariants broken after validation

Recommended handling:
- **Throw and fail fast**.
- Only catch at the outermost boundary for crash reporting / last-resort formatting, without disguising the issue as an “expected failure”.

**Bugs throw `InvariantError`**, never a structured envelope. Use `InvariantError` and `assertNever` from `@internal/utils/invariant-error`; `assertNever` also gives a compile-time exhaustiveness check for switches over discriminated unions. A `throw new Error(...)` is neither a structured failure nor a labeled bug, so it's banned by the `no-bare-throw` lint ratchet — convert bare throws to one of the two paths above.

### Finding

What a command was asked to look for and has found, such as a column that `db verify` misses in a database. It is data in the command's result, in the list `diagnostics`, and is neither thrown nor returned as a failure. `ok` is `true`, and the exit code is from `4` to `99`. See [Errors](design/subjects/errors.md#db-verify-reports-a-finding-if-the-database-doesnt-satisfy-the-contract).

## Representation in this codebase

### Generic Result type: Ok / NotOk envelopes

We provide a generic `Result<T, F>` type for a function that returns either a success value or an expected failure. At a system boundary, the failure is a structured error. Inside a package, it can be simpler data, such as the text in this example.

```typescript
import type { Result, Ok, NotOk } from '@internal/utils/result';
import { ok, notOk, okVoid } from '@internal/utils/result';

// Success with a value - both T and F must be specified
function divide(a: number, b: number): Result<number, string> {
  if (b === 0) {
    return notOk('Cannot divide by zero');
  }
  return ok(a / b);
}

// Validation that returns void on success
function validateInput(input: string): Result<void, string> {
  if (input.length === 0) {
    return notOk('Input cannot be empty');
  }
  return okVoid();
}

// Usage
const result = divide(10, 2);
if (result.ok) {
  console.log('Result:', result.value);
} else {
  console.log('Error:', result.failure);
}
```

**Naming and design rationale:**
- `Ok<T>` / `NotOk<F>` mirror the `ok: true/false` discriminator property
- `NotOk` avoids collision with domain-specific "Failure" or "Error" types
- `value` for success, `failure` for unsuccessful—distinct names prevent confusion
- `failure` (not `error`) names the expected failure. For an operation, it is the structured error itself, the same object that could be thrown
- **No default for `F`** - Both type parameters are required; the whole point is to strictly type failures, not to propagate JavaScript's untyped error handling

**When to use Result:**
- At system boundaries (CLI commands, the migration runner, and `migrate`, `dbInit`, `dbUpdate` and `dbSign` of the control client)
- When a function can fail in expected ways that callers should handle
- When you want to avoid throwing for expected failures

**When NOT to use Result:**
- Deep within package internals (prefer ergonomic throws + catch at boundary)
- For bugs/unexpected errors (throw and fail fast)
- For streaming APIs (use AsyncIterable that throws on error)

See:
- `packages/1-framework/0-foundation/utils/src/result.ts`

### CLI boundary: structured errors + Result conversion

A CLI command's handler returns `ok(...)` or `notOk(error)`. A catch reports what it caught through `errorFromCaught`: a structured error as itself, anything else as `CLI.UNEXPECTED`. An `InvariantError` is thrown again, so the engine reports it as a bug at exit 1.

`CliStructuredError` implements the structural `StructuredError` interface from `@internal/utils/structured-error` (ADR 239), so it's recognizable by `isStructuredError` across the control/execution plane split, not just by its own class.

See:
- `packages/1-framework/1-core/errors/src/control.ts` (`CliStructuredError`)
- `packages/1-framework/3-tooling/cli/src/orm/define-command.ts` (`defineOrmCommand`, the command boundary)
- `packages/1-framework/3-tooling/cli/src/control-api/operations/caught-errors.ts` (`errorFromCaught`)
- `.agents/rules/cli-error-handling.mdc`
- `docs/CLI Style Guide.md` ("Errors", exit codes)

### Plan/build-time failures: stable RuntimeError codes

Failures while a query is written or planned are structured errors like all others, with codes such as `ORM.*` and `PLAN.*`; see `RuntimeErrorEnvelope`/`runtimeError` in `packages/1-framework/1-core/framework-components/src/shared/runtime-error.ts`.

Migration runner failures are structured errors with stable `MIGRATION.*` codes (e.g., `MIGRATION.EXECUTION_FAILED`, `MIGRATION.SCHEMA_VERIFY_FAILED`, `MIGRATION.PRECHECK_FAILED`, `MIGRATION.POSTCHECK_FAILED`), returned as the failure of the runner's `Result`. `MigrationRunnerFailure` declares the typed facts in their `meta`. `db init`, `db update` and `db migrate` report a runner failure with its own code and `meta`, adding only their advice.

See:
- `packages/2-sql-family/9-family/src/core/migrations/types.ts` (`SqlMigrationRunnerErrorCode`, `SqlMigrationRunnerFailure`)
- SQL lane helpers that throw these for invalid builder usage/capability gating.

### Runtime execution: streaming API throws on failure

Runtime execution is modeled as an `AsyncIterable` that throws on error. This is a deliberate shape: it allows early abort and preserves context/stack in async workflows.

A middleware may block execution by throwing a structured runtime error (a failure).

See:
- `packages/1-framework/1-core/framework-components/src/runtime-core.ts`

## Guidelines

### 1) “Return Result” is a boundary policy, not a universal implementation rule

- **Within packages**, prefer APIs that are ergonomic for the domain (builders, streams, plugin hooks).
- **At system boundaries**, prefer returning a `Result`/envelope for *expected failures* so callers (CLI/apps/agents) can handle them deterministically.

Boundaries include:
- CLI command actions
- Migration runner entrypoints
- `migrate`, `dbInit`, `dbUpdate` and `dbSign` of the control client. Queries and the control client's `connect()` throw

### 2) Only catch what you intend to handle

- Catch only errors that you can handle, and pass a structured failure on as the same object. Code that understands an error may put one of its own around it, with the first in `cause`. A command adds the next steps to the failure of a migration run.
- Do not broadly catch and wrap unknown errors; let them fail fast.

### 3) Provide stable codes for “expected failures”

- “Failure” surfaces should use stable dotted codes (e.g., `CONFIG.FILE_NOT_FOUND`, `MIGRATION.PRECHECK_FAILED`, `PLAN.HASH_MISMATCH`).
- Codes are how agents/CI should match and branch—not brittle string matching.

### 4) Preserve stacks where they matter

- Bug paths must retain stacks.
- For failures, stacks are still useful for debugging, but user-facing surfaces should emphasize `why` and `nextActions` and show stacks only with `--trace`.

## Practical heuristics

- If a caller can **reasonably continue** or present an actionable fix → model as a **failure**, and return the same error object in a `Result` at the boundary.
- If the system is **not in a valid state** or behavior is undefined → it’s a **bug**; throw and fail fast.
- If it comes from a **driver/network/DB** → it’s usually an **operational error**. Throw it through the lower layers, and wrap it only where we can say more to the user. A command reports it with a code, and a query on a SQL database normally throws a `SqlQueryError` or a `SqlConnectionError`.


