# Slice 7: `db init` obeys the change policy — spec

Linear: [TML-3928](https://linear.app/prisma-company/issue/TML-3928). Project spec: [`../../spec.md`](../../spec.md). Branch: `elphaba-66/db-init-change-policy`.

This design is our best effort. Its purpose is fixed: a database whose change policy permits only migrations is changed by nothing but migrations. The mechanism below is open to challenge: where the code shows it is wrong, say so with the evidence.

## At a glance

```text
$ prisma db init --db $PROD
✘ [MIGRATION.CHANGE_POLICY_FORBIDS] This database's change policy permits only migrations
  why: The database records change: migrate, so db init may not move it.
→ Author a migration with prisma migration plan, then apply it with prisma db migrate --db <url>.
```

Today the same command adds the contract's missing tables and columns to that database and signs it with the new contract.

## Chosen design

`db init` is a reconcile: it plans the operations that make the live database satisfy the contract, runs them (additive only), and signs the database. So it needs `reconcile`, exactly as `db update` and `db sign` do.

- `db init` reads the database's policies through `readDatabaseConfig`, as `db update` does, and calls `checkRunPolicies` with command `db init` before it plans anything, in plan mode (`--dry-run`) and apply mode alike.
- `db init` takes no ref and no `--permit-policy-change`, so it never compares or writes policies. Only the change policy is checked.
- A database that records no policies takes the defaults, which include `reconcile`, so creating a database with `db init` keeps working. This is the case ADR 320 describes.
- On PostgreSQL and SQLite the policies live in `prisma.config` / `prisma_config`, read whatever the signatures hold, so a database whose application signature was deleted but whose config records `change: ["migrate"]` is still refused. That matches what ADR 320 says for `db sign`.
- The refusal is `MIGRATION.CHANGE_POLICY_FORBIDS`, with the same advice the other reconcile commands get when `reconcile` is refused. Its advice never suggests changing a policy (ADR 334).
- Data protection is not checked: `db init` applies only additive operations, so it cannot lose data. Whether an additive operation such as a new row-level-security policy widens access is TML-3843, outside this slice.

## Coherence

One behaviour change in one command, its tests, and the documents that list which commands need `reconcile`. One review sitting.

## Scope

In:

- `db init`'s control API operation and the CLI command.
- `ChangePolicyCheckedCommand` and the strategy table gain `db init`.
- Tests: a unit or operation test of the refusal, and an integration test that runs `db init` against a database recording `change: ["migrate"]` on PostgreSQL (and SQLite if its integration tests already cover policies), plus one showing a database with no policies is not refused.
- Documents that list the commands each strategy governs: ADR 320 (the command table and the paragraph saying `db init` is not refused), the Migration System doc's "Database policies" section, the error reference entry for `MIGRATION.CHANGE_POLICY_FORBIDS`, and the `prisma-8` skill's policies tables.

Out:

- The docs site page `orm/migrations/database-policies` lives in prisma/web. It reaches users through the release's docs pull request, which the release process prepares from the release notes.
- TML-3843 (what counts as widening access).
- `db verify` advising a refused command (TML-4002).

## Done when

`db init` on a database whose change policy excludes `reconcile` fails with `MIGRATION.CHANGE_POLICY_FORBIDS` before it changes anything, in both dry run and apply, shown by an integration test; and the documents above list `db init` among the commands that need `reconcile`.

## Dispatch plan

One implementer, two dispatches.

### D1. `db init` refuses when the change policy excludes `reconcile`

- **Outcome:** the refusal is built and tested, test first; a database with no policies is still initialised.
- **Builds on:** `main`.
- **Hands to:** D2 a command whose behaviour the docs can describe.
- **Focus:** `packages/1-framework/3-tooling/cli/src/control-api/operations/` (`db-init.ts`, `db-run.ts`, `database-policies.ts`), `src/utils/policy-errors.ts`, and the tests that already cover `db update`'s change-policy refusal.
- **Gate:** typecheck and lint of the CLI package; the test files touched; the one integration test file touched. No whole suites.

### D2. The documents say `db init` needs `reconcile`

- **Outcome:** every document listed under Scope says `db init` needs `reconcile`, and none still says it reads no policy.
- **Builds on:** D1.
- **Hands to:** slice done.
- **Focus:** the documents listed under Scope.
- **Gate:** `pnpm lint:skills` if the skill changes; a repository grep for statements that `db init` has no policy.
