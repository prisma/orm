# #30131 feat(postgres,sqlite): add typed temp table creation in transactions

Base `main`, author `paulwer`, opened 2026-08-25, signed off. Conflicts with `main` (paths have moved). CI never approved. Reopened from prisma/prisma-next#836, closed in the repository move.

**What it changes.** About 3,100 added and 1,500 removed lines across the SQL runtime, both facades, Supabase, the ORM client and e2e tests: `tx.tempTable(...)` with `from`/`append`, transaction pre-commit hooks, streaming prepared queries, and a spec under `projects/`. The diff also renames public ORM methods that `main` still has under their current names: `limit` to `take`, `offset` to `skip`, `createAndCount` to `createCount`, and the same for update and delete. So it is not one logical change, and as written it would break every caller of those methods.

**Safety.** Source, tests, a spec. No workflow, script, manifest or lockfile changes. Nothing addressed to a reviewer.

**Direction.** On prisma-next#836, `aqrln` (admin) wrote on 2026-07-07: "I think the feature is great and I'd like to get it finished and merged", and set conditions (no custom names, cleanup through `Symbol.asyncDispose`, `ON COMMIT DROP` where supported). Since then the project intent records Will's 2026-10-22 statement that the core does not take features that extension or user space can provide (`docs/design/00-purpose/project-intent.md`). This PR adds hooks and a new surface to the SQL runtime itself. Whether temp tables are core, or an extension on top of a smaller runtime hook, needs a decision.

**Checks.** Not a fix. Tests added, not executed.

**Other points.** Stale against three months of `main`, so it needs a near rebuild. It has waited on us since 2026-08-25, and the author pinged twice.

**Verdict: Blocked on us.** Will (with `aqrln`, who supported it) decides whether this lands in the core or as an extension. Then it needs splitting: the runtime hook first, then temp tables, with the method renames removed.

**Draft reply (after the decision):**
> Thank you for carrying this over from prisma-next, and sorry it has waited so long. `main` has moved a lot since August, so this needs rebuilding, and before you do that we want to agree its shape: the smallest change the runtime needs, and whether temp tables sit on top of it as an extension. The diff also renames `limit`, `offset` and the `...AndCount` methods; please leave those out, as they would break existing callers and are a separate decision. We'll follow up here with the shape we agree on.
