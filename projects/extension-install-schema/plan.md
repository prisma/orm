# Plan: the application declares the PostgreSQL extensions its database needs

**Spec:** [spec.md](spec.md)

## Status

| Slice | State | Pull request |
| --- | --- | --- |
| 1. Signature writes remove leftover rows | Merged | prisma/orm#31495 |
| 2. pgvector, PostGIS and citext stop carrying a contract space | Merged | prisma/orm#31495 |
| 3. ParadeDB, in `prisma/orm-extension-paradedb` | Built; waits for an ORM development build with #31495, then gets its upgrade test | branch `morgoth-84/no-contract-space` |

## Order

Slices 1 and 2 ship in one pull request, prisma/orm#31495: without slice 1, removing the packages' spaces would leave every release-candidate database with a signature row that `db verify` reports and `db update` refuses. Slice 3 follows once an ORM development build carries them.

The framework change (signature writes remove leftover rows) was agreed in the design discussion before slice 1.

## Manual QA (project DoD)

Real PostgreSQL 17 (Homebrew, local; pgvector and citext available, PostGIS not installed here, so PostGIS QA needs another server or is covered by its integration tests in CI):

1. Upgrade path: a database set up by the last release candidate with pgvector and citext, upgraded per spec requirement 1.
2. A role with a schema of its own name on the search path; placement in `extensions`, in `public`, and `extensions` off the search path.
3. Removing a configured extension with a contract space (the monorepo example's audit package).

## Close-out

- [ ] Verify the project DoD in the spec
- [ ] ADRs 212, 312, 321 and subsystem docs 6 and 7 carry the decisions
- [ ] Update row 18 of `planning/plan.md` and `evidence.md` on `planning/prisma-8-ga`
- [ ] Delete `projects/extension-install-schema/`
