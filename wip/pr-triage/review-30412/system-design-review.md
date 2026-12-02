# System-design review: prisma/orm#30412

Range: `origin/v7...refs/review/pr-30412` (head 7890d4ceed). Spec: `spec.md` (inferred).

## Problem and where the fix lives

The adapter owns the translation from Postgres wire text to the string contract the client runtime expects: "a string `new Date()` accepts" (`packages/client-engine-runtime/src/interpreter/data-mapper.ts:321-325`). The defect is a broken translation in the adapter, so fixing it in `packages/adapter-pg/src/conversion.ts:310-316` is the right place. Fixing it in the data mapper instead would make the runtime guess at adapter-specific formats. The fix is the cause, not a symptom.

## Fit and consistency

- The same three functions exist, byte for byte, in `packages/adapter-neon/src/conversion.ts:288-303` and `packages/adapter-ppg/src/conversion.ts:394-411`. A fix in one Postgres adapter leaves the other two returning `Invalid Date` for the same data. Users of Neon and Prisma Postgres hit the identical bug.
- `normalize_date` (`packages/adapter-pg/src/conversion.ts:301-303`) passes `10000-01-01` through; the data mapper appends `T00:00:00Z` (`data-mapper.ts:327-334`), giving an invalid string. Same defect, `date` columns.
- The PR says "Fixes #30151". Merged as is, it closes the issue while the defect remains for `date` columns and the two other Postgres adapters.

## Naming and boundaries

The diff adds `export` to `normalize_timestamp` and `normalize_timestamptz` only so the test can import them. The existing test file reaches parsers through `customParsers[...]` (`conversion.test.ts`, MONEY tests). Going through `customParsers[ScalarColumnType.TIMESTAMP]` keeps the module surface unchanged. No new names or concepts are introduced.

## Test strategy

Unit tests at the adapter boundary are the right level for a string-format fix. A regression test through the client (read a row with year 10000 and check the `Date`) would prove the whole path but is optional for v7.
