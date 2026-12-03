# Slice 5a: the framework publishes only the names someone outside it uses

One pull request. It is the first of four, one per GA platform package: the framework, then the SQL family, the PostgreSQL target and the toolchain. The project's purpose and rules are in [../spec.md](../spec.md). Slice 3 ([3-platform-paths.md](3-platform-paths.md)) decided which import paths stay; this slice decides the names on them.

## Why

`@prisma/orm-framework` publishes 1,422 names on 65 paths, plus the 915 that its 4 package-level paths (`components`, `contract`, `config`, `errors`) publish again by combining their subpaths: 2,337 pairs of path and name, as `api.txt` lists them, and 1,372 distinct names. From 8.0 each is promised until Prisma 9. A first count found that about half of the platform packages' names are imported by nothing outside their own package. Each of those is a promise with no user, and removing one after 8.0 needs a major version.

## The test for a name

A name stays published, as GA, when any of these holds. The first that holds is recorded as its reason.

1. **A generator writes it.** A file Prisma writes (`contract.d.ts`, a migration, a type snapshot, a file from `prisma orm init`), today or in an earlier release, imports it.
2. **An application or the user documentation uses it.** Example applications, this repository's user docs and skills, upgrade guides, and the docs site (prisma/web). A name reached through a facade's forwarded path counts as the framework's name.
3. **Another published package of ours imports it.** Any import from a different published package, whatever that package's maturity: a family, target, extension, facade or the toolchain. An outside author building the same kind of package needs what ours need. This includes imports by workspace name (`@internal/contract/types`) that the build maps to the published path.
4. **An outside product of ours imports it**: Composer, the `prisma` tool (prisma-cli), the control plane, create-prisma.
5. **A kept name's declaration names it.** A type that a kept export's signature names (a parameter, options or return type, a base class) stays, so a user can write the type they are passing or receiving. The API check already holds its shape to the promise through the kept export; publishing its name adds no further promise.

Otherwise the name stops being published. Where a below-GA package of ours is the only user of a name, and the name exists only for a seam of that package (as Supabase's members of `SqlRuntimeBase` did in slice 3), it gets the Early Access prefix instead (`ea_foo`, `Ea_Foo`). That is a judgment per name, recorded with its reason; the default for any cross-package user is rule 3.

## How a name stops being published

Behaviour does not change. For each name to remove:

- **Nothing imports it at all, outside its own module's tests:** drop its `export`. If the declaration is then unused, delete it. Tests that imported it import it from the module file directly, or are deleted if they only tested an unused declaration.
- **Only its own workspace package imports it:** drop it from the workspace package's entrypoint under `exports/`, and the importers use a relative import.
- **Another workspace package inside `@prisma/orm-framework` imports it:** move it to a workspace subpath that `shells.ts` does not list, so it stays reachable by workspace name but is not published. Reuse an existing unlisted subpath where one fits. A new subpath name says what the module is, never "internal".

Code in `packages/1-framework` changes only by removing, moving or renaming exports. No concept is added or changed.

## Also decided in this slice

- **The wiring paths that a package-level path re-exports.** `@prisma/orm-framework/contract` re-exports entrypoints such as `contract/validate-once`, kept in slice 3 because the last release re-exported them. Each such entrypoint's names go through the same test: names that pass stay, on their own path; the package-level path stops re-exporting a module whose names all fail.

## What the pull request carries

- A name-level census, `audit/name-census.mjs`, that lists for every name of every path of the four GA platform packages who imports it, by the categories above, and which kept declarations name it. It reads the outside products and prisma/web from shallow clones under `wip/repos/`, as `census.mjs` does. The SQL family, target and toolchain pull requests reuse it.
- `audit-names/framework.md`, generated: one row per name with its decision and reason, and a hand-written override file for decisions the census cannot make (Early Access seams, rule 5 judgments). A check fails when the table disagrees with `api.txt` or the census.
- One break record per removed or renamed name, in `api-breaks.json`, whose reason says what the import changes to: a published path that exports the same declaration, or "no longer published" with the guide's name.
- A pending upgrade guide for extension authors listing each removed name and its new home where one exists. Slice 3's upgrade script lists imports of names with no home; extend its tables rather than adding a second script, if that stays simple.
- `api.txt` regenerated, the plan's status line, and this file's "Decided while building" section.

## Done when

- Every published name of `@prisma/orm-framework` passes one of the five tests or carries a level prefix, and the generated table says which, with evidence.
- The API check passes, with each break recorded.
- CI is green and a drive code review of the final commit is clean.

## Decided while building

- **The census follows re-exports to the declaring module.** An import from a facade's forwarded path, a facade module's `export … from`, or a package-level path the build makes from its subpaths (`contract`, `components`, `config`, `errors`) counts for the module that declares the name. A package-level path's names follow their modules' rows in the table.
- **An entrypoint's `export *` of a whole path is not a use of every name.** The five facades' `contract-types` modules write `export type * from '@internal/contract/types'`. Counting that as a use would keep every name of the path whatever its users, which is what this slice judges; the names it passes on count when something imports them through it. A named re-export (`export { x } from`) counts under test 3, because someone chose that name. For the framework this changes no decision, since every name of `contract/types` passes another test; `name-dispositions.mjs` holds the switch.
- **Release notes and upgrade guides count for test 2 only when no other test holds.** They often name an old name to record what changed, so another test is the stronger reason. One framework name, `components/control#timestampNowControlDescriptor`, is kept by them alone.
- **Test 5 keeps a named type on the declaration's own path when it is exported there**; otherwise any kept row of that name satisfies it, and if there is none, every path that exports it is kept. The signatures of the other GA packages count too, where that package declares no name of its own by that word.
- **A generator's import requirements count under test 1.** The emitters and migration renderers write imports from data (`{ moduleSpecifier, symbol: 'Contract' }`), not from text, so the census reads each `symbol:` string in package source and follows it through every facade path, as well as reading the generated files in the repository.
- **The census reads api.txt as it was at the commit this slice started from and as it is now**, so a removed name keeps its row, and `build-name-audit.mjs --check` fails while api.txt still publishes a name the table removes.
- **Names only below-GA packages use stay GA under test 3.** 38 framework names have no user but below-GA packages of ours, such as the MongoDB family. None is a seam of one package, as Supabase's members of `SqlRuntimeBase` were; each is a general helper an outside family or target author would want. So none gets the Early Access prefix. The table marks them "below-GA packages only".
- **The census counts the users each name had at the commit this slice started from.** It reads the repository's files at that commit, not the working tree, so moving an import to a workspace subpath, or deleting a test of a removed name, does not change a name's evidence. A whole-path import, such as a `vi.mock` of a path, reaches every name the path published then.
- **Imports by other framework workspace packages moved to unpublished subpaths.** 14 names had such users. Each subpath says what it holds: `framework-components/authoring-namespaces`, `control-stack`, `execution-stack`, `number-classifier`, `psl-parsing`, `runtime-abort` and `written-value`; `contract/enum-maps` and `execution-hash`; `errors/enum-codec-errors`; `ts-render/ts-template-text`; `utils/result-combinators`; and psl-parser's existing `test` subpath. `shells.ts` now lists the published subpaths of `errors`, `framework-components` and `ts-render`, and a test in `publish-surface` checks that every subpath of a framework package is published except these. Tests in other packages that imported a removed name (`instantiateExecutionStack` is the one with most users, 58 files, mostly tests of the SQL runtime and the integration tests) import it from these subpaths too. No declaration moved between packages.
- **A declaration nothing uses after its export goes is deleted**: `AdapterPackRef`, `DriverPackRef`, `EmitContractResult`, `IntrospectSchemaResult`, `MismatchCause`, the five `PslDefault…`, `PslIndexConstraint`, `PslReferentialAction` and `PslUniqueConstraint` types and `flatPslCompositeTypes` in framework-components, `diagnosticFromSpan` in psl-parser, `IndexDef` in contract-authoring and `ReturnSpec` in operations. A name whose module still uses it keeps its module-level `export`; only the entrypoint stops exporting it.
- **The build found three names the five tests missed, kept by override in `name-dispositions.mjs`.** The shell build fails when a published declaration file, or code another package bundles, imports a subpath the framework does not publish. `UnionToIntersection` (`utils/types`) is named by psl-parser's published declarations through a type they do not export, which the census cannot see. psl-parser's declaration files import the module that declares `PslDiagnosticCode`, so it stays on `components/psl-ast`. The PostgreSQL facade bundles a copy of psl-parser's `interpret` module, which imports `unknownTypeChoiceArgumentMessage`, so it stays on `components/authoring`. That copy exists because the facade lists `@internal/psl-parser` as a development dependency; making it a dependency would let the name go, and belongs with the work on how packages import each other.
- **Package-level paths keep re-exporting every module.** No module that `components`, `contract`, `config` or `errors` combines lost all its names, so each keeps re-exporting all of them, and each loses only the names its modules lose. `contract/validate-once` and the other wiring paths keep their names: each passes a test.
- **The upgrade guide is new, not an extension of slice 3's.** Slice 3's guide and its script shipped in release 8.0.0-rc.26, so there is no pending guide to extend. The new pending guide, `framework-names-an-extension-uses`, has no script: 30 names move to another path with the same declaration, which the guide's table gives, and the others have no new home, so an extension author must change the code either way.
- **Break records.** The framework's `api-breaks.json` gets one record per removed name and test, 202 in all, counting the package-level paths. The five facades forward `components/runtime` whole, so each gets a record for the four names that path lost. The facades also held 13 records each, made against release 8.0.0-rc.25, for framework paths they no longer forward; their reasons said the framework path "publishes the same module", which stopped being true for names this slice removes. They no longer apply to the last release, so they are deleted, as `api:compat` advises for such records. The `value-sets.json` entry for `AggregateInputMatch`, no longer published, goes too.

