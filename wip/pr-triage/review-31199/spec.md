> **Inferred review spec.** Written by the reviewing agent, not the author. Sources: issue prisma/orm#31196, PR prisma/orm#31199 title and body, the diff `origin/v7...refs/review/pr-31199` (head 0ee90422f6, merge base 56257acc78).

# Spec: adapter-pg shadow database pool connects to the shadow database

## Intent
`PrismaPgAdapterFactory.connectToShadowDb()` creates `prisma_migrate_shadow_db_<uuid>` and must open its pool on that database, whatever form the factory's config takes.

## Functional requirements
- FR1: When the config has a `connectionString`, the shadow pool connects to the temporary database, not the one named in the URL (or the default database when the URL names none).
- FR2: Every other connection setting is kept: user, password (with its encoding), host, port, query parameters (`sslmode`, `options`, `application_name`, `schema`, `host=`), and non-URL fields (`ssl` object, pool settings).
- FR3: Config objects without a connection string keep working.
- FR4: Disposal removes the temporary database: the shadow pool is closed before `DROP DATABASE`.
- FR5: No connection string or password appears in errors or logs.

## Non-goals
Other adapters (neon, ppg, mariadb, mssql, planetscale do not implement `connectToShadowDb` on v7).

## Acceptance criteria
- AC1: A unit test proves the effective database `pg` would connect to is the temporary one when built from a connection string, through `connectToShadowDb` itself.
- AC2: Tests prove other URL parts are kept.
- AC3: A test proves the pool is closed before the drop.
- AC4: Any connection string `pg` accepts is accepted, or the failure happens before anything is created.

## Risks
Rewriting a URL the driver parses differently from WHATWG `URL`; a thrown error after `CREATE DATABASE` leaves a stray database.
