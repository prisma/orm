# Code review: prisma/orm#30412

## Summary

Correct, minimal fix for 5- and 6-digit years in `timestamp`/`timestamptz` reads in adapter-pg. The same defect remains in `normalize_date` and in the neon and ppg adapters.

## What looks solid

- The regex `^(\d{5,})(?=-)` only touches a leading year of 5+ digits; 4-digit years, `infinity`, and offsets are untouched.
- `padStart(6, '0')` matches ECMAScript's expanded-year format; Postgres' maximum timestamp year (294276) fits in six digits.
- Fractional seconds (`10000-01-01 00:00:00.5`) keep working: only the year is rewritten.
- Arrays are covered because `normalize_array` reuses the element function (`conversion.ts:415-418`).
- Both contributor commits are signed off by their author (DCO passes). The third commit is a maintainer merge of `v7`.

## Findings

- **F01 (should fix before merge).** `normalize_date` not fixed. Location: `packages/adapter-pg/src/conversion.ts` lines 301–303. A `date` of `10000-01-01` becomes `10000-01-01T00:00:00Z` in `data-mapper.ts:333`, which is `Invalid Date`. Apply the same year rewrite.
- **F02 (should fix before merge).** Identical bug in `packages/adapter-neon/src/conversion.ts` lines 288–303 and `packages/adapter-ppg/src/conversion.ts` lines 394–411. Apply the same change, ideally one shared helper.
- **F03 (nit).** Functions exported only for tests. Location: `conversion.ts` lines 310, 315. Test through `customParsers[ScalarColumnType.TIMESTAMP]` / `TIMESTAMPTZ` as the MONEY tests do.
- **F04 (nit).** Tests check "not NaN", not the instant. Assert `new Date(result).toISOString()` equals `+010000-01-01T00:00:00.000Z`. Add one case with fractional seconds and one array case.

## Deferred (pre-existing, separate defects)

- BC dates: Postgres sends `0044-03-15 12:00:00 BC` and `0044-03-15 12:00:00+00 BC`; both normalise to invalid strings today and after this PR. Same silent `Invalid Date`.
- Years 275761–294276: valid in Postgres, beyond JavaScript's `Date` range; still `Invalid Date` silently.
- `infinity` / `-infinity`: become `infinity+00:00`, invalid.
- `normalize_timestamptz` replaces any offset with `+00:00` (`conversion.ts:315`); correct only when the session time zone is UTC, and adapter-pg does not set it. Also misses `+HH:MM:SS` offsets. CodeRabbit raised this.
- Write path: `formatDateTime` (`conversion.ts:471-488`) emits `0-44-...` for negative years.

## Acceptance-criteria verification

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1 timestamp 5+ digit year parses | **PASS** | Code rewrites year; test asserts exact string `+010000-...` and parse not NaN. |
| AC2 timestamptz same | **PASS** | Same, with `+00` input. |
| AC3 4-digit unchanged | **PASS** | Tests assert exact output for `2026-...`. |
| AC4 tests fail without change | **PASS (by reading)** | On `v7` the functions are not exported (import fails) and the old output lacks `+0`, so `toBe` fails. |
