# Review spec for prisma/orm#30412 (inferred)

> **Notice:** this spec was written by the reviewer, not the author. Sources: PR #30412 title and body, issue #30151, the maintainer comment on the PR (wmadden-electric), and the diff `origin/v7...refs/review/pr-30412` (commits 931a89d108, 6d2de0c556, 7890d4ceed). Expectations are inferred.

## Intent

`@prisma/adapter-pg` turns Postgres `timestamp` and `timestamptz` text into strings that `new Date()` later parses (`packages/client-engine-runtime/src/json-protocol.ts:160`). For years with more than four digits it produces `10000-01-01T00:00:00+00:00`, which is not valid ISO 8601 (expanded years need a sign and six digits), so the client returns `Invalid Date` silently. Fix the format so these values read back as the correct instant.

## Functional requirements

- FR1: `timestamp` values with a 5- or 6-digit year normalise to `+YYYYYY-MM-DDTHH:MM:SS[.f]+00:00`.
- FR2: same for `timestamptz`.
- FR3: 4-digit years are unchanged.
- FR4: arrays of these types get the same treatment (they reuse the element normaliser).

## Scope questions (from the maintainer comment)

- `normalize_date` has the same defect for `date` columns.
- `adapter-neon` and `adapter-ppg` carry identical copies of these functions.

## Non-goals

BC dates, `infinity`, non-UTC session offsets, the write path (`mapArg`).

## Acceptance criteria

- AC1: `normalize_timestamp('10000-01-01 00:00:00')` gives a string `new Date()` parses to year 10000.
- AC2: same for `normalize_timestamptz` with `+00`.
- AC3: 4-digit years produce the same output as before.
- AC4: tests fail without the change.
