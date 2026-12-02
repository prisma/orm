# #29944 fix(cli): honor the schema option in ControlClient.introspect

Base `main`, author `veksa`, opened 2026-08-10, signed off. Conflicts with `main` (the SQL family moved from `packages/2-sql` to `packages/2-sql-family`). CI never approved.

**What it changes.** Passes `IntrospectOptions.schema` from the CLI control client through `ControlFamilyInstance.introspect` (a framework interface) to the SQL family, which hands it to the Postgres control adapter.

**Safety.** Source and test files only. Nothing addressed to a reviewer.

**Checks.**
1. Issue #29923 is open, filed by `EmaToplek` (not the author). Matches.
2. Bug still present: `packages/1-framework/3-tooling/cli/src/control-api/client.ts:583-585` reads `options.schema` and discards it behind a TODO; `:596` calls `familyInstance.introspect({ driver })`. The adapter already accepts a schema (`packages/2-sql-family/9-family/src/core/control-adapter.ts:189-193`).
3. Right layer on the SQL side, but the PR adds `schema?: string` to `ControlFamilyInstance.introspect` in `packages/1-framework/1-core/framework-components/src/control/control-instances.ts:123`. Will said on the PR (2026-08-11) that `schema` cannot live in the framework domain and suggested an opaque passthrough. `wmadden-electric` then wrote (2026-08-18) that we would make that change ourselves and nothing more was needed from the contributor.
4. Two family-level tests fail without the fix, per the author. Not executed, needs CI.
6. SQLite and MongoDB ignore the option; only Postgres has schemas. The `schema` field on the published `IntrospectOptions` (`packages/1-framework/3-tooling/cli/src/control-api/types.ts:357-361`) is itself a SQL concept in a framework package.

**Direction.** Since then the repository added the rule that work never adds to or reshapes the framework domain (`.agents/rules/never-change-the-framework-domain.mdc`), which says to stop and tell the operator. An opaque passthrough is still a new field on a framework interface. The alternative that keeps the framework untouched is to take `schema` off the framework CLI's `IntrospectOptions` and let a SQL-specific entry point carry it.

**Verdict: Blocked on us.** We promised to finish it. Will needs to decide which of the two designs we use, because both touch the framework domain's public surface.

**Recommendation.** Remove `schema` from the framework `IntrospectOptions` and carry it in the SQL family's own control entry point; then this pull request closes with thanks, and the fix lands as ours.

**Draft reply (once decided):**
> Thank you again for this, and sorry for the long wait after we said we would take it from here. The fix is real. We are landing it as our own change because it has to change an interface in the framework package, and we credit you in it. I'll link it here when it is open.
