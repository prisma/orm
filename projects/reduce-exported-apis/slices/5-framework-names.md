# Slice 5a: the framework publishes only the names someone outside it uses

One pull request. It is the first of four, one per GA platform package: the framework, then the SQL family, the PostgreSQL target and the toolchain. The project's purpose and rules are in [../spec.md](../spec.md). Slice 3 ([3-platform-paths.md](3-platform-paths.md)) decided which import paths stay; this slice decides the names on them.

## Why

`@prisma/orm-framework` publishes 1,544 names on 69 paths. From 8.0 each is promised until Prisma 9. A first count found that about half of the platform packages' names are imported by nothing outside their own package. Each of those is a promise with no user, and removing one after 8.0 needs a major version.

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
