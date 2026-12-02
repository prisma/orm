# Handover: Database change policies

Written 2026-12-02 by loggins-98, ahead of a rate limit. It replaces the earlier handovers in this file. Delete this file at project close-out.

## Where things stand

All the ORM work is merged. The ORM release that carries the last ORM slice, 8.0.0-rc.26, was being published when this was written. What is left is the Composer slice that applies policies, mounting the ref policy commands in the `prisma` CLI (another session is doing it), and the project close-out.

## Read these first

1. **The previous session's transcript** (loggins-98, 2026-11-24 to 2026-12-02: taking over, building and merging the ref policy commands, the CLI dev publish failure they caused):
   `/Users/wmadden/.claude/projects/-Users-wmadden-Projects-prisma-orm--claude-worktrees-database-change-policies-handover-463a4b/096e1ff9-717f-4f10-a050-306a2ba44f32.jsonl`
   Subagent transcripts are in the folder of the same name, under `subagents/`. Will's own messages: `jq -r 'select(.type=="user" and (.message.content|type)=="string") | .message.content' <file>`. The file is outside your worktree; if your rules stop you reading it, ask Will to copy it in.
2. **Earlier transcripts**, listed with what each covers in the git history of this file (`git log -p -- projects/database-change-policies/handover.md`). The design session and slice 1 are under the macOS user `will`.
3. **Design documents**, in this order:
   1. [`design.md`](design.md): the incident, why two policies, scenarios, prior art, alternatives, and the follow-ups to file at close-out.
   2. [ADR 320 — Databases record a change policy and a data protection policy](../../docs/architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md).
   3. [ADR 334 — A person changes the policies a ref declares by hand or with migration ref policy](../../docs/architecture%20docs/adrs/ADR%20334%20-%20A%20person%20changes%20the%20policies%20a%20ref%20declares%20by%20hand%20or%20with%20migration%20ref%20policy.md).
   4. [ADR 307 — No recovery resets or drops a database](../../docs/architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md).
   5. [`spec.md`](spec.md) (requirements and project definition of done) and [`plan.md`](plan.md) (the slices).
   6. The ORM's documentation of refs and the "Database policies" section of the [Migration System doc](../../docs/architecture%20docs/subsystems/7.%20Migration%20System.md). Read them before making any claim about refs: an earlier session was corrected for not doing so.

## What the project is

On 2026-10-15 an agent deploying to a shared development database got "no migration path" and proposed resetting the database. The rule we took from it: never reset a database; it can always be moved with migrations or `db update`.

So each database records how it may change, and every command obeys it:

- **Change policy:** which strategies may move the database. `migrate` walks the migration graph (`db migrate`, a Composer deploy). `reconcile` applies the difference to a contract (`db update`, `db sign`). Production records `["migrate"]`.
- **Data protection policy:** `dataLoss` and `accessWidening`, each `…-forbidden`, `…-with-consent` (the default) or `…-permitted`.
- **A ref declares** the policies its database should have, in `migrations/<space>/refs/<name>.json` under `policies`. **The application space's marker records** the policies in force, under `meta.policies`.
- A command given a ref whose policies differ from the marker's refuses with `MIGRATION.POLICY_MISMATCH`. With `--permit-policy-change` (control API: `permitPolicyChange`) it checks the run against the ref's policies and writes them into the marker when the run succeeds.
- `MIGRATION.CHANGE_POLICY_FORBIDS` and `MIGRATION.DATA_PROTECTION_FORBIDS` refuse what a policy forbids. `migration plan --to <ref>` also refuses a plan the ref's policy forbids (we discussed removing that and kept it).
- `prisma migration ref policy show|set|delete` read and write a ref's `policies`. They touch no database, and no error or advice suggests them. Never write advice that encourages loosening a policy so a refused command can run.
- The policy concept lives in the framework domain (`DatabasePolicies` in framework-components). Will granted that exemption to the framework rule on 2026-10-30 because the policies are database-wide and family-agnostic. Text-building code still stays out of the framework.

## Slices

Linear project P-TML-1165.

| Slice | Ticket | Repo | State |
|---|---|---|---|
| 1. The off-graph error explains itself; nothing recommends a reset | TML-3725 | orm | Merged (orm#30866). |
| 2. Composer shows the ORM's own migrate error | TML-3726 | composer | Merged as prisma/composer#463 (2026-11-30) by the Composer session. The Linear ticket still says Backlog: check and close it. |
| 3. Policies recorded, compared, change policy enforced | TML-3727 | orm | Merged (orm#30926). Released in 8.0.0-rc.25. |
| 4. Data protection enforced | TML-3728 | orm | Merged (orm#31087, wording fix orm#31131). Released in 8.0.0-rc.25. |
| 5. Composer applies and compares policies | TML-3729 | composer | Backlog. Needs Composer on an ORM release with slice 3 (it is). prisma/composer#472 moves Composer to ORM rc.26. |
| 6. `migration ref policy show|set|delete` | TML-3959 | orm | Merged (orm#31214, 2026-11-26). In ORM 8.0.0-rc.26. |
| 6b. Mount those commands in `prisma` | — | prisma-cli | prisma/prisma-cli#420, owned by the release session (see below). |

## Other sessions working on this

- **The Composer session** (scully-11, "Composer: ORM migrate errors and ref policies design") owns the Composer work, including slice 5, and talks to Will directly. Do not report its work as this project's progress, and do not relay its routine messages to Will.
- **The release session** (blackwell-57, coordinating ORM rc.26, Composer, CLI engine and CLI releases) owns prisma/prisma-cli#420 and the CLI release 8.0.0-rc.37. It asked that nobody else cut a CLI release or run `pnpm bump-version` in prisma-cli until #420 ships as rc.37, because the ORM's rc.26 upgrade guide names that CLI version.

## The CLI dev publish failure (resolved by #420)

From 2026-11-27, dev builds of `prisma` stopped publishing. The dev publish swaps in the ORM's dev build, which had the three new commands from orm#31214. The CLI pins an ORM release without them, so `packages/cli/tests/mount-coverage.test.ts` ("mounts every command in the orm family") failed. Will does not want code in the CLI that mounts commands only when the installed ORM has them; we treat that as working around our own release process. prisma/prisma-cli#420 fixes it by moving the CLI to ORM rc.26 and mounting the commands. Two abandoned prisma-cli branches of mine are superseded by it and need nothing: `loggins-98/mount-ref-policy-commands` (local only, the rejected conditional mount) and `loggins-98/dev-publish-skip-orm-completeness` (pushed, skips the test on dev publishes, no pull request; delete it once #420 merges).

Lesson for next time: an ORM change that adds a command breaks the CLI's dev publish until the CLI mounts it. Plan the CLI pull request and the ORM release together.

## What to do next

1. Confirm ORM 8.0.0-rc.26 is on npm (`pnpm view @prisma/orm-toolchain dist-tags`) and that prisma/prisma-cli#420 merged and shipped as `prisma@8.0.0-rc.37`. If not, leave it to the release session.
2. Check TML-3726 against prisma/composer#463 and close the ticket if #463 delivered it.
3. Find out from Linear and the Composer session's pull requests whether slice 5 (TML-3729) is in progress. It is the Composer session's work, not this one's.
4. Once slice 5 merges, do the close-out, following `/drive-process` (its `close-project.md` reference, with this repository's `drive/` overlays):
   - check the definition of done in [`spec.md`](spec.md) with fresh evidence, including that a user can run `prisma migration ref policy show` from the released CLI;
   - file the items under "Follow-ups outside this project" in [`design.md`](design.md) in Linear, grouped so the work is found when it matters; TML-3743 and TML-3744 are already filed;
   - move anything long-lived out of `projects/database-change-policies/` (the ADRs already hold the decisions), then delete the folder;
   - run the final retro and land its lessons;
   - open the close-out pull request, with `/drive-code-review` and a fresh-reader review of its description first.

## How to work here

- Act as the `wmadden-electric` bot. In prisma/orm, push through the `bot` remote and commit through `mise exec --` with `git commit -s --trailer "Signed-off-by: Will Madden <madden@prisma.io>"`. No AI attribution lines.
- Never amend, rebase or force-push. Merge `main` in.
- Never run whole test suites or whole-repository builds locally. Run heavy commands through `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock <command>`, and say so in every brief.
- Never start an ORM or CLI release unless Will asks.
