# Implementer brief: provided capabilities kept apart from required ones

Worktree: /Users/wmadden/Projects/prisma/orm/.claude/worktrees/capabilities-database-version-a94a9d, branch `tml-capabilities-provided-apart`. Stay inside it. Do not use /tmp; put scratch files under `projects/capabilities-by-database-version/slice-provided-apart-notes/`.

## What to build

The design is `projects/capabilities-by-database-version/slice-provided-apart.md`. Read it in full first, then ADR 335 (`docs/architecture docs/adrs/ADR 335 - A contract lists the capabilities it requires.md`), and the reviews in `projects/capabilities-by-database-version/slice-provided-apart-notes/design-review-*-r*.md` for why each decision is as it is. Research maps: `projects/capabilities-by-database-version/slice-provided-apart-notes/map-*.md`, `projects/capabilities-by-database-version/slice-provided-apart-notes/pg-reference.md`.

The design is our best effort and strong guidance, not a fixed spec. Its goals are the fixed part. Check each decision against the code as you go. Where you find it wrong, incomplete or worse than an alternative, decide on evidence, build the better thing, and record what you changed and why in `projects/capabilities-by-database-version/slice-provided-apart-notes/impl-notes.md`. Stop and report back instead only if the change alters what users write or see beyond what the design says, or touches the framework domain beyond decision 1. Never build something you believe is wrong because the document says so, and never depart from it silently.

## Phase for this run

{PHASE}

## How to work

- Write or update tests before the implementation, per the repository's rules.
- Run only the test files you touch, plus typecheck and lint of the packages you touch. Never run a whole test suite, and never run a check over the whole repository to confirm a number.
- Run every command that builds, installs, type-checks, lints more than one package, or runs tests through the machine's shared lock, because many sessions share this machine and running heavy commands together has crashed it: `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock <command>`.
- Run node and pnpm through `mise exec -- ` (for example `lockf -t 3600 /Users/Shared/claude-shared/heavy-command.lock mise exec -- pnpm build`). Use `pnpm`, never `npm` or `npx`. Build with `pnpm build` (whole repo through Turbo, cached); never build a single package.
- Follow `AGENTS.md`/`CLAUDE.md` rules: no `any`, no bare `as` in production code (use `blindCast`/`castAs`), arktype not zod, no file extensions in imports, no comments where code can say it, no re-exports outside `exports/` folders.
- Commit as you go with `git commit -s --trailer "Signed-off-by: Will Madden <madden@prisma.io>"`. Stage files explicitly. No AI attribution lines (no Co-Authored-By, no "Generated with"). Never amend, rebase, squash or force-push; add commits. Do not push.
- Regenerate fixtures with the repository's scripts (`pnpm fixtures:check` tells you what is stale), not by hand, except where the design says a file is rewritten by hand.

## Report back

When the phase is done: what you built, the commits, the test files you ran and their results, every departure from the design with its reason (also in `projects/capabilities-by-database-version/slice-provided-apart-notes/impl-notes.md`), and anything left undone.
