# Plan: the application declares the PostgreSQL extensions its database needs

**Spec:** [spec.md](spec.md)

## Status

| Slice | State | Pull request |
| --- | --- | --- |
| 1. Signature writes remove leftover rows | Spec in review | |
| 2. pgvector, PostGIS and citext stop carrying a contract space | Spec in review | |
| 3. ParadeDB, in `prisma/orm-extension-paradedb` | Not started | |

## Order

Slice 1 merges first: without it, removing the packages' spaces leaves every release-candidate database with a signature row that `db verify` reports and `db update` refuses. Slice 2 follows and can ship in the same release. Slice 3 follows slice 2's release.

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
