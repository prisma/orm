# #28122 chore: CI - build - reusable workflow artifacts (v7, dulmandakh)

**What it changes.** Adds a `Build` workflow that caches `.turbo` per commit, and moves the Bundle size workflow from `pull_request` to `workflow_run: [Build]` so it reuses that cache.

**Safety (step 0).** I read all three files. No `pull_request_target`, no `permissions:` change, no new `secrets.*`, no new scripts, no network fetch. The new `actions/cache` step only writes a cache scoped to the pull request. Safe to run.

**Line and scope.** Base `v7`. Tooling work on Prisma 7 is in scope (ADR 295, amended 2026-11-20; `docs/oss/versioning.md`).

**Is the change correct?** No, and it cannot be made correct by updating the branch. Our team account explained why on 2026-11-20, and I agree after reading the diff:

- A `workflow_run` workflow always runs the copy on the default branch, which is now `main` (Prisma 8). So Bundle size would either never run for `v7` pull requests or would measure Prisma 8. It would also lose the pull request context that `size-limit-action` needs to post its comment.
- The `.turbo` cache only helps `pnpm run build`. Most jobs call the setup action with `skip-tsc: true`, which runs `pnpm -r run dev` and bypasses turbo, and no other workflow waits for `Build`, so nothing can rely on its cache.
- The new matrix tests Node 18. `v7` requires `^20.19 || ^22.12 || >=24.0` (root `package.json`).

**Mechanics.** No DCO sign-off on either commit. Conflicts with `v7`. No CI ever ran.

**Wait.** Our comment of 2026-11-20 was the last word. Ten days without a reply, so the wait is the contributor's.

**Verdict: Close.** The design does not work for `v7`, and the fix is a different design, not an edit to this one.

**Draft reply**

> Thank you again for this, and for your patience while we went back and forth on it. As we wrote last week, the `workflow_run` trigger runs from the default branch, which is now Prisma 8, so this setup cannot measure `v7`'s bundle size, and the turbo cache would not reach the jobs that call `pnpm -r run dev`. Because the fix would be a different design rather than an update to this branch, we are closing this one. If you would like to try a version that caches within the same workflow run, we would be glad to review it as a new pull request against `v7`.
