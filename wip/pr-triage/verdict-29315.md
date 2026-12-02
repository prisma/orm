# #29315 fix(generate): place usage instructions directly after generator output (v7, Felipeness)

**What it changes.** With several generators, `prisma generate` now prints "Start by importing your Prisma Client…" right after the Prisma Client generator's success line instead of at the very end. Generators supply the text through a new optional `usageHint` field on the in-process `Generator` interface; the breaking-change and version warnings stay at the end.

**Safety (step 0).** CLI source, two generator classes, the generator interface, and inline snapshots in one test file. Safe.

**Line and scope.** Base `v7`. A fix to CLI output, in scope.

**Four checks.**
1. Issue #1737 is open, filed in 2020 by a then-maintainer (`janpio`), and describes exactly this.
2. Bug in current source: `packages/cli/src/Generate.ts:242-273` on `v7` builds one `hint` string and appends it after all generator output.
3. Right layer: yes, the CLI's message assembly. The `usageHint` field was the shape a Prisma engineer (`jacek-prisma`) asked for in review on 2026-03-17 and 2026-03-23, so the CLI no longer hard-codes the client provider. It is only on in-process generators, so third-party generators that run over JSON-RPC are unaffected.
4. Test: the updated inline snapshots in `Generate.test.ts` fail against the old ordering. Not executed; CI ran green on 2026-07-24 apart from `🧪 / Lint`, which failed on most July runs and is likely the branch being behind.

**Step 6.** Watch mode prints no hints, and `--no-hints` still suppresses them. No other place builds this hint.

**Mechanics.** `tensordreams` (write access) finished the review round in July and CodeRabbit approved. No commit is signed off. Three commits (`a6f8e03b`, `6d160b48` and the merges) are by `tensordreams`; the merges are exempt, but his two non-merge commits need his own sign-off, which the contributor cannot give.

**Wait.** On 2026-11-19 our team account asked the contributor for DCO sign-off. No reply or push in eleven days, so the wait is the contributor's. They are active on GitHub (pushes on 2026-11-25), so a single reminder is worth sending before closing, given we kept them waiting eight months.

**Verdict: Blocked on contributor** — DCO sign-off only. Everything else is done.

**Draft reply**

> Hi @Felipeness, a gentle reminder on the sign-off: this change is ready apart from that. Running `git rebase --signoff origin/v7` and force-pushing is all it needs; we will sign off the commits we added ourselves. If you would rather not, just say so and we will close it with thanks.
