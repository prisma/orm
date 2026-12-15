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

- **The census reads main at fc8344ef86 and fresh clones.** That is main after the PostgreSQL target's pull request, which this branch merged together with the MongoDB records change. The clones were refreshed on 2026-12-15: composer `c9d08545b1`, prisma-cli `01cb0580df`, pdp-control-plane `0167cea599`, create-prisma `28e30f0c9f`, web `caed87d991`.
- **The outside products keep what they import.** Composer imports from `cli`, `config-loader` and `migration-tools/hash`, `io`, `refs` and `spaces`; prisma-cli from `cli`; the control plane from `cli/control-api`, `cli/config-types` and `cli/init-contribution`. Every name they import stays, eight of them under test 4 alone. A check of each clone's imports against the removed names finds none.
- **Generated files import nothing this slice removes.** Migration files import the target's `migration` path through the facade, and `cli/migration-cli` removes nothing. A search of every version of the generators that wrote toolchain paths finds only paths whose names stay.
- **`migration-tools/package` stays, and the package-level `migration-tools` path keeps re-exporting it.** Its three types pass test 5: kept functions and types of `migration-tools/hash`, `io` and `aggregate` name them.
- **Names only the CLI or the Vite plugin import go to subpaths named for what they hold, and the toolchain has no fallback subpath.** In `migration-tools`: `aggregate-planning`, `aggregate-verification`, `space-planning`, `space-directories`, `migration-dirs`, `migration-files` and `ref-files`; in `cli`: `contract-emit`. The modules of `aggregate`, `io`, `refs`, `hash` and `migration-ts` have published names, so their names could not take them. The spaces and aggregate helpers come from eight small modules with free names, and one subpath per module would have made eight subpaths of one or two names each; grouping them by what they do keeps each subpath to the modules its importer uses together. The CLI loads all its commands on every run, so none of these loads code it would not load anyway. The Vite plugin now loads only the contract-emit operation, where it loaded the whole control API before.
- **`PrismaConfig` and `ContractSourceContext` leave `cli/config-types`.** Only tests imported them from there, and the same declarations stay on `@prisma/orm-framework/config/config-types`; `PrismaConfig` also stays on `config-loader`, where `@prisma/orm-better-auth` uses it. The tests import them from the framework's config package. `defineConfig` stays on `cli/config-types`.
- **`emitter/domain-type-generation` gets an entry file.** The path was the module itself, so its 23 removed names could not be dropped from an export list; `src/exports/domain-type-generation.ts` now lists the eight kept names.
- **The facades lose the same names.** `@prisma/orm-postgres`, `sqlite`, `mysql`, `mariadb` and `mongo` forward `migration-tools/aggregate`, `hash`, `io` and `spaces` whole, so each records 69 breaks, and the pending guide has an application part.
- **An end-to-end harness builds its migration edge itself.** The SQLite migrations harness in `test/e2e/framework` imported `buildFabricatedMigrationEdge` from the facade. End-to-end tests stand in for an application and do not keep a name, so the harness now writes the edge as an object.
- **Every toolchain package records its subpaths.** The shells test now covers the toolchain. `config-loader` and `vite-plugin-contract-emit` list `.`; `cli-telemetry` and `language-server` record `.` as unpublished, and the existing unpublished subpaths of `cli`, `emitter` and `migration-tools` have reasons.
- **Nine value sets go.** Their types (`ExecuteDbInitOptions.mode`, `InstalledSpacePosition` and others) are no longer published.
- **No error or refusal message names a removed name.** A search of the string literals in every package's source finds none.
- **Shipped guides.** Ten steps in nine guides, application and extension, told readers to use a removed name; each now says what to do instead, mostly to run the `prisma` command or call the control client.
- **Tests that load toolchain modules by name.** Two `vi.mock` calls named the path a moved name left and now name its new subpath; no test loads a toolchain module by a file path for a name it lost.
