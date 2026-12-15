# Slice 5d: the toolchain publishes only the names someone outside it uses

One pull request, the last of four. The method is in [5-framework-names.md](5-framework-names.md); the SQL family ([5-sql-family-names.md](5-sql-family-names.md)) and the PostgreSQL target ([5-postgres-target-names.md](5-postgres-target-names.md)) settled more cases. This slice applies it to `@prisma/orm-toolchain` and does not repeat it. Where the toolchain raises a case none of those files settles, decide it the way they would and record it below.

## What is different here

- **Outside products are the main users.** prisma-cli builds the `prisma` command from the toolchain, and Composer and the control plane import it too. Test 4 decides most names here, so refresh the clones under `wip/repos/` before the census and record each one's commit. A name an outside product imports stays even when nothing in this repository uses it.
- **Generated and user-written files.** Files `migration new` and `migration plan` wrote into users' repositories, and the config files users write, may import toolchain names (`cli/migration-cli`, `cli/config-types`, `vite-plugin-contract-emit`). Check every release's templates, not only today's (test 1), and the docs and examples for config files (test 2).
- **`migration-tools/package`.** Slice 3 kept it because the package-level `migration-tools` path re-exported it in the last release. Its names go through the same tests; if all fail, the package-level path stops re-exporting the module, and the path itself is judged like any other.
- **Narrow entry points.** The CLI loads toolchain code on every command. The rule from the earlier slices holds: code a narrow entry point or the runtime loads must not import a fallback subpath that would load code it does not otherwise need.
- **The branch starts from the PostgreSQL target branch,** whose pull request is in the merge queue. Merge main once it lands and take the census baseline from that main commit.

## What the pull request carries

As before: `audit-names/toolchain.md` from the census, overrides in `name-dispositions.mjs`, records in `api-breaks.json` for the toolchain and for any facade that forwards its paths, a pending upgrade guide for whoever loses a name, shipped guides corrected where they name a removed name, `api.txt` regenerated, `shells.ts` entries for new unpublished subpaths, the plan's status line, and this file's "Decided while building" section. If an outside product imports a name this slice removes, it is not removed: test 4 keeps it.

## Done when

- Every published name of `@prisma/orm-toolchain` passes one of the five tests or carries a level prefix, and the generated table says which, with evidence.
- No shipped upgrade guide names a name this slice removes without saying what to do instead.
- The API check passes, with each break recorded.
- CI is green, including the merge queue's integration tests, and a drive code review of the final commit is clean.

## Decided while building
