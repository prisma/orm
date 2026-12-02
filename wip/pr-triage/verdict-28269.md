# #28269 chore: engine version as catalog (v7, dulmandakh, draft)

**What it changes.** Moves the Prisma engine package versions in eight `package.json` files to `catalog:` entries in `pnpm-workspace.yaml`, building on the pnpm catalog added in #28236.

**Safety (step 0).** I read every manifest hunk and the lockfile hunk. Only version specifiers change to `catalog:`; no install hooks, no scripts, and every lockfile entry still resolves to the same registry version. Safe.

**Line and scope.** Base `v7`. Tooling work is in scope (ADR 295, amended 2026-11-20).

**Can it be merged?** No. The work it builds on no longer exists on `v7`:

- The catalog itself was reverted in #28271 (commit `423b585078` on `v7`). Today `v7`'s `pnpm-workspace.yaml` has no `catalog` section and no package uses `catalog:`. This diff adds entries to a `catalogs:` lockfile section that is gone.
- The engine version it pins (`6.18.0-2.ba26…`) is long out of date; `v7` is on `8.1.0-1.d1b3f377…` (`packages/engines/package.json:21`).
- The reasons for the revert still hold, as our team account wrote on 2026-11-20: prisma-engines CI builds some of this repository's packages in its own pnpm workspace with no catalog, and `scripts/ci/publish.ts:662` (`getEnginesCommitHash`) reads the engine commit hash from the literal `@prisma/engines-version` value, which `catalog:` would break at release time.

**Mechanics.** Draft. No DCO sign-off. Conflicts. No CI ran.

**Wait.** On 2026-11-20 we said we would leave it open as blocked on prisma-engines. Nobody has planned that prisma-engines change, and for a maintenance line it buys little. An open pull request that cannot move only makes the queue harder to read.

**Verdict: Close.** It depends on reverted work and on a cross-repository change we do not plan to make for Prisma 7. Say plainly that this reverses what we wrote ten days ago.

**Draft reply**

> Thank you for this, and sorry for the mixed messages. Last week we said we would leave this open until prisma-engines can resolve pnpm catalogs. Looking again, the catalog this builds on was reverted from `v7` in #28271, and we have no plan to change prisma-engines' build for the Prisma 7 maintenance line, so this cannot move forward. We are closing it rather than leaving it open indefinitely. Your other tooling changes have been a real help to the `v7` branch, thank you.
