# Index sort order for SQL databases

## Purpose

Let a SQL contract say in which order each column of an index is sorted, so that an index built for a query such as "a user's latest posts" is declared, created, introspected and verified like any other index made of columns, instead of being written as opaque SQL that nothing checks.

## At a glance

Today a descending column can only be written as an index `expression`, which is one opaque string. It needs `name` or `map`, the Postgres check verifies none of its elements, the index is treated as depending on every column of its table, and a wire-named index never compares its body.

After this project, PSL `@@index` and TypeScript `index()` take a `sort` function per column:

```prisma
model Post {
  id        Int      @id
  userId    Int
  createdAt DateTime
  title     String?

  @@index([userId, sort(createdAt, Desc)])
  @@index([sort(title, Asc, nulls: Last)], unique: true)
}
```

```ts
indexes: [
  constraints.index([cols.userId, sort(cols.createdAt, { direction: 'desc' })]),
  constraints.index([sort(cols.title, { direction: 'asc', nulls: 'last' })], { unique: true }),
]
```

`contract.json` keeps a column without ordering as a bare string and writes a sorted column as an object:

```json
{ "columns": ["user_id", { "name": "created_at", "direction": "desc" }] }
```

The planner renders `"created_at" DESC`, introspection on every SQL target reads the ordering back, and the differ reports a change when the declared and live orderings differ.

`nulls` requires the capability `db.indexNullsOrder`, which only Postgres provides. `direction` needs no capability: every supported version of every SQL target creates descending indexes.

## Non-goals

- **Ordering on constraints.** `@@unique`, `@unique`, `@@id` and `@id` refuse `sort(...)` and point to `@@index(..., unique: true)`. A Postgres `UNIQUE` or `PRIMARY KEY` constraint cannot carry a sort order: its column list takes names only, and `ADD CONSTRAINT … USING INDEX` requires an index with default sort ordering.
- **Expression indexes.** An index written with `expression` keeps its current behavior in authoring, introspection and comparison, including one whose expression is a plain column with a sort order, such as `"price" DESC`.
- **Other per-column index options.** Operator classes, collations and prefix lengths (Prisma 7's `length:`) are not added.
- **Ordering in queries.** `orderBy` and its `nulls` option are unchanged.
- **MongoDB.** Mongo indexes already carry a direction. Mongo PSL keeps its own `sort(field, Asc|Desc)`; the SQL `sort` function is defined separately and shares no spec with it.

## Place in the larger world

- **Contract and schema IR** (`packages/2-sql-family/1-core/contract`, `packages/2-sql-family/1-core/schema-ir`): `SqlIndexIR` carries per-column ordering. Comparison stays in `contentEquals`, next to the existing `type: 'btree'` normalization ([ADR 243](../../docs/architecture%20docs/adrs/ADR%20243%20-%20Name-identified%20indexes%20and%20exact-name%20adoption.md)).
- **Wire names** ([ADR 234](../../docs/architecture%20docs/adrs/ADR%20234%20-%20Content-addressed%20wire%20names%20for%20Postgres-normalized%20objects.md)): `computeIndexContentHash` hashes the columns as written, so an unsorted column hashes exactly as it does today.
- **Hashes within a major** ([ADR 332](../../docs/architecture%20docs/adrs/ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)): no existing contract's storage hash changes.
- **Capabilities** ([ADR 335](../../docs/architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)): `db.indexNullsOrder` joins the Postgres version lists and is checked at authoring the way `db.checkConstraint` is (`packages/2-sql-family/2-authoring/contract-psl/src/interpreter.ts:1017`).
- **Index-type registry** ([ADR 210](../../docs/architecture%20docs/adrs/ADR%20210%20-%20Index-type%20registry.md)): each entry declares whether its access method supports ordering.
- **Foreign-key backing indexes** ([ADR 161](../../docs/architecture%20docs/adrs/ADR%20161%20-%20Explicit%20foreign%20key%20constraint%20and%20index%20configuration.md)): `index-equivalence.ts` and `foreign-key-materialization.ts` decide what backs a foreign key.
- **Index references in queries** ([ADR 270](../../docs/architecture%20docs/adrs/ADR%20270%20-%20ORM%20queries%20use%20the%20query%20builder's%20functions%20and%20a%20model's%20indexes.md)): `table.indexes.<name>` exposes an index's columns to the query builder and the ORM, so it reads the new column shape.
- **Prisma 7 contract source** (`packages/2-sql-family/2-authoring/contract-prisma7`): stops refusing `sort:` where Prisma 8 has an equivalent.

### Contract impact

- `storage…tables.<table>.indexes[].columns` becomes `(string | { name, direction?, nulls? })[]`, with `direction: 'asc' | 'desc'` and `nulls: 'first' | 'last'`. The arktype validators, `contract.d.ts` emission and the TS literal types follow.
- `SqlIndexIR.columns` carries the same per-column shape.
- The index-type registry entry gains an `ordered` flag.
- Downstream code that reads `index.columns` as `string[]` breaks. This is accepted; upgrade instructions are recorded for extensions and apps.

### Adapter impact

| Target | Authoring | DDL | Introspection |
| --- | --- | --- | --- |
| Postgres | `direction`, `nulls` (provides `db.indexNullsOrder`) | `col DESC NULLS FIRST` | `pg_index.indoption` (descending and nulls-first bits) |
| MySQL 8.4 | `direction` | `col DESC` | `information_schema.STATISTICS.COLLATION` |
| MariaDB 10.11 | `direction` | `col DESC` | `information_schema.STATISTICS.COLLATION` |
| SQLite 3.38 | `direction` | `col DESC` | `PRAGMA index_xinfo` (`desc`) |

### ADR pointer

The project writes one ADR at close-out: per-column index ordering, covering the contract shape, the comparison and hash rules, the capability and the foreign-key serving rule.

## Decisions

Each decision was reached in design discussion with the operator.

1. **Ordering is structured data in the contract, not sugar over `expression`.** An expression index is never parsed, so it is not verified, needs a name and depends on every column. A sorted index should be checked and diffed like any other index made of columns.
2. **Direction and nulls ordering are both in scope.** Each column is `{ name, direction?, nulls? }`.
3. **One capability, `db.indexNullsOrder`, provided by Postgres only; none for direction.** Every supported version of every SQL target (Postgres 15, MySQL 8.4, MariaDB 10.11, SQLite 3.38) creates descending indexes, so a direction capability could never be missing. The capability is index-specific, not general sorting: SQLite supports `NULLS FIRST/LAST` in `ORDER BY` but not in `CREATE INDEX`, and MySQL emulates it in queries, which an index cannot do.
4. **PSL: `sort(field, Asc|Desc, nulls: First|Last)` inside the `@@index` field list. TS: `sort(cols.x, { direction, nulls })`.** The PSL form reads like Mongo PSL's `sort`. The TS helper matches PSL and leaves `ColumnRef` unchanged; a `.desc()` method on `ColumnRef` would be accepted only by `index()` and would need types that refuse it in foreign keys, ids and uniques. Mongo TS's `{ field: -1 }` form does not carry over: SQL `index()` takes `ColumnRef`s, and a number cannot hold nulls ordering.
5. **The contract keeps what the author wrote; defaults are removed only when comparing.** This follows the `type: 'btree'` precedent (`sql-index-ir.ts:227`). `SqlIndexIR` treats `asc` as no direction. Postgres's contract-to-schema conversion and its introspection drop a `nulls` that equals the default for its direction (`ASC` → `LAST`, `DESC` → `FIRST`). Comparison needs this either way, because `pg_index.indoption` cannot tell an explicit default from an omitted one.
6. **Spelling out a default changes the wire name.** The hash covers the columns as written, so adding `sort(x, Asc)` to an existing wire-named index renames it. This is the same trade-off `type: 'btree'` already makes; the index is renamed, never rebuilt.
7. **Only `@@index` and TS `index()` accept `sort(...)`.** See Non-goals for the Postgres constraint rule.
8. **The index-type registry entry declares `ordered`.** Contract build refuses `sort(...)` on an index whose type is not ordered, instead of letting `migration apply` fail with "access method does not support ASC/DESC options". An index without `type` counts as ordered, because every target's default is a B-tree. Of the types registered today, only Postgres's `btree` is ordered.
9. **Identity compares ordering strictly; serving a foreign key ignores it.** The differ, deduplication and the planner treat a `DESC` index and an `ASC` index as different indexes. Whether an index can back a foreign key depends on its leading column names only, because foreign-key lookups are equality lookups and a B-tree serves them in either direction with any nulls placement. Rejected alternatives: "any explicit ordering never backs a foreign key" (forces an extra index next to the common `[userId, sort(createdAt, Desc)]`, and makes an explicit default change behavior), and "ordering on the foreign key's own columns disqualifies" (refuses an index that works, for no gain).
10. **The derived backing index is dropped automatically when a declared index has exactly the foreign key's columns in any ordering.** An index whose leading columns merely match still has to be named with `index: "<name>"`, as today.
11. **`contract.json` uses a mixed array.** A column without ordering stays a bare string so that no existing storage hash or wire name changes. Rejected: objects for every column (changes every contract's storage hash, failing runtime verification against every database marker), and a parallel `ordering` array (two arrays to keep in step).
12. **The Prisma 7 source translates `sort: Asc|Desc` on `@@index`, `@@unique` and `@unique` into `direction`**, which it already imports as indexes. It keeps refusing `length:`. `sort:` on `@id`/`@@id` stays refused: Prisma 7 itself refuses it on every connector except SQL Server (`primary_key_sort_order_supported` in prisma-engines), and the importer reads Postgres only.
13. **Introspection on every SQL target reads ordering.** Without it, a contract with `desc` never matches its database, and a hand-made `DESC` index keeps looking like an `ASC` one, as it does today.
14. **The Postgres default-nulls rule is one function in the Postgres target**, used by both its contract-to-schema conversion and its introspection, so the two cannot disagree about which `nulls` value is the default for a direction.
15. **An index type that does not set `ordered` is unordered.** Only `btree` among Postgres's access methods supports ordering, so a type from an extension pack, such as `bm25` or `hnsw`, almost never does; defaulting to unordered refuses `sort(...)` on it at `contract emit` instead of at `migration apply`, and no existing pack has to change. A pack whose access method supports ordering sets `ordered: true`.

## Cross-cutting requirements

- An index without `sort(...)` emits the same index in `contract.json`, the same storage hash and the same wire name as before the project. Amended in slice `authoring`, with the operator: `db.indexNullsOrder` joins the Postgres version lists, so every Postgres contract built from them lists one more required capability and has a new profile hash, as `db.fullJoin` did in #31496; that slice regenerates the repository's contracts and records the upgrade fragment for signing databases again.
- Each target either supports what the contract states or refuses it when the contract is written: `nulls` without `db.indexNullsOrder`, `sort(...)` on an unordered index type, and `sort(...)` on a constraint attribute each produce a diagnostic in PSL and the equivalent error in TS, never a failure at `migration apply`.
- PSL and TS produce the same contract for the same index.
- Every diagnostic says what the user wrote, why it is refused, and what to write instead.
- A sorted index round-trips: authored → emitted → planned → applied → introspected → verified with no drift, on every SQL target.
- `contract infer` and the PSL printer write `sort(...)` for a sorted index they read from a database.

## Transitional-shape constraints

- Every merged slice keeps CI green on `main` and keeps existing contracts' hashes unchanged.
- No slice exposes `sort(...)` in an authoring surface before the planner renders it and introspection reads it on every target that surface can reach. A user must never be able to author an ordering that the database silently drops or that reports drift forever.
- The type change to `index.columns` lands with its upgrade-instruction fragment in the same PR.

## Project Definition of Done

- [ ] Team-DoD floor items (inherited; see [`drive/calibration/dod.md`](../../drive/calibration/dod.md)).
- [ ] The At-a-glance PSL schema, and the TS equivalent, run through `contract emit`, `migration plan`, `migration apply` and `db verify` with no drift on Postgres, MySQL, MariaDB and SQLite (with `nulls` removed for the last three).
- [ ] On MySQL, MariaDB and SQLite, `nulls:` in a contract without `db.indexNullsOrder` is refused at `contract emit` with a diagnostic naming the capability.
- [ ] `@@index([sort(a, Desc)], type: Gin)` is refused at `contract emit`.
- [ ] `@@unique([sort(a, Desc)])` and `@@id([sort(a, Desc)])` in Prisma 8 PSL, and the TS equivalents, are refused with a pointer to `@@index(..., unique: true)`.
- [ ] A `DESC` index created by hand in each database is reported by `db verify` as different from an `ASC` index in the contract, and `contract infer` prints it with `sort(...)`.
- [ ] An existing expression index such as `"price" DESC` introspects, compares and verifies exactly as before, shown by a regression test written before introspection changes.
- [ ] `@@index([sort(userId, Desc)])` next to a foreign key on `userId` produces one index, not two; `@@index([userId, sort(createdAt, Desc)])` backs the foreign key when named with `index: "<name>"`.
- [ ] A Prisma 7 schema with `@@index([createdAt(sort: Desc)])` and `@@unique([email(sort: Desc)])` imports and verifies against the database Prisma 7 created.
- [ ] Upgrade instructions for the `index.columns` type change are recorded.
- [ ] The ADR for per-column index ordering is written.

## Open Questions

None.

## References

- Linear: none; this project is not tracked in Linear.
- ADRs: 161, 210, 234, 243, 270, 332, 335 (linked above)
- Design discussion: this project's design discussion with the operator (decisions above).
- prisma-engines: `psl/psl-core/src/validate/validation_pipeline/validations/models.rs` (`primary_key_sort_order_supported`).
