# Handover: Prisma's own database tables

Written 2026-11-30 by laozi-26, the session that ran this project until now. Read this first, then [plan.md](plan.md), [design.md](design.md) and [amendments.md](amendments.md).

The previous session's full transcript, with every discussion with Will: `/Users/will/.claude/projects/-Users-will-Projects-prisma-orm--claude-worktrees-ga-compat-own-tables-96dcc8/004278cb-a8d4-46d1-94b5-7134a91ab825.jsonl`. It is long. To find Will's own words, filter for user messages: `jq -r 'select(.type=="user" and (.message.content|type)=="string") | .message.content' <file>`.

## What the project is for

Prisma 8 keeps tables of its own in every database it manages: which contract each contract space was signed with, the database's policies, the migration ledger, and (on PostgreSQL) the contracts those migrations moved between. Before this project they were created with `CREATE … IF NOT EXISTS` and never changed, so a release that needed a new column failed. The GA compatibility policy says that from `8.0.0` no upgrade within Prisma 8 fails because of these tables, and their names cannot change within Prisma 8. This project makes that true. It must land before `8.0.0`. It is GA compatibility project 7, inside the GA compatibility stream led by the session thucydides-56 (`local_3a52179f-44ee-4909-a23c-6e30572e1937`), which also holds the GA release plan and rollout checklist. Linear: TML-3978 (stays open until the other databases are done).

## Decisions so far, with their reasons

Each is open to challenge on evidence, like the rest of the design.

- **Prisma's tables are a contract space the target package carries** (id `_prisma`), with migrations, applied by `db init`, `db update`, `db migrate` and `db sign` before anything else, committed separately. Reason: a reader can fall back to an old table name but not to a missing column, so the tables must be migrated before they are read. Cost, accepted and recorded in ADR 320 and 339: a refused command has still brought Prisma's tables up to date. ADRs 338 and 339.
- **Names begin with `prisma`, no leading underscore, the same on every target.** PostgreSQL schema `prisma`; tables `signatures`, `config`, `ledger`, `contract`; on other targets `prisma_signatures`, `prisma_config`, `prisma_ledger`. Will decided this firmly ("drop the underscore everywhere"); do not propose `_prisma` as a schema name again. The space id stays `_prisma` because it is not a database object and must not collide with an extension's space name, which begins with a letter.
- **Signatures and config are separate tables.** A signature is per contract space; the policies are per database. Both table locations are fixed for all of Prisma 8 because every release reads the `_prisma` row of `signatures` before it knows which form the tables are in.
- **Users must not have to do anything for Prisma to work.** Will, 2026-11-30: "It must not be necessary for users to do ANYTHING to work with prisma. If Supabase is giving them shit advice that's counterproductive, that's their problem." So no doc tells users to change roles or search paths; Prisma's own SQL names its schemas.
- **Release candidates' migrations of these tables are squashed at GA**, and 8.0 must still recognise every hash a release candidate's database may have recorded. Recorded in the plan and sent to thucydides-56 for the GA release plan.

## Where it stands

| Slice | State |
| --- | --- |
| 1. PostgreSQL: Prisma's tables become a contract space, applied first; schema renamed to `prisma` | Merged in prisma/orm#31234 (2026-11-30) |
| 2. PostgreSQL: `marker` split into `signatures` and `config` | Merged with #31234 (reviewed as prisma/orm#31242) |
| 3. The framework reads the database's config on its own, not as `meta.policies` on the app signature | Merged in prisma/orm#31287 |
| 4. Rename "marker" to "signature" in error codes and messages | Merged in prisma/orm#31297 on 2026-11-30. The client option is `verifyContractSignature`. Prisma CLI, Composer and Console still need a search for the old flag, JSON fields and codes before the release that ships it |
| 5. SQLite, MySQL, MariaDB, MongoDB get the same tables and names | SQLite merged in [prisma/orm#31317](https://github.com/prisma/orm/pull/31317); MySQL and MariaDB merged in [prisma/orm#31321](https://github.com/prisma/orm/pull/31321); MongoDB merged in [prisma/orm#31429](https://github.com/prisma/orm/pull/31429), which also renames `CONTRACT.PRISMA_SPACE_BEHIND` to `CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND` with `spaceId` as its only payload |
| 6. Prisma Studio reads `prisma` | Done: prisma/studio#1615, released in Studio 0.37.0. Console still has to move to 0.37.0 |
| 7. Storing contracts becomes a feature every target can provide, with a setting | Designing with the operator |
| 8. Where an extension pack's extension is installed | Not started; see below |
| 9. Remove the contract signature fields no target uses | Merged in [prisma/orm#31434](https://github.com/prisma/orm/pull/31434). `ContractSignatureRecord` has only `storageHash`, `profileHash`, `updatedAt` and `invariants`, and `DATABASE_POLICIES_META_KEY` is gone |
| 10. Studio and the Console explain a database that stores no contracts | Not started |

### Next work

Slice 7 (being designed with the operator: storing contracts as a feature every target can provide, with a setting), then slice 10 (Studio and the Console), then slice 8. Slice 9 removed the contract signature fields no target used. Slice 5 is done on every target: each keeps the database's policies in a config table or collection of its own, so deleting the application's signature no longer resets them, and `situation` is gone from the behind error's payload.

### Slice 8, extension placement

Will chose the direction earlier: the project declares the extension in a named namespace of its own contract, and the pack keeps declaring it in `unbound` as a requirement checked against the search path ("option 2"; option 1 was "not acceptable"). Two implementations were offered: (a) the project's placement runs before the packs' migrations (changes the framework's apply order, ADR 212 and ADR 321), recommended because it works for every extension; (b) the project moves the extension afterwards with `ALTER EXTENSION SET SCHEMA`, which fails for extensions that cannot be moved, such as PostGIS. Will has not chosen. Do not raise it before the plan reaches slice 8: Will was angry that the previous session kept bringing it up ahead of the plan's own order.

### Rollout steps held by the GA stream lead

Sent to thucydides-56 for the GA release plan: squash the release candidates' migrations of Prisma's tables; follow Supabase's Prisma guide by hand with Prisma 8 and get it changed (its custom `prisma` role probably lacks `CREATE` on the database, and its name puts the `prisma` schema first on its search path). The second message was queued, not confirmed read; check that the GA plan has both.

## How to work here

- Will's global rules in `/Users/Shared/claude-shared/CLAUDE.md` apply. Above all: plain English, brief; no question UI; run every build, install, typecheck, multi-package lint and test through `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock <command>`; never run whole test suites or whole-repo builds in a loop; integration test files run one at a time from `test/integration` with `pnpm test <path>`; never write to `/tmp` (use the gitignored `wip/`).
- Drive process: implementers Opus/medium, reviewers Opus/high; `/drive-code-review` on every slice; manual QA ([manual-qa.md](manual-qa.md), reports in [manual-qa-reports/](manual-qa-reports/)); a fresh-reader review of every PR title and description; write the spec, plan and PR text yourself.
- Act as the `wmadden-electric` bot. Push to the `bot` remote (`git push bot <branch>`). Commit with `git commit -s --trailer "Signed-off-by: Will Madden <madden@prisma.io>"` and end messages with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Update PR bodies with `gh api -X PATCH repos/prisma/orm/pulls/<n> -F body=@file`; `gh pr edit` fails under the bot. PR descriptions need a `## API changes` section naming each changed package in backticks with a reason, or the "API changes named" check fails. Put `Agent: <name>` above the closing line.
- After opening a PR: Auto-fix on, auto-merge once approved, and watch the merge queue yourself (a background loop on `mergeQueueEntry`), because ejections are frequent while `main` moves fast. Re-queue after fixing an ejection.

### Recurring mechanics, and the tools for them

`main` moves fast, so merging it into a branch often conflicts in `packages/9-public/@prisma/*/api-breaks.json` and changes hashes. Tools in [tools/](tools/):

- `tools/merge-api-breaks.py <file>...`: run during a merge with conflicts in `api-breaks.json`. It keeps `main`'s entries, adds sentences this branch added, keeps this branch's new entries and drops ones this branch removed. Then `git checkout --theirs` each conflicting `api.txt` and run `pnpm api:update`.
- `tools/fix-fingerprints.py <api-compat log>`: after `pnpm -s api:compat --only <packages> > log`, copies the "to record it" fingerprints into the existing records. Re-run `api:compat` after; a "recorded break is no longer a break" problem means delete that record.
- Prisma's own contract: source `packages/3-targets/postgres/1-target/src/contract.prisma`, config `packages/3-targets/postgres/2-adapter/prisma-tables.config.ts`, emit with `pnpm emit:prisma-tables` from the adapter package. If the storage hash changes: replace the old hash in `migration.ts`, `refs/head.json` and the snapshot import in `test/prisma-tables-first-migration.test.ts`; refresh the snapshot with `node projects/prismas-own-tables/tools/refresh-snapshot.mjs <migrations dir> <src dir>` (and delete the old snapshot folder); re-emit the migration with `pnpm exec tsx ../1-target/migrations/20261126T1200_create_prisma_tables/migration.ts --config prisma-tables.config.ts` from the adapter; format with `pnpm -C packages/3-targets/postgres/1-target lint:fix`. If only the profile hash changes, refresh the snapshot only.
- `pnpm api:sets` checks every exported set of values is open or declared in `packages/9-public/value-sets.json`; framework sets are declared `pending` with a `recommended` status.

## Known gaps, recorded for later slices

- Done in slice 5: on SQLite, MySQL and MongoDB the policies are no longer kept in the application marker's `meta.policies`, and a corrupt application signature no longer blocks the policies read.

- Done in slice 5: SQLite and MySQL no longer read policies from a `meta` column.
- For a role named `prisma`, a pack's extension installed without a schema lands in the schema `prisma`. Slice 8.
- No manual QA has covered an extension space through the upgrade (the QA setup has no extension installed).
- Seen in manual QA on 2026-11-30, not caused by this project and not fixed: after a policies-only run, `db update` prints `⚠ control policy suppressed: namespace "__unbound__" — namespace '__unbound__' has effective control 'external' but declared 'external'`, a warning that says two equal things differ. And `migration status` on a database with tables but no application signature says "2 pending — run `prisma db migrate`", which would replay the first migration over existing tables.
- Accepted, 2026-11-30: commands that have not read the database's policies still suggest `db sign` where it may be refused (`db verify`'s missing-signature and hash-mismatch errors, `db init`'s failed-precheck advice, `db update`'s advice before it reads the policies, the snapshot advice). `db verify` must not read `prisma.config`, and the `db sign` refusal they lead to says the truth (report the database to its owner), so the user is not sent in a circle. The state needs a PostgreSQL database with a migrate-only `config` row and no application signature, which only a hand-deleted row produces.
- From manual QA, 2026-11-30, not done: the corrupt-signature advice depends on the database's change policy, and the command line has no plain way to show a database's policies (`migration status` shows them only as a difference from a ref given with `--to`). A way to print them would help; `db verify` itself must not read `prisma.config`.
- From manual QA of the rename, 2026-12-01, not fixed there: `db verify --marker-only` now fails as an unknown flag with no hint (no alias, by decision; the upgrade script rewrites it), and the CLI's "did you mean" for a near-miss suggests the camelCase `--signatureOnly`, which is not the flag's name; `migration status` says "Up to date" on a database with no signature while also saying migrations are left to apply.
- From the design review of the rename, 2026-12-01, left for slice 5 because it reshapes these: MongoDB's `SignatureOperations` also holds the config read and the ledger writes; `SignatureSwapFailure` has kinds about policies; the destination type of a signature write carries `databasePolicies`. Also not done: the same value has two shapes in `--json` (`signatureHash` at the top of `db migrate --json`, `signature: { storageHash }` elsewhere), and error payloads say `signatureHash` in some codes and `signatureStorageHash` in others; three record types describe one record (`ContractSignatureRecord`, `ContractSignatureRecordLike`, `SpaceSignatureRecord`). All freeze at `8.0.0`.
- Telemetry sends flag names, so `marker-only` is reported as `signature-only` from the release that ships the rename; any dashboard that filters on the old value lives outside this repository.
- A role that may not read `prisma.ledger` gets `CONTRACT.SIGNATURE_READ_FAILED` from `migration status` and `migration log`, with advice naming `prisma.ledger` and the grant. Its summary still says "Could not read the contract signature", because the summary is fixed in the framework's error constructor. A code or summary of its own for the ledger is a public error-code change, left for a later decision.
- A defect found during the rename and left as it was before it: `migration status --json` prints hints such as `Run '{bin} db sign' …` with the `{bin}` placeholder unfilled. The CLI engine fills the placeholder in diagnostics and in summary and list blocks, never in a document's `data`, and the command handler has no access to the CLI's name. An integration test (`cli.migration-status-no-path.e2e`) parses the placeholder out, so something may depend on it; check Composer before changing it.
