# Plan: recording, moving and checking a ref's data changes

Spec: [spec.md](spec.md), approved by Will on 2026-12-21. Coordinator: tristan-64.

## Merge policy

Will approves each pull request. Every pull request gets `/drive-review`'s two passes on its final commit before it is marked ready.

## Slices

Three pull requests. Slices 1 and 3 touch different code and run in parallel. Slice 2 starts once slice 1 has merged, because both change `migrate-show.ts` and `status.ts`.

| Slice | Outcome | Depends on | State |
| --- | --- | --- | --- |
| 1. Previews read the real database | `db migrate --dry-run` and `migration status` lose `--from` | — | Merged (#31522) |
| 2. Messages about missing data changes are true | `NO_INVARIANT_PATH`, `migration status` and `PLAN_ORIGIN_FORKS` say true things | 1 | Built, in review |
| 3. Commands for a ref's ids, and promotion | `ref invariant add/delete`, union on `ref set`, sorted ids | — | Merged (#31519) |

The spec and this plan go into the first of slices 1 and 3 to open a pull request, under `projects/ref-data-changes/`. Each later pull request carries its own plan update.

### Slice 1: previews read the real database

Outcome: `db migrate --dry-run` and `migration status` always read the database they are given; `--from` is gone from both. This tests the spec's riskiest assumption first.

Acceptance criteria: spec 8, 9 and 10, and 14 for the docs this slice changes.

Work:

- **First, before changing code:** list every use of `--from` with `db migrate` and `migration status` in the repository (code, tests, examples, docs, `skills/prisma-8/`, printed advice). Report it to the coordinator. A use that needs the offline answer, other than the two the spec already rejects, stops the slice and goes to Will.
- Remove the `--from` flag from both commands (`orm/migrate.ts`, `orm/migration/status.ts`). Delete the offline code paths in `control-api/operations/migrate-show.ts` (`offlineFromHash`, the `options.from` branch) and `status.ts` (`liveOrigin` false with `--from`). Don't adapt them.
- Retry advice that prints `--from <contract>` when no database is given (`retryCommandFor`, `requireDatabaseForLiveSignatureUse` in `control-api/operations/ref-resolution.ts`, built from parts, so a text search misses it) is changed to ask for the database.
- Remove what only `--from` used: the `given` origin, `hasExplicitFrom`, and similar.
- Passing `--from` gets the removed-flag redirect in `orm/family.ts` (like `migration status --ref`), naming `db migrate --dry-run` / `migration status` against the database, with `--to` for another target.
- `migration status` with no database keeps refusing (`CONFIG.DB_CONNECTION_REQUIRED`); its advice points at `migration graph` for the graph alone. (Spec revised: it refuses today.)
- The dry run writes nothing and takes no locks. Integration test on PostgreSQL with a role that can only read, which first proves a write fails on that connection; plus a test with a fake client that the dry run takes no lock.
- A test of the experiment's merge: a database at main's production contract with main's ids; the dry run to the branch's production ref passes a correct merge and names only the missing id in a wrong one. Use the experiment's stand-ins (`medusa` worktree, `wip/harness/situations/22-build-a-feature/prisma8/designed*.sh`) as the shape; build the fixture inside the repository's own test helpers; the stand-ins are at `/Users/wmadden/orca/workspaces/orm/medusa/wip/harness/situations/22-build-a-feature/prisma8/`.
- Search the other repositories that call the CLI (prisma/prisma-cli, Composer) for `--from` with these commands; report any to the coordinator.
- Docs: ADR 349 (reserved; check again before opening) recording that a dry run takes exactly the inputs of the run it previews, and that `--from` is removed from both commands, with the rejected alternatives from the spec. In-place notes on ADR 227. Subsystem doc: the reserved-reference table's `--from` rows, the sentence on extension spaces under `--from`, the command synopsis, `migration status`. The CI Integration subsystem doc's preview (`db migrate --dry-run --to production` with a read-only connection; no offline preview). The domain doc's deploy journey in `user-journeys.md`. The glossary's contract-reference argument list. The error reference where it names `--from` for these commands. CLI help, README, output schemas. The pull request states its kind of change as the repository's feature pull requests do (release notes are written at release time), and adds upgrade instructions (`record-upgrade-instructions` skill). The shipped skill: remove the `migration status --from @empty` step in `references/migrations.md`, fix `references/migration-review.md`'s "db migrate has no --dry-run flag", and any other `--from` use with these commands.

Validation: the test files this slice touches, `pnpm typecheck` and `pnpm lint`, `pnpm lint:deps`, `pnpm check:upgrade-coverage`, one `pnpm build` before typecheck, and the `doc-review` skill on the doc changes.

Risks: about 70 test uses of `--from` need rewriting. Code and docs stay in one pull request, because the docs describe the removal; if the diff becomes unreviewable, the coordinator splits the docs into a pull request stacked on top.

### Slice 2: messages about missing data changes are true

Outcome: every message about a missing data change is true and points at what the user wants.

Acceptance criteria: spec 11, 12, 13, and 14 for the error reference and subsystem doc's recovery table.

Work:

- From slice 1: `meta.missing` lists every required id the structural shortest path does not cover, including ids a migration on the real route provides; it must list only ids no route provides. The dry run builds its own envelope.
- `MIGRATION.NO_INVARIANT_PATH` is built only by `errorNoInvariantPath` (`migration/src/errors.ts`), fed by one CLI helper (`control-api/operations/no-invariant-path.ts`), at all four sites: the deploy (`control-api/operations/migrate.ts`), the dry run (`migrate-show.ts`, which builds its own today), `migration status` (`orm/migration/status.ts` via `refuseMissingInvariantPath` in `control-api/operations/invariants.ts`), and the extension-space path (`utils/extension-path-failure.ts`, which keeps its own advice). The four sites pass `required`, the structural path and `refName` differently today (the dry run passes `refName: undefined`); make the inputs the same, so the equality test can hold. The `why` names each missing id and the migrations that provide it, and says they are not on any route from the database's contract to the target. The fix says to add a migration on that route with a `dataTransform` with that `invariantId`; for a database already at the target, reuse the advice the policy refusals give (`migration new --from <hash>`, and the emit-around step when that contract is not the emitted one). No retargeting text anywhere. The payload keeps `spaceId`; the dry run's old payload shape (`{ spaceId, missing }`) changes, which needs a release note and upgrade instructions.
- `migration status --to <ref>`, database at the ref's contract with ids missing: the headline says data changes are pending and gives `db migrate --to <ref>` (`buildStatusHeadline`). `missingInvariantsFinding`'s next action names `--to <ref>`.
- `MIGRATION.PLAN_ORIGIN_FORKS`: a migration that starts and ends at the origin's contract does not count as leading away from it, in `outgoingDestinations` (`plan-resolution.ts`). Tests: data-only migration created before and after a real migration, and an origin with both a data-only migration and a real fork (still warns).
- A test asserts, for each of the four sites, that no output suggests retargeting or changing the ref, and that the dry run's and status's errors equal the deploy's for the same inputs.
- Docs: error reference for `NO_INVARIANT_PATH`, `MISSING_INVARIANTS`, `PLAN_ORIGIN_FORKS`; ADR 208 "Invariant-aware migration routing" (two ADRs share the number): `INVARIANTS_PENDING` corrected to `MIGRATION.MISSING_INVARIANTS`; the subsystem doc's recovery table; the shipped skill where it quotes these messages.

Validation: touched test files, typecheck, lint, `pnpm check:upgrade-coverage`; upgrade instructions for the dry run's payload change.

Decided while building: when every required id is on some route but no one route provides them all, `meta.missing` is empty and the `why` names each id with its migrations. `db migrate` was given the emitted contract's hash (`emittedContractHash`), since with `--to <ref>` it runs against the ref's contract and its advice must say whether to emit first. The deploy's extension spaces now get the extension advice, as `db init` and `db update` do. The fix's migration on every route is one from the target's contract to itself.

### Slice 3: commands for a ref's ids, and promotion

Outcome: a ref's ids can be added, deleted and promoted with the CLI, and are sorted in every ref file.

Acceptance criteria: spec 1 to 7, and 14 for its docs.

Work:

- `migration ref invariant add <ref> <id>...` and `delete <ref> <id>...`, modelled on `orm/ref/policy/` (rewrite only the ref file with `readRef`/`writeRef`; refuse the `head` ref, an unknown ref and an invalid file with the existing errors; not part of the control API). `add` refuses an id no migration on disk provides with `MIGRATION.UNKNOWN_INVARIANT`, listing the provided ids, with the fix "if you just wrote the `dataTransform`, run its `migration.ts` with `node`, then `add` again". Both report the ids changed and that no database was changed; `--json` carries the ref and the ids changed. `delete`'s help says a refused deploy is no reason to use it.
- Source check in the CLI's tests, scanning `cli/src` and `migration/src`: no file names `ref invariant delete` except the command, its mount and the `UNKNOWN_INVARIANT` builder. Model it on the existing policy-command source check (ADR 334).
- `MIGRATION.UNKNOWN_INVARIANT`'s advice: write the `dataTransform` and run its `migration.ts`, or for a typo `ref invariant delete` the misspelt id and `add` the right one; list the provided ids.
- `printRefDocument` (`migration/src/formats/ref/versions.ts`) writes ids sorted, so every ref writer does.
- `migration ref set <a> <b>` with `<b>` a ref: `<b>`'s hash and the union of both refs' ids, `<a>`'s policies kept, output names the ids added. Do it in `executeRefSetCommand` (`control-api/operations/ref.ts`), not `advanceRef`, which `db migrate --advance-ref` and `db sign` also use. Any other form of `<b>`: ids unchanged. `<a>` not existing yet: gets `<b>`'s ids.
- Docs: ADR 350 (reserved; check again before opening) for the commands, sorted ids, promotion's union, why `--advance-ref` does not carry ids, and the exception to "no advice deletes an id"; amends ADR 176's "edited manually"; ADR 218's table of ref writers. Subsystem doc (refs, command synopsis, `--advance-ref`), domain doc's verb list and verb table, glossary Ref and Invariant, error reference `UNKNOWN_INVARIANT`, CLI help, README, output schemas; the pull request states its kind of change and says promotion now changes ids and sorting reorders older ref files on their next write; upgrade instructions for promotion's change. The shipped skill where it says ids are typed into the JSON or that `ref set` keeps a ref's ids, staying out of the merge section prisma/orm#31511 adds.

Validation: touched test files, typecheck, lint, `pnpm lint:deps`, `pnpm check:upgrade-coverage`, one `pnpm build` before typecheck, `doc-review` on the docs.

Conflicts with slice 1: both edit `orm/family.ts`, `orm/output/registry.ts`, the subsystem doc, glossary, domain doc, error reference, CLI README and the skill. Whichever merges second merges `main` in and keeps both changes.

## When it is done

Manual QA of the merge scenario with commands only, close-out, and a mail to ovid-86 listing what merged, the CLI changes, and every change to `skills/prisma-8/`.

## Follow-ups

- `writeRef` has no lock and can reuse its temporary file name, so two ref writers running at once can lose an update. Older than this project and shared by every ref writer; found in slice 3's code review.

- In plain (non-terminal) output of `db migrate --dry-run`, the arrow after the longest migration name is two columns right of the others. Older than this project; found in slice 1's manual QA.

## Revisions

- 2026-12-21, after the plan review: file pointers corrected; ADR numbers 349 and 350 reserved; `migration status` without a database keeps refusing (spec revised); retry advice in `ref-resolution.ts` added to slice 1; release notes replaced by the repository's pull request conventions and upgrade instructions.
