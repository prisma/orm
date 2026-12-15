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
