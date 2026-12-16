# Two racing commands write the `_prisma` space's first ledger row twice

Status: investigated in slice 11, not built. Changing how a run decides what to apply is agreed with the operator before it is built.

## What happens

Two commands start together on a database without Prisma's records, for example two `applyInstalledContractSpace` calls on MySQL. Both return `applied`, and `prisma_ledger` has two rows for the `_prisma` space's first migration. It happens on PostgreSQL, SQLite and MySQL. Nothing else in the database is wrong.

## Cause

`applyInstalledContractSpace` reads the `_prisma` row, finds none, and plans from the empty contract. A plan from the empty contract has `origin: null`. Every SQL runner skips its origin check when the origin is `null`. The family type says so: "If omitted or null, the runner skips origin validation entirely". The checks are `ensureSignatureCompatibility` on PostgreSQL and SQLite, and `#checkOrigin` on MySQL.

So the second command:

1. waits for the signature lock, then reads the row the first command wrote;
2. passes the origin check, because the origin is `null`;
3. runs the plan, because skipping it needs `origin != null`; each operation is skipped because what it does already holds;
4. moves the signature from the head to the head, writes a second ledger row, and returns `applied`.

`applyInstalledContractSpace` already retries once on `MIGRATION.SIGNATURE_ORIGIN_MISMATCH`, re-reading the row, which would return `atHead`. The retry never runs, because no mismatch is raised.

`db migrate` has the same race for the first migration of a fresh database: it passes `origin: null` when the database has no signature.

## Options

**A. The run says which signature it read, and the runner checks it under its lock.** Each space's runner options get a field for the signature the caller read, `null` included. `applyInstalledContractSpace` sets it; each runner compares it with the row it reads under the lock and returns `MIGRATION.SIGNATURE_ORIGIN_MISMATCH` when they differ. The existing retry then returns `atHead`.

- For: only callers that set the field change. No migration of the Prisma contract space. The same field can later close the `db migrate` race.
- Against: an addition to the published framework runner interface, which is allowed before `8.0.0`. Every SQL runner implements it, and MongoDB's runner too if it has the same gap.

**B. A `null` origin means "the space has no signature", in every runner.**

- For: the smallest change, and it closes the `db migrate` race too.
- Against: it changes a documented meaning for every caller. An app-space path that plans from the empty contract against a signed database would start failing; those callers have not been checked.

**C. The ledger refuses a second row for the same migration of the `_prisma` space**, with a unique key added by a new migration of the space. Within Prisma 8 the space's migrations may only add, so this is allowed.

- Against: a database constraint for a mistake in how the run decides what to apply. The second command still fails or reports `applied`.

**D. Leave it.** The duplicate row harms nothing today.

## Recommendation

A. It fixes the cause, in the place that decides what to apply, using the retry that already exists, and changes nothing for callers that do not opt in.
