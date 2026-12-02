# 31248 — fix(client): infer result types for conditional nested selections (v7, Pra-j)

**What it changes.** In the Prisma Client result type (`GetFindResult` in `Result.ts`), a `select`/`include` value like `cond ? { select: {...} } : false` (or `undefined`, `Prisma.skip`, a conditional spread) was typed as the relation's default selection. Now the field gets the nested selection's type and becomes optional when the value can omit it. Values that contain `true` keep the field required.

**Safety.** One type file and functional tests. Clean.

**Checks.**
1. #26370 is open, filed by someone else, labelled confirmed.
2. Bug is in v7: the old mapped type checks `(S & I)[K] extends object`, which a union with `false` fails, so it falls to `DefaultSelection` (`origin/v7:packages/client/src/runtime/core/types/exported/Result.ts`, top of `GetFindResult`).
3. Right place: every generator and `$extends` go through `GetFindResult`.
4. Type tests would fail without the change. Not executed; needs CI.
6. The contributor checked both generators and the extended client.
7. Not applicable.

**Why it needs Will.** It changes the public result types of every query on a maintenance line. Code that compiles today can stop compiling: a field that was required becomes optional, as the contributor notes for a select typed `{ posts?: {...} }`. The old types were wrong (they described data the query does not return), so this is a fix, but Prisma 7 users get it in a minor release. `GetFindResult` is also the most used type in the client; the extra per-key conditional types may cost type-checking time. CI's "Type performance benchmarks" job measures that once CI is approved.

**Mechanical.** DCO passes. CI never approved.

**Related.** #31249 (same author, same file, different type, no conflict expected).

**Verdict: Blocked on us** (Will: accept a type change that can break compilation on Prisma 7). Approving CI first gives the benchmark numbers for that decision. Waiting on us since 2026-11-28.
