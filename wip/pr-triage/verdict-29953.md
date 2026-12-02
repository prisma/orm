# #29953 feat(sql-orm-client): add upsertAll bulk write terminal

Base `main`, author `veksa`, opened 2026-08-10, signed off. Conflicts with `main`. CI never approved. No reply from the team; one comment from `daltino` (read permission, so a bystander).

**What it changes.** Adds `db.orm.<Model>.upsertAll(rows, { conflictOn, update })`, one `INSERT ... ON CONFLICT ... DO UPDATE SET col = EXCLUDED.col` for many rows. `update: []` becomes `DO NOTHING`, and conflicting rows are then missing from the result. About 830 lines with tests and a skill update.

**Safety.** Source, tests, one skill file. Nothing addressed to a reviewer.

**Direction.** A new public ORM method, so it needs a direction call (`docs/oss/pr-triage.md` step 5). For it: it completes a symmetry (`create` / `createAll` exist, `upsert` exists, `upsertAll` does not), it is one statement as ADR 003 requires, and the issues it cites (#10362, #4134) show demand. Nothing on the steering list rules it out. Against, as written:
- Its surface does not match today's `upsert()` on `main` (`packages/3-extensions/sql-orm-client/src/collection.ts:2251-2310`): there `conflictOn` is a unique-criterion object and `update: {}` returns the existing row by assigning a conflict column to itself; here `conflictOn` is a list of column names and `update: []` drops the conflicting rows from the result.
- `main` has moved a long way since August: `createAll` gained conflict options, MTI variants, namespaces, `WriteConfigure`, and MySQL and MariaDB targets that have no `RETURNING` and need the ADR 164 fallback. None of that is covered.

**Checks.** Not a fix. Tests: 13 added, not executed, needs CI.

**Verdict: Blocked on us.** Will decides whether we want `upsertAll` and what its surface is. Recommendation: say yes in principle, and ask for a rebuild on `main` whose options and empty-update behaviour match `upsert()`, with MySQL coverage.

**Draft reply (if yes):**
> Thank you for this, and sorry it waited so long. We'd like a bulk upsert: it fills the gap next to `createAll`, and it is one statement. `main` has changed a lot since August, though, and two things need to line up with today's `upsert()`: `conflictOn` there takes a unique criterion rather than column names, and `update: {}` returns the existing row rather than leaving it out. Could you rebuild it on current `main` with the same options and behaviour as `upsert()`, and cover MySQL and MariaDB, which have no `RETURNING`? Happy to answer questions here as you go.
