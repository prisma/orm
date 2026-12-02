# #31171 fix(sql-orm-client): deduplicate foreign keys in include query IN clause

Author: JonathanHerSa. Base: `main`. Opened 2026-11-22. No reply from the team yet.

## What it changes

`anyOf` in `statement-graph/filtered-statement.ts` drops repeated parameter values before it builds an `IN` list, keyed by `typeof` plus `stitchKey`, falling back to `String(value)` when `stitchKey` throws.

## Evidence

- **Issue real, open, matching.** #31122 by justforkixlabs, open. It reports Prisma **7.10.1** (`@prisma/client`, `@prisma/adapter-pg`): an include's follow-up query repeats each parent's foreign key. It is a Prisma 7 bug.
- **Bug in current source on `main`: no.** Prisma 8 joins includes in the database (ADR 296). Where it cannot, the per-relation query already removes duplicate keys before it builds the `IN` list: `FindRelated.#uniqueKeys` in `packages/3-extensions/sql-orm-client/src/statement-graph/find-related.ts:62-71`, then splits at 10,000 parameters (ADR 302). The PR's description of the bug does not happen on `main`.
- **Risk in the change.** The `String(value)` fallback gives every plain object the key `object:[object Object]`, so two different key values of a codec whose JS value is an object would collapse into one and rows would go missing. `anyOf` also serves mutation filters (`filteredWhere`, `find-by-keys.ts:78`), not only includes.
- **Overlap.** #31160 and #29544 fix the same issue on `v7`, where the bug is.
- **Safety.** One source file and its test.

## Verdict: Close

The issue is a Prisma 7 bug, `main` already removes duplicate keys in the include path, and the change adds a fallback that could drop distinct keys.

## Draft reply

Thank you for the fix and the tests. We looked into where this comes from: #31122 reports Prisma 7, and on `main` (Prisma 8) the per-relation include query already removes duplicate keys before it builds the `IN` list (`FindRelated` in `statement-graph/find-related.ts`), and most includes are joined in the database instead. So there is nothing left to fix on `main`, and we will close this one. A fix for Prisma 7 is open as #31160. If you see a duplicate key list on Prisma 8, please open an issue with the query, and we will look again.
