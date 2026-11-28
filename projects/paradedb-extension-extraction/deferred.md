# Deferred: found during this project, belongs to other work

## The `prisma` CLI can write an older file format than the project's packages, with no warning

Found 2026-11-29 while building the new repository. `prisma@8.0.0-rc.36` depends on its own exact `@prisma/orm-toolchain` and `@prisma/orm-framework` and runs its commands from that copy. In a project whose ORM packages are a different release candidate or development build, `prisma contract emit` and the migration commands write files in the toolchain copy's format: it wrote `"schemaVersion": "1"` where the project's packages expect `"formatVersion": 1`. All of these are release 8.0, so a check that compares only the major and minor (the rule the maturity project proposes for the tool) would not catch it.

ADR 329 already records that the tool carries its own copy, and the maturity project proposes the tool's version rules as their own project. This belongs there: the tool's check has to cover a stored-format difference within one minor, not only a different minor. Until then, the new repository overrides the CLI's two dependencies (see slice 2 and 3 in [plan.md](plan.md)).

## The deep entrypoints an outside extension relies on

The export-reduction work (reducing what the packages export, and renaming paths that contain "internal", before GA) should know what the ParadeDB package imports, because it is the first extension outside this repository. The list is in the new repository's `DEVELOPING.md` after slice 2; it includes `@prisma/orm-framework/utils/internal-error`, `@prisma/orm-framework/utils/structured-error`, `@prisma/orm-family-sql/family/control`, `@prisma/orm-family-sql/relational-core/ast`, `@prisma/orm-family-sql/relational-core/expression` and `@prisma/orm-toolchain/migration-tools/spaces`. Give the list to that work when slice 2 merges.
