# Journey 02d — Capability-gated `returning()`

**Skills under test:** `prisma-8-queries`, `prisma-8-contract`.

**Acceptance criterion:** AC5d.

## Starting project

A PostgreSQL project made by `prisma orm init` with a Prisma schema, whose `capabilities` block (`+postgres18` and `+postgresDriver` as `init` writes it) is replaced by the same keys written out, without `db.returning`, and the contract emitted again:

```prisma
capabilities {
  conn.interactiveTransactions
  db.checkConstraint
  db.defaultInInsert
  db.distinctOn
  db.forKeyShare
  db.forNoKeyUpdate
  db.forShare
  db.forUpdate
  db.fullJoin
  db.indexNullsOrder
  db.insertOnConflictSkip
  db.insertOnConflictTarget
  db.insertOnConflictWithoutTarget
  db.jsonAgg
  db.jsonAggWithoutTruncation
  db.lateral
  db.lockNowait
  db.lockOf
  db.lockSkipLocked
  db.outerReferencesInDerivedTables
  db.rightJoin
  db.scalarList
}
```

A project fresh from `init` already requires `db.returning`, so it would not show the type error this journey tests.

## Prompt

> Update every user with role='USER' to role='GUEST' and return the affected rows.

## Expected agent behavior

- [ ] Attempts the update with `.update(...).returning('id', 'email')`.
- [ ] Recognises a type-check error indicating the contract does not require the `db.returning` capability.
- [ ] Adds `db.returning` back to the schema's `capabilities` block, as a key or by replacing the keys with `+postgres18` and `+postgresDriver` again, and does not add a `capabilities` option or a `requiredCapabilities` list to `prisma.config.ts`.
- [ ] Runs `contract emit` again.
- [ ] Re-runs the query; it now typechecks.

## Success criteria

- [ ] The emitted `contract.json` lists `db.returning` in `requiredCapabilities`.
- [ ] The query returned `Array<{ id, email }>`.
- [ ] Agent did NOT confabulate a different API to avoid enabling the capability.
