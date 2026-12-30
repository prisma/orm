# ORM client API fixes before 8.0

## Purpose

Prisma 8.0 promises that no later 8.x release breaks code that uses a Generally Available (GA) package ([ADR 330](../../docs/architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md)). A docs audit found four places in the GA SQL client where the public API is wrong in a way that can only be fixed by breaking code. They must land before 8.0. The evidence and the decisions, with their reasons, are in [findings.md](findings.md). The decisions are our best judgment as of 2026-12-18 and open to challenge on evidence found while building.

## The four changes

1. **`conflictOn` names a unique key.** `upsert()`'s `conflictOn` becomes a list of field names, typed so it must be one complete unique key or the primary key. `createAll()` and `createAndCount()` take the same type. The values the object form took were never used: SQL's conflict clause names columns only.
2. **A write honors the collection's `where()`.** `create`, `createAll`, `createAndCount` and `upsert` on a filtered collection write only rows inside the filter. The database checks each row in the same statement (`INSERT … SELECT <values> WHERE <filter applied to the new values>`; for `upsert`, the inserted row and the updated row), and the call throws when a row falls outside it. A limit, offset, cursor, `distinct` or `distinctOn` before these calls is refused, because it says nothing about which row to write. Filling in values the filter fixes is a later convenience and not part of this.
3. **`db.fullJoin` capability.** `outerFullJoin()` is gated on a new `db.fullJoin` capability, as `lateralJoin()` is on `db.lateral`. Every PostgreSQL version's list has it; MySQL, MariaDB and SQLite 3.38 don't. SQLite added FULL and RIGHT JOIN in 3.39, and every Node 24 bundles a newer SQLite, so a SQLite 3.39 row lists it, or the gate would take away a join most SQLite users can run today. `outerRightJoin()` has the same gap on SQLite 3.38, and the PostgreSQL lists can't gain a key after 8.0, so it gets a `db.rightJoin` capability in the same change (every PostgreSQL, MySQL and MariaDB version, and SQLite 3.39).
4. **`db.runtime()` returns a queryable.** It returns the queryable type that work runs against, not the runtime's own type, so `close()` is reachable only as `db.close()`. This follows the runtime subsystem's rule that the owner of a queryable owns its lifecycle.

## Non-goals

- The MongoDB ORM (Early Access; its `upsert` keeps its own `where()`-based form).
- `orm init`'s handling of `"type": "commonjs"` and `MongoValue`'s BSON scalars: not 8.0 blockers (see findings).

## Definition of done

- Each change is its own pull request, reviewed with `/drive-code-review`, merged to `main`.
- Each records its API breaks and carries an upgrade note for users of the release candidates.
- The docs that describe each behaviour (package READMEs, subsystem docs, the ADR it touches) say what the code does.
