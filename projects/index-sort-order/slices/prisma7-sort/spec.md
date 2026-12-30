# Slice: prisma7-sort

Parent project: `projects/index-sort-order/`. Outcome for the project: a Prisma 7 schema whose indexes have `sort:` imports with `direction` and verifies against the database Prisma 7 created from it.

## At a glance

The Prisma 7 contract source (`packages/2-sql-family/2-authoring/contract-prisma7`) stops refusing `sort: Asc|Desc` on `@@index`, `@@unique` and `@unique`, and writes it as the index column's `direction`, the contract shape slice `contract-and-postgres` added. `length:` and `sort:` on `@id`/`@@id` stay refused, and so does `sort:` on an index type the database cannot sort.

## Chosen design

### What Prisma 7.10.0 does

Checked by running `prisma@7.10.0 validate` and `migrate diff --from-empty` on a Postgres schema:

| Prisma 7 schema | Prisma 7 result |
| --- | --- |
| `@@index([createdAt(sort: Desc)])` | `CREATE INDEX "Post_createdAt_idx" ON "Post"("createdAt" DESC)` |
| `@@index([title(sort: Asc), body(sort: Desc)])` | `... ("title" ASC, "body" DESC)` |
| `@@unique([title(sort: Desc), createdAt])` | `CREATE UNIQUE INDEX "Post_title_createdAt_key" ON "Post"("title" DESC, "createdAt")` |
| `email String @unique(sort: Desc)` | `CREATE UNIQUE INDEX "Post_email_key" ON "Post"("email" DESC)` |
| `sort:` with `type: Hash` | refused by `validate`: "Hash type does not support sort option" |
| `sort:` with `type: Gin`, `Gist`, `SpGist` or `Brin` | accepted; generates `USING GIN ("j" DESC)`, which Postgres refuses ("access method does not support ASC/DESC options") |
| `@id(sort: Desc)`, `@@id([a(sort: Desc)])` | refused by `validate`: "The sort argument is not supported in the primary key with the current connector" |
| `length:` in any index | refused by `validate`: "The length argument is not supported in an index definition with the current connector" |

The default index name ignores `sort:` (`Post_createdAt_idx`).

### Parsing

- `parseIndexAttribute` (`src/indexes.ts`) reads a field element written as a call, `field(sort: Asc|Desc)`, in the field list of `@@index` and `@@unique`, and `sort: Asc|Desc` as a named argument of a field's `@unique`. `IndexAttribute` keeps `fields` as field names, so its readers that need names (the primary key, `uniqueFieldSets` in relation lowering, the rejected-field and unmapped-field checks) do not change, and it records the direction written for each field position.
- `Asc` becomes `direction: 'asc'` and `Desc` becomes `direction: 'desc'`. An explicit `Asc` is kept, as the project decided (decision 5): the importer always states the index name with `map`, so a wire name never depends on it, and comparison treats `asc` as no direction.
- `indexNode` builds the contract's `columns` from the column names and the directions: a column without `sort:` stays a bare string, a column with one becomes `{ name, direction }`. `defaultIndexName` keeps using column names only.

### Refusals

All use `PSL.PRISMA7_INDEX_ARGUMENT_UNSUPPORTED`. Each message names the argument and the field, says why, and says what to write instead.

- `sort:` on `@id` or in `@@id`: a primary key takes column names only, and Prisma 7 refuses `sort:` on a primary key except on SQL Server.
- `sort:` on an index whose type the database cannot sort: Prisma 7 generates DDL the database refuses for it, so no database Prisma 7 migrated has the index. Which Prisma 8 index types can be sorted is a fact about the database, so it comes from the target binding: `Prisma7TargetBinding` gains `orderedIndexTypes`, the Prisma 8 index type ids that accept a column order. The Postgres binding lists `btree`. An index without `type:` is a B-tree on every target and is always ordered.
- `sort:` with a value other than `Asc` or `Desc`.
- `length:`, `ops:` and any other per-field argument, each named in its own message instead of today's shared "field arguments such as sort or length are not supported".

### Example

```prisma
model Post {
  id        Int      @id
  email     String   @unique(sort: Desc)
  createdAt DateTime
  authorId  Int
  author    User     @relation(fields: [authorId], references: [id])

  @@index([createdAt(sort: Desc)])
  @@index([authorId(sort: Desc)])
}
```

imports with these indexes (the order and the absent `unique` of a plain index are illustrative; the fixture's `expected-contract.json` is the reference):

```json
"indexes": [
  { "name": "Post_email_key", "unique": true, "columns": [{ "name": "email", "direction": "desc" }] },
  { "name": "Post_createdAt_idx", "columns": [{ "name": "createdAt", "direction": "desc" }] },
  { "name": "Post_authorId_idx", "columns": [{ "name": "authorId", "direction": "desc" }] }
]
```

and the contract adds no derived index for the `author` foreign key, because slice `contract-and-postgres` lets an index on the foreign key's columns in any order back it.

## Coherence rationale

The slice makes one Prisma 7 argument, `sort:`, import, and refuses the forms of it that no database Prisma 7 migrated can hold. Every change is in the Prisma 7 source, its Postgres binding and its fixtures, so one reviewer checks it against the Prisma 7 behavior table above.

## Scope

**In:**

- `contract-prisma7`: `src/indexes.ts`, the index handling in `src/interpreter.ts`, `src/target-binding.ts` (`orderedIndexTypes`), the package README.
- `packages/3-targets/postgres/1-target/src/core/prisma7-binding.ts`: `orderedIndexTypes: ['btree']`.
- A new interpreter fixture with `schema.prisma`, the `migration.sql` Prisma 7.10.0 generates for it and `expected-contract.json`. The existing integration tests then apply it, run lenient and strict `db verify`, and print and read back the contract as Prisma 8 PSL. The fixture covers `sort: Desc` and `sort: Asc` on `@@index`, `@@unique` and `@unique`, a sorted column next to an unsorted one, a sorted index on a foreign key's column, and a relation that references a sorted unique field.
- The `index-argument-unsupported` fixture: its accepted lines are replaced with the refusals listed above.
- ADR 252's list of what `Prisma7TargetBinding` holds gains the ordered index types.

**Out:**

- `length:` and `ops:` stay refused.
- `sort:` on `@id`/`@@id` stays refused.
- The `ordered` flag on the index-type registry and the contract validation check that uses it (slice `authoring`). When it lands, the binding's `orderedIndexTypes` can be derived from the registry; this slice does not wait for it.
- Every target other than Postgres: the Prisma 7 source has only a Postgres binding.

## Pre-investigated edge cases

| Edge case | Disposition | Notes |
| --- | --- | --- |
| `sort:` on `type: Gin`, `Gist`, `SpGist` or `Brin` | Refuse | Prisma 7 accepts it and generates DDL Postgres refuses. Found by running `prisma@7.10.0 migrate diff`. |
| `sort:` on `type: Hash` | Refuse | Prisma 7 refuses it too. |
| Explicit `sort: Asc` | Import as `direction: 'asc'` | Prisma 7 writes `"title" ASC`, which Postgres stores as no option. The importer states the index name, so the explicit default changes no name. |
| A relation whose `references:` names a field with `@unique(sort: Desc)` | Must import and verify | Prisma 7 creates the foreign key against a unique index with a `DESC` column. Covered by the fixture. |

## Slice-specific done conditions

- [ ] The new fixture's `migration.sql` is the unchanged output of `prisma@7.10.0 migrate diff --from-empty`, and `interpreter-fixtures.integration.test.ts` verifies it with no findings in lenient and strict mode.

## Open Questions

None.

## References

- Parent project: `projects/index-sort-order/spec.md` (decisions 5, 9, 10, 12)
- Slice `contract-and-postgres`: `projects/index-sort-order/slices/contract-and-postgres/spec.md`, merged in https://github.com/prisma/orm/pull/31444
- Linear: none
- ADRs: 252 (an earlier Prisma version's schema is a contract source), 161, 210
