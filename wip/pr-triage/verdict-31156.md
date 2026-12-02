# #31156 fix(client): keep batched to-one cascades when relationMode is prisma

Base `v7`, author `azizu06`, opened 2026-11-20, signed off, mergeable.

**What it changes.** With `relationMode = "prisma"`, deleting several parents whose one-to-one children cascade fails with `Expected zero or one element, got N`. The query compiler wraps the batched child read (`WHERE parentId IN (...)`) in a `unique` node, and the interpreter throws when it gets more than one row. The PR removes that check from the interpreter: a `unique` node with more than one row now returns the whole array.

**Safety.** Interpreter source, interpreter unit tests, one functional test. Nothing addressed to a reviewer.

**Checks.**
1. Issue #30912 is open, filed by `pauledrupt` (not the author), hit in production on PlanetScale. Matches. The same bug is prisma/prisma-engines#5837, open since 2026-07-09, with a comment tracing it to a regression commit in the compiler.
2. Present: `origin/v7:packages/client-engine-runtime/src/interpreter/query-interpreter.ts` `case 'unique'` (around line 226 and again in the pure path around line 403) throws on more than one row.
3. Right layer: no. The bug is that the compiler emits `unique` around a read that can return one row per parent. The PR removes the interpreter's check for every `unique` node, so any future plan that wrongly gets several rows for `findUnique` or a to-one read returns an array where user code expects an object, with no error. The author says this openly and notes the compiler fix belongs in prisma-engines.
4. Tests: interpreter unit tests and a five-case functional test; the author ran SQLite locally. Not executed, needs CI.
6. The `SetNull` and to-many-then-to-one paths are covered by the same change.
7. Not applicable.

**Verdict: Blocked on us, needs Will.** It fixes a symptom. The decision is whether Prisma 7 fixes the compiler emission in prisma-engines (the cause, with an engine release) or accepts a relaxed interpreter check as a stopgap. My recommendation: fix it in prisma-engines, since #5837 already identifies the regression, and close this PR; if no engine release on the Prisma 7 line is planned soon, a narrower interpreter change that relaxes the check only for this plan shape is better than removing it everywhere.

**Draft reply (if we fix it in prisma-engines):**
> Thank you for the clear diagnosis and the thorough test. As you point out, the real problem is that the query compiler wraps a batched read in a unique node, and removing the check in the interpreter would hide that kind of mistake everywhere else too. We're going to fix it in prisma-engines (prisma/prisma-engines#5837) instead, so I'm closing this one. Your functional test cases are a good guide for that fix.
