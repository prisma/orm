# #29470 fix(adapter-mariadb): handle SET column type in mapColumnType and mapRow (v7, matingathani)

**What it changes.** The MariaDB adapter maps a `SET` column to text and joins the array the `mariadb` driver returns for a `SET` value back into the comma-separated string Prisma expects. It detects `SET` by the dedicated wire type or by the `SET` flag (`1 << 11`) on a `STRING` column.

**Safety (step 0).** Adapter source, unit tests and a new functional suite that creates a table with `$executeRaw`. Safe.

**Line and scope.** Base `v7`. A fix, in scope.

**Four checks.**
1. Issue #29398 ("Prisma v7 Maria/MySQL SET type issue") is open and filed by someone else.
2. Bug in current source: `packages/adapter-mariadb/src/conversion.ts` on `v7` declares `MariaDbColumnType.SET` (line 33) but `mapColumnType` only handles `ENUM` (line 95), and `mapRow` passes the driver's array through, which the data mapper rejects ("Expected a string").
3. Right layer: yes, the adapter's type conversion. `2048` is MySQL's `SET_FLAG`.
4. Tests: unit tests in `conversion.test.ts` for both wire shapes, empty set, null and a non-`SET` array, plus the functional suite `driver-adapters/mariadb-set-type`. They fail without the change. CI green on 2026-07-24 except `🧪 / Lint`, likely the branch being behind.

**Step 6.** `adapter-planetscale` receives `SET` values as strings over HTTP, so it has no array to join. No other MySQL-family adapter.

**Mechanics.** Mergeable. No commit signed off; two non-merge commits are by `tensordreams` and need his own sign-off.

**Wait.** On 2026-11-19 our team account asked for DCO sign-off; eleven days without a reply. The contributor is active elsewhere on GitHub (2026-11-10), so one reminder is fair before closing.

**Verdict: Blocked on contributor** — DCO sign-off only.

**Draft reply**

> Hi @matingathani, a gentle reminder: this fix is ready apart from the DCO sign-off (`git rebase --signoff origin/v7`, then force-push). We will sign off the commits we added. The same applies to your other open pull requests here. If you would rather not, just tell us and we will close them with thanks.
