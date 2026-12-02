# #29586 feat(migrate): add --no-hints flag to migrate deploy and migrate status

Base `v7`, author `Leestex`, opened 2026-05-24. Commits by the author, `aqrln` (a merge) and `tensordreams`, none signed off.

**What it changes.** Adds `--no-hints` to `prisma migrate deploy`, `prisma migrate status` and the `prisma migrate` parent command. The flag hides the "Prisma schema loaded from" line and the "Datasource ..." line, and is added to shell completions. Four tests.

**Safety.** Source, completions and tests. Nothing addressed to a reviewer.

**Scope.** This is a feature on Prisma 7: it adds a CLI option. It mirrors `prisma generate --no-hints` (`packages/cli/src/Generate.ts:109` on `v7`). `wmadden-electric` wrote on 2026-11-19 that we want it. Issue #23192 (filed by `janpio`) asks for a broader `--silent`.

**Checks.**
1. Issue #23192 is open.
2. On `v7` both commands always print the datasource line.
3. Partial. The PR description lists three noisy lines, but "Loaded Prisma config from prisma.config.ts." comes from `packages/config/src/loadConfigFromFile.ts:186`, outside the command, so it still prints with `--no-hints`. The tests miss this because they call the command class directly.
4. CI from 2026-07-21: all three `Migrate` jobs and both Windows/macOS jobs failed after the last commit. The logs have expired, so the cause cannot be checked. It must be re-run before merge.

**DCO.** Same problem as #29539. Our 2026-11-19 instruction would add the author's sign-off to `tensordreams`' commit `48012d36d`, and the DCO check would still fail. We sign that commit ourselves. The `aqrln` merge commit is skipped by DCO.

**Verdict: Blocked on contributor.** No reply in 11 days to the sign-off request.

**Next step.** Post one correction saying the author signs off only their four commits. If they do, re-run CI, fix the `Migrate` failures, and decide whether the flag should also hide the config line.

**Draft reply:**
> Quick correction to our last note: you only need to sign off your own four commits. The completions commit `tensordreams` added is ours, and we'll sign that one ourselves. Once you've force-pushed, we'll re-run CI and finish it. Thank you!
