# Slice: authoring

Parent project: `projects/index-sort-order/`. Outcome for the project: users write per-column index ordering in TypeScript as they already can in PSL, and every way of writing an ordering the database cannot hold is refused when the contract is built.

## At a glance

Slice 1 gave PSL `@@index` its `sort(...)` and taught the printer and `contract infer` to write it; slice 2 made MySQL, MariaDB and SQLite honour `direction`. This slice adds TS `sort(cols.x, { direction, nulls })` for `constraints.index`, and the three refusals the project requires at build time: `nulls` without `db.indexNullsOrder`, `sort(...)` on an index type with no column order, and `sort(...)` on a primary key or unique constraint. `db.indexNullsOrder` joins the Postgres version lists, which gives every Postgres contract built from them a new profile hash.

## Chosen design

### TS `sort`

A top-level function next to `check`, exported from `@internal/sql-contract-ts/contract-builder` and from the `contract-builder` entry of the Postgres, MySQL, MariaDB and SQLite facades:

```ts
sort(cols.createdAt, { direction: 'desc' })
sort(cols.title, { direction: 'asc', nulls: 'last' })
sort(cols.title, { nulls: 'first' })
```

- It returns a sorted column reference, a new value kind that carries the `ColumnRef` and the ordering as written. It is not a `ColumnRef`, so `constraints.id`, `constraints.unique`, `constraints.foreignKey` and an expression index's `fields` do not accept it in their types.
- The ordering argument requires at least one of `direction` and `nulls` in its type, and `sort` throws `CONTRACT.INDEX_INVALID` at run time when it has neither, with the message of PSL's `PSL_INDEX_SORT_NEEDS_ORDER`: write the plain column for a column without ordering.
- `constraints.index`'s fields form accepts `ColumnRef | SortedColumnRef` per position. `IndexConstraint.fields` holds, per position, the field name as a string or `{ field, direction?, nulls? }`, the same rule the contract follows: a column without ordering is a bare string.
- Lowering (`contract-lowering.ts`, the `columns` of an index node) maps each field to its column name and keeps the ordering: `{ name: <column>, direction?, nulls? }`. Default names and prefixes use names only, as in PSL.
- A field listed twice in one index is refused, as PSL refuses it.

**Types.** The built contract's type matches the emitted `contract.d.ts`: `IndexColumns` (`contract-types.ts`) maps a string field to its column name and a sorted field to `{ readonly name: <column>; readonly direction: ...; readonly nulls: ... }` with only the keys written. The default prefix (`IndexNamedByPrefix`, `JoinColumns`) joins column names. `BackingIndexIsRedundant` compares the declared index's column names with the foreign key's, so a sorted index on exactly the key's columns removes the derived backing index in the type as it does in the build (project decision 10).

**Refusal outside the types.** `normalizeFieldRefInput`, which `id`, `unique` and `foreignKey` use, throws for a sorted column reference: `CONTRACT.INDEX_INVALID` for `id` and `unique`, saying a primary key or unique constraint has no column order and to write `constraints.index([...], { unique: true })`; `CONTRACT.FOREIGN_KEY_INVALID` for `foreignKey`, saying a foreign key takes columns, not their order. This covers JavaScript callers and casts.

### `db.indexNullsOrder`

- The key joins `postgres15Capabilities` (`3-targets/postgres/1-target/src/core/server-version.ts`), so `postgres15` to `postgres18` and the `+postgres15` to `+postgres18` mixins provide it. MySQL, MariaDB and SQLite lists do not.
- PSL: the interpreter refuses a `sort(..., nulls: ...)` in `@@index` when `input.capabilities` is known and lacks the key, with the `@@check` pattern (`interpreter.ts:1017`): a located diagnostic, a new code `PSL_INDEX_NULLS_ORDER_UNSUPPORTED_TARGET`, and `capabilityUnavailableMessage` naming the index field and the key, with a reason saying the database cannot store a nulls placement in an index. When `input.capabilities` is `undefined`, the check is skipped, as `@@check`'s is.
- TS: TS lowering refuses an index column with `nulls` when `requiredCapabilities` lacks the key, with `CONTRACT.INDEX_INVALID` and the same message. The check runs in TS lowering, not in `buildSqlContractFromDefinition`, because PSL builds through that function with `[]` when its list is unknown.
- Profile hashes: every contract built from a Postgres list, or a Postgres contract that lists none and gets the default list, gains the key and a new profile hash. Storage hashes and wire names do not change. The repository's contracts, snapshots and pinned hashes are emitted again with its scripts, as #31496 did, in a commit of their own. `capabilities-by-version.unchanged-within-a-major.test.ts` gains the key. `docs/reference/capabilities.md` lists it.
- An `app` and an `extension` upgrade fragment, in the form of #31496's `full-join-capability`, say to emit again, commit, deploy and run `prisma db sign --no-advance-ref` once on each database signed before.

### `ordered` on index types

- `IndexTypeEntry` and the `defineIndexTypes().add(...)` declaration gain `ordered?: boolean`. Absent means unordered (project decision 15). Postgres's `btree` sets `ordered: true`; `hash`, `gin`, `gist`, `spgist`, `brin` and `fullText` do not.
- `validateIndexTypes` (`1-core/contract/src/index-type-validation.ts`), which runs in `buildSqlContractFromDefinition` for both PSL and TS, refuses an index whose `type` is registered without `ordered` and that has a column with `direction` or `nulls`. `CONTRACT.INDEX_INVALID`, naming the index, the type and the column, why (the access method has no column order, so the database would refuse the index), and the fix (remove the ordering, or use an ordered type such as `btree`, or no `type`). An index without `type` is ordered and not checked. In PSL this error reaches `contract emit` as the other index-type errors (unregistered type, invalid options) do today.
- The Postgres full-text check of ordered columns (`full-text-index-definition.ts`) stays: it runs on every loaded contract, not only at build.
- The Postgres Prisma 7 binding's `orderedIndexTypes` (`prisma7-binding.ts`) is computed from the registry entries that set `ordered`, instead of being listed by hand.

### PSL refusals on constraints

`@@unique([sort(a, Desc)])` and `@@id([sort(a, Desc)])` are refused today by the generic field-list type error. `@unique(sort: Desc)` and `@id(sort: Desc)`, which a Prisma 7 user would write, are refused as an unknown argument. All four get one diagnostic, `PSL_CONSTRAINT_SORT_UNSUPPORTED`, at the `sort` element or argument, saying a primary key or unique constraint has no column order and pointing to `@@index([sort(a, Desc)], unique: true)` with the attribute's own fields.

### Example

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

Both build the same contract on Postgres, with the same wire names. On MySQL, the PSL `nulls: Last` is refused with `PSL_INDEX_NULLS_ORDER_UNSUPPORTED_TARGET` and the TS one with `CONTRACT.INDEX_INVALID`, each naming `db.indexNullsOrder`.

## Coherence rationale

The slice completes the authoring surface the project's stack was building towards: one new TS helper with its types, and the three build-time refusals that keep every authoring surface from writing an ordering a target drops or refuses at `migration apply`. The capability's fixture regeneration is mechanical and sits in its own commit, so the reviewer reads the source changes, the refusals and the docs in one sitting.

## Scope

**In:**

- TS `sort`, its sorted column reference type, `constraints.index` accepting it, lowering, the built contract's types, the refusal in `id`/`unique`/`foreignKey`, exports from the four SQL facades' `contract-builder` entries and their API snapshots.
- `db.indexNullsOrder` in the Postgres version lists, its PSL and TS checks, the regenerated contracts, snapshots and pinned hashes, `docs/reference/capabilities.md`, and the upgrade fragments.
- `ordered` on `IndexTypeEntry`, Postgres `btree`, the check in `validateIndexTypes`, ADR 210's description of an entry, the Prisma 7 binding's derived `orderedIndexTypes`.
- PSL `PSL_CONSTRAINT_SORT_UNSUPPORTED` on `@@unique`, `@@id`, `@unique`, `@id`.
- Docs: `contract-ts/README.md` (Indexes), `contract-psl/README.md` (`@@index` and the new codes), `docs/reference/error-reference.md` if it lists PSL codes, `skills/prisma-8/references/contract.md` where it shows indexes.
- A TS/PSL parity test (`ts-psl-parity.test.ts`) for the example above, and live round trips of the example through emit, plan, apply and verify on Postgres, MySQL, MariaDB and SQLite (without `nulls` on the last three).
- The project spec's byte-identical requirement is amended to say what this slice keeps: storage hash and wire name.

**Out:**

- PSL `sort(...)` in `@@index`, the PSL printer and `contract infer` (slice 1).
- Target DDL and introspection (slices 1 and 2).
- A type-level refusal of `nulls` against `requiredCapabilities`, or of `sort` on an unordered index type, in TS: both are refused when the contract is built.
- A located PSL diagnostic for the unordered-type refusal: it is a build error like the other index-type errors.
- `ordered` on any extension pack's index type: none registers one today.

## Pre-investigated edge cases

| Edge case | Disposition | Notes |
| --- | --- | --- |
| Adding a key to the Postgres lists changes every Postgres contract's profile hash | Accepted by the operator, regenerate in its own commit | Precedent #31496 (`db.fullJoin`, `db.rightJoin`), about 650 files, with `full-join-capability` upgrade fragments. Older migration snapshots of extensions keep their profile hash. |
| PSL with an unknown capability list builds with `requiredCapabilities: []` | TS nulls check stays out of `buildSqlContractFromDefinition` | Otherwise a schema whose `capabilities` block has errors would throw instead of reporting its diagnostics. |
| The project spec writes `type: Gin` | Prisma 8 PSL writes `type: "gin"` | `type:` takes a string in Prisma 8 PSL. |

## Slice-specific done conditions

- [ ] The project-DoD items this slice closes are checked off: the At-a-glance schema and its TS equivalent round-trip on all four SQL targets, `nulls` is refused on MySQL, MariaDB and SQLite at `contract emit`, `sort` on `gin` is refused at `contract emit`, and `sort` on `@@unique` and `@@id` (and TS equivalents) is refused with the pointer.

## Open Questions

None.

## References

- Parent project: `projects/index-sort-order/spec.md` (decisions 3, 4, 7, 8, 10, 15)
- Slices: `contract-and-postgres` (#31444), `other-sql-targets` (#31476), `prisma7-sort` (#31475)
- Linear: none
- ADRs: 210, 335, 332
