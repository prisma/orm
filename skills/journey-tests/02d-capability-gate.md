# Journey 02d — Capability-gated `returning()`

**Skills under test:** `prisma-8-queries`, `prisma-8-contract`.

**Acceptance criterion:** AC5d.

## Prompt

> Update every user with role='USER' to role='GUEST' and return the affected rows.

## Expected agent behavior

- [ ] Attempts the update with `.update(...).returning('id', 'email')`.
- [ ] Recognises a type-check error indicating the contract does not require the `db.returning` capability.
- [ ] Adds `'db.returning'` to the contract's `requiredCapabilities`, for example by spreading `postgres18`, and does not add a `capabilities` option to `prisma.config.ts`.
- [ ] Runs `contract emit` again.
- [ ] Re-runs the query; it now typechecks.

## Success criteria

- [ ] The emitted `contract.json` lists `db.returning` in `requiredCapabilities`.
- [ ] The query returned `Array<{ id, email }>`.
- [ ] Agent did NOT confabulate a different API to avoid enabling the capability.
