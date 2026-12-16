# Spike: imports across a published package boundary by published name

Question: can one package of a published package import another published package's code by its published name, such as `@prisma/orm-framework/contract/types`, instead of `@internal/contract/types`, and what does that change? Run on 2026-12-15 on branch `reduce-exported-apis-published-name-imports`, from main at 0f913a345b plus the toolchain slice. The spike change was reverted; this file records what it showed.

## What was tried

The SQL family's `@internal/sql-contract` (`packages/2-sql-family/1-core/contract`) had 94 imports of framework code by `@internal` names in `src/`, all of paths the framework publishes. A script using `platformEntrypointOf` rewrote each to its published name, and the package declared `@prisma/orm-framework` as a dependency.

## 1. What breaks

Resolution: inside the workspace `@prisma/orm-framework` resolves through pnpm's link to `packages/9-public/@prisma/orm-framework`, whose exports point at the shell's built `dist`: the bundled `.mjs` and `.d.mts`, never `src`. So a package that imports it type-checks and runs against the framework's published build.

How the dependency is declared matters. As a `dependency`, the SQL family shell's build fails its manifest check (`checkShellManifest` in `packages/0-config/tsdown/shell-build.ts` expects the shell to list every dependency of its internal packages, and lists the framework only as a peer). As a `devDependency` alone, tsdown bundles the framework shell's declarations into `@internal/sql-contract`'s own `dist`, and the family package's build fails with TS2742 ("cannot be named without a reference to …/sql-contract/dist/components__authoring…"). As a `peerDependency` plus `devDependency`, the build passes. The real change would need that pair in every converted package, and the manifest check taught that a shell is a sibling, not a dependency.

Build order: turbo then builds the framework shell before `@internal/sql-contract`, since the shell is now its dependency. There is no cycle, but every converted internal package now waits for the whole shell it imports to be built, which lengthens the build's critical path: framework packages, framework shell, family packages, family shell, targets, target shell, facades.

Type-checking breaks badly. Type-checking `@internal/sql-contract` and its dependents gave 21,665 errors in 62 packages: 10,776 in `test/integration`, 4,481 in `sql-orm-client`, 1,152 in the PostgreSQL facade, 1,128 in `sql-builder`, and the rest spread out (most common: TS4111, TS18048, TS2344, TS2345). The cause is two declarations of every framework type: the internal packages' `dist` and the framework shell's bundled `.d.mts`. TypeScript treats them as different types, so every package that still names framework types by `@internal` name and passes them to `@internal/sql-contract`, or receives them from it, fails. The package's own test files fail too (`test/arktype-second-copy.test.ts`, `test/check-expressions.test.ts`), since tests still import the framework by `@internal` name.

Tests at run time: two of the package's test files (17 tests) pass. But a converted package loads the framework shell's bundled copy of framework code, while unconverted packages and tests in the same process load the internal packages' copy. Module state, `instanceof` checks and symbols are then not shared between the two copies. These two files did not hit that; a wider run would.

Editor feedback: go-to-definition from a converted package lands in the shell's bundled `.d.mts` chunks (the framework shell has 119 `.d.mts` files and 79 declaration maps). A change to framework source reaches a converted package only after the whole framework shell is rebuilt, not just one internal package.

## 2. `@internal` references in the package's own declarations

After its build, `@internal/sql-contract`'s 51 `.d.mts` files name `@prisma/orm-framework` 31 times and no framework package by `@internal` name. The `@internal` names left are its own shell's: `@internal/sql-schema-ir` (5) and itself (1). So for one package's own declarations, the conversion works.

It does not remove either workaround. The restated stars of prisma/orm#31266 (`entryModuleSource` in `shell-build.ts`) restate a type-only star to any external module, not only to one written with an `@internal` name: as its comment says, the declaration bundler keeps `export type *` only for a star to an external module written in the entry module. A star to `@prisma/orm-framework/…` is still a star to an external module, so the restatement stays. The plan's statement that #31266's restated stars can go is wrong. `rewriteInternalModuleNames` becomes unnecessary only once no package in any shell names another shell's package by `@internal` name: after the whole conversion, not per package.

## 3. No package imports its own published name

No source file under `packages/*/src` imports its own published package's name today (0 found). The conversion would not create such imports, since `platformEntrypointOf` maps a same-shell import to the importing shell, which the rewrite leaves alone.

## 4. What a lint rule would flag today

The rule: map each source file to the published package whose `dir` contains it (from `shells.ts`), and flag an `@internal/…` import whose `platformEntrypointOf(specifier).shell` is another published package. Today that flags 3,448 imports in 964 source files, and 2,490 in 745 test files of those packages. The 1,364 files under `test/` and `examples/` with `@internal` imports belong to no published package, so the rule as written would not see them, yet they too would clash with converted packages.

Re-exports: non-facade source has 46 `export … from` statements that re-export another published package's code. By `api.txt`, the four GA platform packages publish 78 names re-exported from another package (SQL family 46, PostgreSQL target 16, toolchain 16, framework 0), and all non-facade published packages together 227, extensions and below-GA packages included. The plan's 93 predates slices 5a to 5d.

## 5. psl-parser and the PostgreSQL facade

The premise no longer holds. The PostgreSQL facade lists `@internal/psl-parser` only as a development dependency, and only its tests import it. Its build holds no psl-parser code: neither `unknownTypeChoiceArgumentMessage` nor psl-parser's interpret functions appear in `@prisma/orm-postgres`'s `dist`. The SQL and MongoDB family shells import psl-parser by its published name, `@prisma/orm-framework/psl-parser/interpret`. Nothing needs to change in the facade's dependencies.

What follows: `unknownTypeChoiceArgumentMessage` is used only by psl-parser, in the framework's own published package. The override in `name-dispositions.mjs` that keeps it "for the build" can go, and the name can move to an unpublished framework subpath with a break record, as any name only its own package uses. That is a small change and should land before 8.0, so the name is not promised until Prisma 9.

## 6. Recommended shape

The import rule cannot land package by package: a converted package's types clash with every package that still imports the same code by `@internal` name, so the change has to cover every boundary at once. That means rewriting about 7,300 imports (source, tests, and test and example projects), declaring each published package as a peer and development dependency of every internal package that imports it, teaching the shell manifest check that, and accepting a longer build and slower editor feedback. It changes nothing in what any published package exports or promises.

Recommendation: split step 6. Before 8.0, do the part that changes what 8.0 promises: the rule that only a facade re-exports another package's names (78 names in the GA platform packages to keep with a reason or remove, with break records and guides as in slices 5a to 5d), and `unknownTypeChoiceArgumentMessage`. After 8.0, as internal work with no effect on the published surface, do the import conversion in one pull request by codemod, or drop it in favour of a build check that no built shell's declarations name a workspace package and that no type-only star is lost, which is the failure #31266 fixed.

Risk to 8.0: doing the import conversion before 8.0 is high risk for no change users can see. The re-export rule and the psl-parser follow-up are of the size of slices 5a to 5d and fit before 8.0.
