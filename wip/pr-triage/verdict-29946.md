# #29946 fix(build): handle Windows paths in the public shell build

Base `main`, author `veksa`, opened 2026-08-10, signed off. Conflicts with `main`. CI never approved. No reply from us yet.

**What it changes.** Three fixes in `packages/0-config/tsdown/shell-build.ts` so `pnpm build` works on Windows: the externals check treats a drive-letter path as a bare package name, the generated bin entry embeds a Windows path unescaped, and copy globs keep backslashes. Adds a `test` script and a small vitest setup to `@repo/tsdown`.

**Safety.** Touches build configuration (`packages/0-config/tsdown/**`, its `package.json` `test` script, a new `vitest.config.ts`). Read line by line: no install hook, no network, no dynamic process call. The `test` script only runs vitest. No lockfile change in the final diff.

**Checks.**
1. No issue. Process gap only.
2. Two of the three bugs are still on `main`: `shell-build.ts:233` still uses `/^[@a-zA-Z]/.test(id)` (a `C:\` path matches), and `:230` still passes `resolve(repoRoot, pattern)` with backslashes to a glob. The third (the bin entry) is gone: `main` no longer generates bin entries in this file (`bin: false`, `:238`).
3. Right layer.
4. Unit tests for both helpers; `win32.isAbsolute` makes them meaningful on Linux CI. Not executed, needs CI.
6. No other build file found with the same predicate.

**Direction.** A build-tooling fix on `main`. No document says contributors must build on Windows, and none rules it out. Cheap to keep.

**Verdict: Approve CI and review**, after the conflict is resolved. An agent can merge `main` into the branch, drop the bin-entry hunk (that code no longer exists), and approve CI. Check whether the package-test CI job needs a `coverage.config.json` for the new test package.

**Draft reply:**
> Thank you for this, and sorry for the slow reply. Two of the three fixes are still needed on `main`. The bin-entry part is no longer needed because `main` stopped generating bin entries in `shell-build.ts`. I'm going to merge `main` into your branch and drop that hunk, then run CI. I'll let you know if anything else comes up.
