---
type: Reference
title: "`prisma db init` and `prisma db update`"
description: "What `db init` and `db update` do, how they differ, which flags they share, and how `db update` reacts if the database already matches the contract, lacks something or conflicts with it. Also how to call both from code. It lacks that both move the `db` ref (ADR 343), and the flags for this."
x-belongs-to: "/design/subjects/migrations.md"
---

# `prisma db init` and `prisma db update`

> **This page isn't binding.** It belongs to [Migrations](../design/subjects/migrations.md), where you find what has been decided. <!-- recall -->

Two complementary commands for managing database schema lifecycle.

## Overview

| Command | Purpose | Contract signature required? | Policy |
|---------|---------|-----------------|--------|
| `db init` | Sign an existing database under contract management | No (creates one) | Additive only |
| `db update` | Update your database schema to match your contract | No (creates if missing) | Additive + widening + destructive |

**`db init`** is run once per database to sign it under contract management. It introspects the live schema, plans additive operations to fill any gaps, executes them, and writes a contract signature (signature).

**`db update`** is run after every contract change. It introspects the live schema, plans a full reconciliation (including destructive operations like dropping extra columns/tables), executes the plan, and writes the signature. It works on any database, whether or not it has been initialized with `db init`.

## Typical workflow

```bash
# 1. Define schema and emit contract
prisma contract emit --config prisma.config.ts

# 2. Sign the database (first time only)
prisma db init --db $DATABASE_URL

# 3. Evolve the schema: add a column, change a type, etc.
#    Re-emit the contract after editing the schema
prisma contract emit --config prisma.config.ts

# 4. Preview what db update would do
prisma db update --db $DATABASE_URL --dry-run

# 5. Apply the update
prisma db update --db $DATABASE_URL
```

## How `db update` reacts to database state

### Scenario 1: Database already matches contract (no-op)

**Behavior**: `db update` succeeds with 0 operations. The contract signature already matches the current contract, so the planner finds no differences between the introspected schema and the contract.

```
✔ Database already matches contract
  Signature: abc123...
```

**When this happens**: You run `db init` and then immediately run `db update` without changing the contract. Or you run `db update` twice in a row. The command is idempotent.

### Scenario 2: Local contract different from remote database (forward evolution)

**Behavior**: `db update` plans and applies the delta between the database's current schema and the new contract.

Example: you added a `nickname` column to the `user` table in your contract.

**Dry-run mode** (`--dry-run`):
```
✔ Planned 1 operation(s)
│
└─ Add column nickname on user [additive]

Destination hash: new-hash...

This is a dry run. No changes were applied.
Run without --dry-run to apply changes.
```

For SQL targets, plan mode also prints a DDL preview derived from planned operations.

**Apply mode** (default):
```
✔ Applied 1 operation(s)
  Signature: new-hash...
```

The planner supports three operation classes:
- **Additive**: Create tables, add columns, add indexes/constraints
- **Widening**: Change existing structure without losing data: relax or tighten nullability, widen a column type, rename, drop an index or a constraint
- **Destructive**: Lose rows or values: drop tables, drop columns, change a column type in a way that can change values

### Scenario 3: Local contract divergent from remote database (conflicts)

**Behavior**: `db update` fails with `PLANNING_FAILED` when the planner detects irreconcilable differences.

This happens when:
- The database has been manually altered in ways that conflict with the contract (e.g., a column type was changed to something incompatible)
- The contract requires changes that cannot be expressed as safe operations under current policy

```
✖ Migration planning failed due to conflicts (PLANNING_FAILED)
  Conflicts (showing 1 of 1):
    - [typeMismatch] Column user.email: expected text, found varchar(100)
```

**Recovery**: Inspect the conflict, reconcile the schema drift manually or update the contract to match reality, then re-run `db update`.

If the runner detects that the resulting schema does not match the contract, it fails with `MIGRATION.SCHEMA_VERIFY_FAILED` and lists the issues:

```
✘ [MIGRATION.SCHEMA_VERIFY_FAILED] Database schema does not satisfy contract (1 failure)
  why: The schema check after apply found: missing: database/user/column:email.
→ Change the contract source to resolve the issues listed, re-run `prisma contract emit`, then re-run `prisma db update`.
```

## Key differences between `db init` and `db update`

| Aspect | `db init` | `db update` |
|--------|-----------|-------------|
| Requires contract signature | No | No |
| Creates signature | Yes (on apply) | Creates or updates signature (on apply) |
| Operation policy | Additive only | Additive + widening + destructive |
| Execution checks | Disabled (fresh introspection) | Disabled by default (same-session plan/apply) |
| Existing signature handling | Idempotent if hash matches; error if mismatched | Ignored; signature is bookkeeping only |
| Use case | Conservative first-time signing (additive only) | General-purpose schema evolution |

## Flags

Both commands share the same flag surface:

| Flag | Description |
|------|-------------|
| `--db <url>` | Database connection string |
| `--config <path>` | Path to `prisma.config.ts` |
| `--dry-run` | Preview planned operations without applying |
| `-y, --yes` | Accept the declared default of every prompt. It answers none of `db update`'s questions |
| `--json [format]` | Output as JSON (`object` format only) |
| `-q, --quiet` | Quiet mode: errors only |
| `-v, --verbose` | Verbose output: debug info, timings |
| `--no-color` | Disable color output |

`db update` also takes statements, each repeatable, which answer the questions it asks before an apply: `--rename <old>:<new>` keeps a model's or field's data under a new name, `--delete <subject>` lets the update lose a model's, field's or storage name's data, and `--allow <subject>` lets it change who can read or write a model's data, one operation per flag. Without them, an apply that would lose data or change access asks in a terminal, and fails with `CLI.CONSENT_REQUIRED` elsewhere, unless the database's data protection policy permits the change: then it is applied without a question, and what no `--rename` keeps is deleted. `--confirm` answers none of them. See the CLI README's `db update` section.

## Programmatic API

Both commands are available via the control client:

```typescript
import { createControlClient } from '@internal/cli/control-api';

const client = createControlClient({
  family: sqlFamily,
  target: postgresTarget,
  adapter: postgresAdapter,
  driver: postgresDriver,
});

// db init
const initResult = await client.dbInit({
  contract: contractJson,
  mode: 'apply',
  migrationsDir: 'migrations',
  connection: databaseUrl,
});

// db update
const updateResult = await client.dbUpdate({
  contract: contractJson,
  mode: 'apply', // or 'plan'
  migrationsDir: 'migrations',
  connection: databaseUrl,
  answerQuestions: async (questions) => {
    if (questions.length > 0) throw new Error('db update would lose data or change access');
    return [];
  },
});

await client.close();
```
