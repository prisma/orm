# #29948 refactor: spell control characters as escapes, and lint for raw ones

Base `main`, author `veksa`, opened 2026-08-10, signed off. Conflicts with `main`. CI never approved. No reply from us yet.

**What it changes.** Replaces a raw NUL byte in a SQL contract validator and a raw BEL byte in an emitter test with escapes, and adds `scripts/lint-control-bytes.mjs` with tests, a `lint:control-bytes` script, and a step in `.github/workflows/ci.yml` that runs it.

**Safety.** Touches `.github/workflows/ci.yml`, root `package.json` and `scripts/`. Read line by line. The workflow step runs only the new in-repo script; no trigger, permission or secret changes. The script calls `execFileSync('git', ['ls-files', '-z'])` with fixed arguments; the test creates a throwaway git repo in a temp directory. No network, no install hook. Benign.

**Checks.**
1. No issue. Process gap only.
2. Partly fixed on `main` already: the NUL in the validator is gone (`packages/2-sql-family/1-core/contract/src/validators.ts`). The raw BEL is still in `packages/1-framework/3-tooling/emitter/test/domain-type-generation.test.ts:118`, and a new raw ESC byte has appeared since in `packages/1-framework/3-tooling/cli/src/utils/formatters/tone-markup.ts:69` (a comment). So the mistake recurs, which is the case for the lint.
3. Not a bug fix; a tooling change.
4. The lint has 7 unit tests. Not executed, needs CI.

**Direction.** Adding a CI step is a maintainer decision about the CI pipeline (`docs/oss/pr-triage.md` step 0; `CLAUDE.md` "Ask first: changes that affect CI").

**Verdict: Blocked on us.** Will decides whether we want the new CI lint. Recommendation: yes. It is cheap, and a new raw byte has landed since August, so it would already have caught one.

**If yes:** the contributor rebases, drops the validator hunk (already fixed), and escapes the byte in `tone-markup.ts`.

**Draft reply (if we want it):**
> Thank you for this, and sorry for the wait. We'd like the check. Since you opened this, `main` already fixed the NUL in `validators.ts`, and a new raw ESC byte has landed in a comment in `packages/1-framework/3-tooling/cli/src/utils/formatters/tone-markup.ts`, so your check would fail there. Could you merge `main` in, drop the `validators.ts` change, and write that byte as an escape? Then we'll run CI.
