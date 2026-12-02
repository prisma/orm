# #29914 fix(client): enforce strict excess property checking for select in query builders (#29913)

Base `main`, author `Simultech369`, opened 2026-08-07, last push 2026-08-07. Commits not signed off. Conflicts with `main`. CI never approved.

**What it changes.** Adds an `Exact<T, U>` helper type to `packages/2-sql/4-lanes/query-builder/src/type-atoms.ts` and a type test that declares its own stub `findFirst`/`findUnique`/`findMany`. Nothing in the product uses the new type.

**Safety.** One source file and one type test. Nothing addressed to a reviewer.

**Checks.**
1. Issue #29913 is open, filed by `Epictop1` (not the author). It is a Prisma 7 bug: `@prisma/client` 7.9.1, `prisma.users.findFirst({ select: {...} })`.
2. The bug is not in Prisma 8. Prisma 8 has no `findFirst({ select: {...} })` object API, and the file the PR edits no longer exists on `main` (the `query-builder` package was removed; the SQL builder is now `packages/2-sql-family/4-lanes/sql-builder`).
3. Wrong layer: the type is never wired into any query method, so even on the old tree it changed nothing a user sees.
4. The tests only check the helper against stub functions declared in the test file. They cannot fail because of the reported bug.
6. Not applicable.

**Verdict: Close.** It does not fix #29913 and targets the wrong version line. The real bug lives in the Prisma 7 client's generated types, so a fix belongs on `v7`.

**Draft reply:**
> Thank you for picking up #29913. That issue is about Prisma 7's `@prisma/client`, and this pull request targets `main`, which is Prisma 8. Prisma 8 has no `findFirst({ select })` API, and the `Exact` type here is not used by any query method, so it would not change what users see. I'm closing this one. If you want to fix #29913, the change belongs in the Prisma 7 client's generated types on the `v7` branch, with a type test that calls the real generated client and fails today. Please sign off each commit (`git commit -s`) when you open it. Thanks again.
