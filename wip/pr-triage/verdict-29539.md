# #29539 fix(migrate): stabilize migrate diff when config has no datasource

Base `v7`, author `narcilee7`, opened 2026-05-07. Commits by the author and by `tensordreams` (write), none signed off.

**What it changes.** `SchemaEngineCLI` always passes `--datasource` to the schema engine, sending `{}` when the config has no datasource. Adds a `migrate diff --from-empty --to-schema` test with no datasource in the config, and a note in `AGENTS.md`.

**Safety.** Source, one test, one fixture schema, one doc line. Nothing addressed to a reviewer.

**Checks.**
1. Issue #29062 is open, filed by someone else (`antonio-ivanovski`), with several confirmations. The reporters' workaround is to add a dummy datasource to the config, which is what this change does for them.
2. Bug present: `packages/migrate/src/SchemaEngineCLI.ts:389` on `v7` passes `--datasource` only when `this.datasource` is set.
3. Right layer: yes, the place that builds the engine's arguments.
4. Test: the new test passed in CI in July (all Migrate jobs green). Nobody showed it fails without the fix. Not executed here.

**Gaps.** The issue describes an intermittent failure (one run in 15), but a missing required argument should fail every time. The change matches the workaround, so it probably fixes the reported case, but the intermittency is not explained. The July `Lint` failure cannot be read (logs expired); three unrelated PRs failed `Lint` the same day, which points at the base branch then, not this change.

**DCO problem in our own request.** On 2026-11-19 `wmadden-electric` asked the author to run `git rebase --signoff`. That adds the author's sign-off to `tensordreams`' commit `19215f8d5` too, and the DCO check compares the sign-off with the commit author, so it would still fail. The team has to sign off its own commit, or drop it and re-add it as a new signed commit.

**Verdict: Blocked on contributor.** We asked for sign-off on 2026-11-19 and got no reply in 11 days, so the wait is theirs. We want the fix, and it is one line.

**Next step.** Post one short correction: the author signs off only their own commit, and we handle `tensordreams`' commit. If there is no reply in a week, close warmly and land the one-line fix in a team PR that credits them.

**Draft reply:**
> Small correction to our last note: you only need to sign off your own commit (`83b414c67`). The commit `tensordreams` added is ours, and we'll sign that one ourselves. If you can add your sign-off and force-push, we'll take it from there. Thanks again for tracking this down.
