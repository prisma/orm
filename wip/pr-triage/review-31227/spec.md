# Review spec: prisma/orm#31227 (inferred)

> Constructed by the reviewing agent. No in-repo spec exists. Sources: PR #31227 title and body, issue #31215, its two contributor commits, the CodeRabbit thread on `packages/adapter-libsql/src/errors.ts`. Review range: `origin/v7...refs/review/pr-31227` (head fc47a035b1, a clean merge of v7).

## Intent
A check constraint violation should surface as P2004 (documented "A constraint failed on the database") on every v7 driver adapter, instead of P2039 (Postgres, MySQL, MariaDB, PlanetScale, SQLite, libSQL) or P2003 (D1, SQL Server).

## Functional requirements
- FR1: New `MappedError` kind `CheckConstraintViolation` with an optional `{ index }` constraint.
- FR2: `rethrowAsUserFacing` maps it to P2004 with a constraint-naming message.
- FR3: Each adapter maps its database's check error: Postgres SQLSTATE 23514; MySQL 3819; MariaDB 4025; SQLite `SQLITE_CONSTRAINT_CHECK` / 275; D1 message; SQL Server 547 when the message names a CHECK constraint.
- FR4: Foreign-key conflicts on D1 and SQL Server stay P2003.

## Non-goals
Prisma 8 on `main`. Remote libSQL mapping for other constraint kinds (#31230).

## Acceptance criteria
- AC1: Each adapter maps its check error to `CheckConstraintViolation` with the constraint name.
- AC2: P2004 and the message are produced by the runtime.
- AC3: D1 and SQL Server foreign-key conflicts remain `ForeignKeyConstraintViolation`.
- AC4: End to end, a Prisma Client query violating a check constraint throws P2004.
- AC5: Nothing else changes classification.
