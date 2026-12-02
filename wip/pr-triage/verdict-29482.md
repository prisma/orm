# #29482 fix(adapter-mariadb): ensure TIMESTAMP reads and writes use UTC regardless of server timezone (v7, matingathani)

**What it changes.** For pools the adapter creates itself, the MariaDB adapter now forces the connection option `timezone: 'UTC'`, both for a config object and a connection string, overriding any value the user set. Writes stay offset-free; reads keep labelling the session string as UTC.

**Safety (step 0).** Adapter source and unit tests. Safe.

**Line and scope.** Base `v7`. A fix, in scope.

**Four checks.**
1. Issue #29096 is open and filed by someone else.
2. Bug in current source: on `v7` the adapter reads `TIMESTAMP` with `dateStrings: true`, so the driver returns the session-zone wall clock, and `mapRow` appends `Z` as if it were UTC; writes send a UTC wall clock with no offset, which the server reads in the session zone.
3. Right layer: yes, the adapter's connection settings.
4. Tests: unit tests check that `timezone=UTC` is set for both config shapes. They show the option is passed, not that reads and writes come out right against a non-UTC server; there is no functional test. CI green on 2026-07-24 except `🧪 / Lint`.

**Gaps.**
- An externally supplied pool is left alone (`normalizeConfig` only runs for adapter-owned pools), so users who pass their own pool keep the bug. The doc comment says so, but the behaviour differs by how the adapter is built.
- Forcing the session to UTC also changes what `NOW()` and `CURRENT_TIMESTAMP` return in raw SQL and in database defaults, and it silently overrides a `timezone` the user set on purpose.
- Whether the `mariadb` driver's `timezone: 'UTC'` sets the session `time_zone` as the PR assumes is not shown by any test here. Needs CI against a non-UTC server.

**Needs a decision before merge.** As with #29481, the two bugs cancel out on one non-UTC server, so Prisma 7 has stored shifted `TIMESTAMP` values. After this change those rows read back shifted. Overriding the user's `timezone` setting is a second product question.

**Mechanics.** Mergeable. No commit signed off (the one `tensordreams` commit is a merge, so exempt).

**Wait.** No DCO request was posted on this PR; the last word was `tensordreams` on 2026-07-24. On us.

**Verdict: Blocked on us** — the shipping decision above, then the DCO request.

**Draft reply (after the decision)**

> Thank you for this, and sorry for the long wait. We want to fix this. One thing only you can do: the repository now requires a DCO sign-off on every commit (see CONTRIBUTING); please run `git rebase --signoff origin/v7` and force-push. We will add a functional test against a non-UTC server and a release note explaining that existing `TIMESTAMP` rows written on non-UTC servers will read differently.
