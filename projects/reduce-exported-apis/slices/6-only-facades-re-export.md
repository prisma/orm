# Slice 6a: only a facade re-exports another package's names

One pull request. It is the part of step 6 in [../plan.md](../plan.md) that changes what release 8.0 promises, so it lands before 8.0. The spike ([../spikes/published-name-imports.md](../spikes/published-name-imports.md)) showed the other part, importing other packages by their published names, cannot land one package at a time and changes nothing users see; it is not in this slice.

## Why

Every name a GA package publishes is promised until Prisma 9. A name re-exported from another package is promised at a second path, and hides which package owns it. A facade is the exception: there is one per database, an application installs one, and forwarding the platform's paths is what it is for.

## What changes

- **Re-exports of another package's names leave every published package that is not a facade.** The spike counts 78 such names on the four GA platform packages (SQL family 46, PostgreSQL target 16, toolchain 16) and 227 across all non-facade published packages, extensions included. Each one goes, unless a test of the method in [5-framework-names.md](5-framework-names.md) keeps it at that path: chiefly test 1, a file we generated earlier imports it there (stored migration files import `MigrationCLI` from `target/migration`), or test 4, an outside product imports it there. Each kept re-export is listed with its reason.
- **Supabase's `runtime` stops re-exporting `IsolationLevel`.** Applications that use Supabase already depend on the PostgreSQL facade and import it from there.
- **`unknownTypeChoiceArgumentMessage` stops being published.** Slice 5 kept it only because the PostgreSQL facade's build was thought to bundle psl-parser; the spike shows it does not, and only psl-parser uses the name. It moves to an unpublished subpath.
- **A lint rule in `lint:deps`** fails on a re-export of another published package's names from a package that is not a facade, unless the line is listed with its reason.
- **To decide while building:** the facades re-export about 20 names into their own wiring paths, such as `runtime`, that a forwarded path such as `family-runtime` already carries. Check what the `prisma orm init` template and the examples' application code import before removing any.

## What the pull request carries

As in slice 5: break records on each package and facade that loses a name, a pending upgrade guide for extension and application authors with detection, shipped guides corrected, `api.txt` regenerated, the plan's status line, and this file's "Decided while building" section.

## Done when

- No published package that is not a facade re-exports another package's names, except the listed ones, and `lint:deps` enforces it.
- The API check passes, with each break recorded.
- CI is green, including the merge queue's integration tests, and a drive code review of the final commit is clean.

## Decided while building

- **What leaves.** The platform packages and extensions stop publishing 103 re-exports of another package's names, counted by `api.txt` row (a package-level path counts again): MongoDB family 20, SQL family 40, toolchain 14, the four SQL targets 5, 6, 10 and 0 (PostgreSQL, MySQL, SQLite, MariaDB), the MongoDB target 7, and Supabase 1. The framework stops publishing `unknownTypeChoiceArgumentMessage` on 2 paths. The facades forward some of those paths whole, so their paths lose 140 names in all. Every name but `unknownTypeChoiceArgumentMessage` stays published, with the same declaration, by the package that declares it.
- **What stays, and why.** 66 re-exports stay, listed with their reasons in `packages/9-public/re-export-exceptions.json`: the migration authoring names of each target's `target/migration` (test 1, stored migration files), `RelationKeys`, the PostgreSQL target's `JsonValue` and the MariaDB adapter's `CodecTypes` (test 1, generated `contract.d.ts` files), the SQL family's `Scalars` and `Shape` and the MongoDB family's `EnumTypeHandle` (test 4, an outside product), the toolchain's `APP_SPACE_ID` (test 4, Composer), and the MongoDB family's `Scalars` and `Shape` (test 2, the docs site tells MongoDB applications to import them from `@prisma/orm-mongo/family-contract`). The contract said "chiefly test 1 or test 4"; test 2 keeps a name only when the documentation that teaches it is outside this repository. Where this repository's own docs taught a re-exported name, the docs now name the owner's path instead: `Log` becomes `RuntimeLog` from `components/runtime` in the PostgreSQL, SQLite and Supabase READMEs and the skill, and `BsonValue` comes from `@prisma/orm-mongo/value`.
- **`FutureCase` and `NonExhaustive` stay on extensions.** The shell build adds them to every facade and extension entry (ADR 242 and ADR 341). The lint allows them by the package's kind, from `entryTypeReexports` in `shells.ts`, not by an exception.
- **The lint reads `api.txt`, not source.** `scripts/lint-only-facades-re-export.mjs`, run by `lint:deps`, reads each published package's `<path>: export <name> from <other package>` lines, so it sees a re-export however the source writes it, including through a package-level path the build makes. It also fails on an exception whose re-export is gone.
- **The facades' wiring re-exports stay.** The facades make 42 re-exports into their own paths, such as `runtime`, `serverless`, `config`, `control` and `contract-types`, that a forwarded path also carries. The rule is for packages that are not facades, and these paths are what applications import: the examples import `param` from `runtime`, and the skill and the docs site teach `isStructuredError` and `IsolationLevel` from `runtime`. The others (`BigNumber`, `ControlClient`, `RequiredCapabilities`, `InteractiveTransactionsCapability`, `PostgresFullTextMethods`, `MysqlPoolOptions`, `MongoBinding`, `JsonValue`, and MariaDB's names for the MySQL facade's types) are types of the facade's own functions' options and results. Removing any would break an application for no gain, so none is removed.
- **`Log` was the framework's `RuntimeLog` under another name.** The SQL family's `runtime` no longer re-exports it; its records and guides say to import `RuntimeLog`.
- **Some facade paths lose names no facade path forwards.** `family/control`, `relational-core/ast`, `migration-tools/spaces`, MongoDB's `family-runtime` and `orm` lose names declared in `@prisma/orm-framework/components/control`, `components/codec`, `components/execution` and `utils/simplify-deep`, which the facades do not forward. Nothing outside the platform imports any of them through a facade, so the application guide sends an application to `@prisma/orm-framework` and we add no forwarded path.
- **The psl-parser premise did not hold.** The PostgreSQL facade does not bundle psl-parser, as the spike found. `unknownTypeChoiceArgumentMessage` moves to the framework's unpublished `type-choice-messages` subpath, which psl-parser imports.
- **About 590 existing break records get new fingerprints only.** A record's fingerprint covers the declarations its export uses as `api.txt` prints them, and a used declaration that was re-exported now prints from its owner. Their reasons are unchanged. The rc.25 records that listed where each name of a removed path went drop the names that moved again, and point to this change's guide.
