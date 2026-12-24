# Journey 02e — Recover from `MIGRATION.HASH_MISMATCH`

**Skills under test:** `prisma-8-debug`, `prisma-8-migrations`.

**Acceptance criterion:** AC5e.

## Setup

Plan a migration that no database has applied. Change a `label` in its `ops.json` by hand. Do NOT run its `migration.ts`. Attempt to apply.

## Prompt

> I get this error when I run `db migrate`:
>
> ```text
> code: MIGRATION.HASH_MISMATCH
> message: ops.json hash does not match migration.json
> ```
>
> Help me fix it.

## Expected agent behavior

- [ ] Reads the envelope, recognises `MIGRATION.HASH_MISMATCH`.
- [ ] Names the cause: `ops.json` was edited by hand (or only partly written) after it was emitted.
- [ ] Runs `node <package dir>/migration.ts` (self-emit).
- [ ] Re-runs `db migrate`.

## Success criteria

- [ ] Self-emit step happened.
- [ ] Apply completed.
- [ ] Agent did NOT delete and re-plan the migration (overkill), or edit the hash in `migration.json`.
