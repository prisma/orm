# #29484 fix(adapters): use the reported column for NullConstraintViolation meta (P2011) (v7, matingathani)

**What it changes.** For a PostgreSQL NOT NULL violation (`23502`), `adapter-pg`, `adapter-neon` and `adapter-ppg` take the column name from the error's `column` field instead of parsing `detail` with the regex meant for unique violations, which never matches. The P2011 message then names the column instead of "(not available)".

**Safety (step 0).** Three adapters' error mapping, their unit tests, and a functional suite that adds a NOT NULL constraint with `ALTER TABLE`. Safe.

**Line and scope.** Base `v7`. A fix, in scope.

**Four checks.**
1. No linked issue. The PR body states the symptom; a missing issue is a process gap only.
2. Bug in current source: `packages/adapter-pg/src/errors.ts:112-120` on `v7` applies `/Key \(([^)]+)\)/` to `23502`'s `detail`, which reads "Failing row contains (…)". `adapter-neon` and `adapter-ppg` (`errors.ts:53-61`) do the same.
3. Right layer: yes. PostgreSQL reports the column in `error.column` (`error.details.column` for `ppg`); `ppg` already reads `details.column` for other codes.
4. Tests: unit tests for column present and absent in all three adapters, and the functional suite `driver-adapters/null-constraint-target`, which `tensordreams` fixed so it reaches the database. They fail without the change. CI fully green on 2026-07-27.

**Step 6.** The other adapters already extract a column for their NOT NULL errors (`mariadb`, `planetscale`, `mssql`, `libsql`, `better-sqlite3`). All three PostgreSQL adapters are covered. #29349 adds the matching `meta.constraint` field; the two complement each other and neither needs the other to merge. #31227 also edits these three `errors.ts` files, so expect a textual conflict.

**Mechanics.** Conflicts with `v7`. No commit signed off; two non-merge commits are by `tensordreams` and need his own sign-off.

**Wait.** On 2026-11-19 our team account asked for DCO sign-off; eleven days without a reply. One reminder is fair.

**Verdict: Blocked on contributor** — DCO sign-off only.

**Draft reply**

> Hi @matingathani, a gentle reminder: this fix is ready apart from the DCO sign-off (`git rebase --signoff origin/v7`, then force-push). We will sign off our own commits and resolve the conflict with `v7`.
