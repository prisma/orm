# Code review: error codes do not disappear

Branch `ga-compat-additions` against `main` (`git diff origin/main...HEAD`), commits 7754661def, 14a5c207e6 and be7b117c78. The slice is requirement 2 of [spec.md](../spec.md).

## Summary

The check works and fails closed: it compares the codes in the last release's published JavaScript with the codes in the build's `dist` folders, and fails on a missing code, a stale record or any download problem. One real asymmetry between the two sides needs fixing, and the case of a package removed since the last release is neither decided nor tested.

## What looks solid

- Both sides are read from built JavaScript, not source, so a factory that no bundle keeps does not count as raised. On this machine, the source holds 6 codes that no published bundle contains (for example `MIGRATION.DUPLICATE_MIGRATION_HASH`), and the check correctly leaves them out.
- It fails closed everywhere I probed: a package the registry lacks, a tarball whose integrity does not match, a tarball URL off the registry, a package with no `dist`, an empty baseline, an empty build and an unreadable records file all fail the run. A partial baseline after one failed download still fails the run, because the download problem is reported.
- The records follow the existing pattern in `records.mjs`: the same validation, the same `lastRelease` handling (an earlier release makes a record removable, a later one fails), and the same printed record to copy.
- The description check reuses the generic naming mechanism with the error code as the name, so a changed record must be named like any other change.
- The tests are short and assert whole results (`deepStrictEqual` on the comparison) where it matters.
- I ran the touched tests (88 pass) and the check end to end once: last release 8.0.0-rc.25 has 421 codes, this build has 432, and the run passes.

## Findings

### F01: The release side reads the whole tarball, the build side reads only `dist`

- **Location:** scripts/public-api/error-codes.mjs, lines 222–239 (baseline) and 241–249 (build).
- **Issue:** `codesInBuild(dir)` runs on the whole unpacked tarball (`dir/package/...`), but on the build side it runs on `<package>/dist` only. The tarballs of `orm-postgres`, `orm-sqlite`, `orm-mysql`, `orm-mariadb` and `orm-mongo` also contain `skills/**/scripts/*.mjs`, the upgrade codemods that `prepack` copies in. The build's package folders have no `skills` folder, so these files are read on one side only. Today none of them contains an error code, so the run passes. But a codemod for a renamed error code would naturally contain the old code as a string literal. That code would then be in every later baseline, because the skills keep their old upgrades, and the build could never contain it. The check would fail on a code that has not been raised for several releases, and each release would need a new record for it. The file header says "Both sides are read the same way", which is not true today.
- **Suggestion:** Scan `join(dir, 'package', 'dist')` on the release side, and fail with a problem when the tarball has no `package/dist`. Add a test that puts a code in a tarball file outside `dist` and asserts it is not in the baseline.

### F02: A package removed since the last release puts all its codes in the baseline, untested and undocumented

- **Location:** scripts/public-api/error-codes.mjs, lines 211 and 222–239; docs/Public API Compatibility.md, section "An error code is no longer raised".
- **Issue:** The baseline comes from every package at the release's tag, including a package the repository no longer has. `api:compat` treats such a package as a break that one record in `removed-packages.json` covers. This check knows nothing of that record, so every code only that package raised also needs its own record in `removed-error-codes.json`. Several packages raise codes no other package does: `orm-extension-supabase` (2), `orm-extension-paradedb` (1), `orm-extension-postgis` (1), `orm-extension-middleware-cache` (1). If such a package moves to another repository and is still published from there, each record would have to say `replacedBy: null` about a code that users can still get. Nothing tests or documents this case, and the brief named it as a failure mode to check.
- **Suggestion:** Decide, test and document it. My recommendation: a code raised only by packages that `removed-packages.json` records as removed is covered by that record, since the package record already declares the break. List these codes in the report as "covered by the removed package". Add a `main` test for a removed package, with and without its package record.

### F03: Tarball downloads retry at once, never on a server error, and lose the cause

- **Location:** scripts/public-api/error-codes.mjs, lines 102–116.
- **Issue:** `fetchTarball` tries again straight away, with no wait. A network drop of a second or two uses up all three attempts. `fetchPackument` in `release.mjs` waits longer after each failure. A 502 or 503 answer fails at once with no retry, which is the commonest short registry outage. `failure = error.message` keeps only Node's generic "fetch failed" and drops `error.cause`, which `release.mjs` keeps through `describeError`. A connection reset while the body is being read (`response.arrayBuffer()`) is outside the `try`. So it escapes as a plain `TypeError`, which `main` rethrows as a stack trace instead of a problem line. The run still fails, but it is harder to tell what went wrong.
- **Suggestion:** Wait between attempts as `fetchPackument` does, retry on 5xx answers, read the body inside the retried block, and describe the error with its cause. Add a test where the first attempt throws and the second succeeds.

### F04: The docs allow a removal from 8.0 if the release notes name it; the spec says the policy forbids it

- **Location:** docs/Public API Compatibility.md, line 215; spec.md, requirement 2.
- **Issue:** The spec says: "from `8.0.0` the policy forbids it within the major". The stream policy says existing codes remain stable and specified behaviour does not change. The new docs instead say that from 8.0 a removal "breaks the promise …, so the release notes must name it". That reads as permission within the major. The check accepts a record at any version, which is fine as a mechanism. But a contributor reading the docs after 8.0 would take a record plus a release-note line as enough.
- **Suggestion:** Say plainly in the docs that from 8.0 a record is only for a new major version, or for an exception to the policy that has been agreed and that the release notes name. Or, if the spec is wrong, correct it there.

### F05: The comment on the pull request calls a removed-code record a package or app

- **Location:** .github/workflows/scripts/api-changes.mjs, line 316.
- **Issue:** When only `removed-error-codes.json` changes, the comment says the pull request changes "the recorded breaks or expected example-app errors of one package or app". A removed error code is neither. The `RECORDS_FORM` text right after it was updated; this subject line was not.
- **Suggestion:** Count error-code records separately, for example "the recorded removal of one error code", or use neutral wording such as "N records".

### F06: The headers in `records.mjs` still describe three record files

- **Location:** scripts/public-api/records.mjs, lines 1 and 100.
- **Issue:** The file header says "in three files" and then lists four. The `RECORD_KEYS` comment lists `breaks`, `removed` or `examples` and leaves out `removedCodes`. The header of `api-changes.mjs` was updated to four.
- **Suggestion:** Say "four files", and add `removedCodes` to the `RECORD_KEYS` comment.

### F07: The docs leave out two ways a record fails

- **Location:** docs/Public API Compatibility.md, line 215.
- **Issue:** The docs list three ways a record fails: the build still raises the code, the last release did not raise it, or the build does not raise its `replacedBy`. The code also fails a second record for the same code, and a record for a release later than the last release.
- **Suggestion:** Add both to that sentence.

### F08: The plan still shows this slice as not started

- **Location:** projects/ga-compat-additions/plan.md, line 10.
- **Issue:** The status row for "2. Error codes do not disappear" still says "Not started", and the pull request column is empty. This branch builds the slice, so once it merges, main's plan will be wrong.
- **Suggestion:** Set the row to its state after the merge, with the pull request number, in this pull request.

## Deferred (out of scope)

- **A code kept in a bundle for reasons other than raising it.** If a code still appears in a `switch` on `error.code`, in a lookup table or in an `isCode` check, the check passes even though nothing raises the code any more. The ADR 336 edit states this limit ("sees only that each code … contains is still in the build's"). Finding which literals are raise sites would need a parser and a definition of a raise site, which is a different piece of work.
- **Codes built from template strings** (`` `ORM.${name}` ``) are invisible on both sides, just as in the existing `check:error-reference`. Fixing that belongs to that scanner, not to this slice.

## Already addressed

No earlier code-review round on this slice.

| Finding | Fixed in |
| --- | --- |
| — | — |

## Acceptance-criteria verification

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1: fails on a code the last release raised that the build no longer raises | **PASS** | `compareCodes` puts the code in `missing` when the baseline has it and `current` does not (lines 86–93). `main` returns 1 when `missing` is not empty (lines 262–264). The test "fails on a code the last release raised and the build does not, printing a record" asserts exit code 1, the "no longer raised  ORM.GONE (@prisma/orm-a)" line and the exact record to copy. The `compareCodes` test asserts the whole `missing` entry. |
| AC2: a record lets it pass | **PASS** | A valid current record goes into `covering`, and its code is left out of `missing`. The test "passes on a recorded removal" asserts exit code 0 and the "recorded removal" line. The `compareCodes` test "accepts a recorded removal, renamed or not" asserts the whole result: no missing codes, no problems. |
| AC3a: a stale record fails when the code is still raised | **PASS** | Problem at line 75. The `compareCodes` test asserts the problem text. The `main` test "fails on a stale record" asserts exit code 1 and the problem line. |
| AC3b: a stale record fails when the code is not in the release | **PASS** | Problem at line 77. The `compareCodes` test asserts the problem text. `main` fails on any problem, which the AC3a test shows. |
| AC3c: a duplicate record fails | **PASS** | Problem at line 79. The `compareCodes` test "rejects two records for one code" asserts it. |
| AC3d: a record fails when its replacement is not raised | **PASS** | Problem at lines 80–81. The `compareCodes` test "rejects a replacement the build does not raise" asserts it. Validation also refuses an empty or malformed `replacedBy` (test "needs a code, the release, a replacement or null, and a reason"). |
| AC4: it runs in CI | **PASS** (by inspection) | `ci.yml` adds the step to the `API compatibility` job after the example-app step, under `!cancelled() && steps.api-compat-build.outcome == 'success'`. So it runs even when `api:compat` found breaks, and is skipped only when the build is skipped for an inert diff. A change to `removed-error-codes.json` is not inert: it is JSON, not markdown or `docs/`. The step calls `pnpm api:compat:error-codes`, which `package.json` defines. I ran the script end to end once and it passed against 8.0.0-rc.25. A CI run on the pull request is still the final evidence. |
| AC5: a change to the records must be named in the pull request description | **PASS** | `readChangedFiles` now diffs `removed-error-codes.json` (the test asserts the exact `git diff` command and the `removedCodes` entry). `apiChanges` groups a changed record under its code with `exports: ['ORM.GONE']` (the test asserts the whole group). `checkDescription` is generic over `exports`, and its existing tests show that an unnamed record fails (for example `examples/demo`). No test runs `checkDescription` with a dotted code, but `codeSpans` matches any text in backticks, so `ORM.GONE` is matched like any other name. |

### Summary

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 8 | AC1, AC2, AC3a, AC3b, AC3c, AC3d, AC4, AC5 |
| FAIL | 0 | |
| NOT VERIFIED | 0 | |
| WEAK | 0 | |

All the acceptance criteria pass. F01 and F02 are about failure modes the criteria do not name: a baseline the build side cannot match, and a removed package.

## Round 2

Reviewed at commit 34e66eff17 (`git diff be7b117c78 34e66eff17`), which fixes round 1. I ran the touched test files once: `error-codes.test.mjs`, `release.test.mjs`, `records.test.mjs`, `api-compat.test.mjs` and `api-changes.test.mjs`, 133 tests, all pass. I did not run the end-to-end check again.

### Already addressed

| Finding | State | Evidence |
| --- | --- | --- |
| F01, release side reads the whole tarball | Fixed | `codesOfRelease` scans `<dir>/package/dist` and reports a problem when the tarball has none. The test "reads only the dist folder of a release, not the upgrade scripts it ships" puts `ORM.RENAMED_LONG_AGO` in a `skills/` codemod; a scan of the whole tarball would put it in the baseline and fail the run, so the test can fail. Every published package's `files` is `["dist"]` or `["dist", "skills"]`, so `dist` is the same set of files on both sides. |
| F02, removed package puts its codes in the baseline | Fixed | `main` reads `removed-packages.json`, takes the records for the last release, and leaves out each released package that has such a record and is not in the build. Tests cover a package recorded for the last release (passes, and the report names it) and one recorded for an earlier release (still checked, fails). The docs say so in one paragraph. |
| F03, downloads retry at once, never on 5xx, lose the cause | Fixed | `requestRegistry` waits `retryDelayMs × (attempt − 1)` before each further attempt, retries an answer of 500 or more, reads the body inside the retried block, and describes the error with its cause. Tests: a 503 then a success, a growing wait, a body that breaks off while read (retried, and the final message keeps "ECONNRESET"), and a 403 that is not retried. |
| F04, docs allow a removal from 8.0 | Fixed | The docs now say a removal within a major is a break the policy does not allow, and a record is for a deliberate break before 8.0.0 or in a new major, named in the release notes. |
| F05, comment calls a code record a package or app | Fixed | A removed-code change carries `errorCode: true`, and `render` counts it as "the recorded removal of one error code". A test covers one code alone and codes beside a break record. |
| F06, `records.mjs` headers say three files | Fixed | The header says four files and the `RECORD_KEYS` comment lists all four kinds. That comment line now runs past the width the rest of the file keeps, a nit. |
| F07, docs leave out two ways a record fails | Fixed | The docs list five, including a duplicate record and a record for a later release. |
| F08, plan shows the slice not started | Partly fixed | The row says "Built; review findings being fixed" and has no pull request. Set it to its merged state with the pull request number before the pull request is marked ready. |

### New findings

#### F09: No test for a published package without a `dist` folder

- **Location:** scripts/public-api/error-codes.mjs, lines 191–195; scripts/public-api/error-codes.test.mjs.
- **Issue:** The release side now fails with "the published package has no dist folder" when a tarball has no `package/dist`. This is what stops the dist-only scan from silently reading nothing for one package. The test helper always writes `package/dist`, so no test reaches that line. The build-side twin has a test ("fails when a package of this build has not been built").
- **Suggestion:** Add a `main` test whose download writes a package folder with no `dist`, and assert exit code 1 and the problem line.

#### F10: A rate-limit answer from the registry is not retried

- **Location:** scripts/public-api/release.mjs, `requestRegistry`.
- **Issue:** Any answer below 500 other than 404 fails at once. That includes 429, the answer the registry gives when a client sends too many requests. It is a short-lived answer like a 503, and the check makes about 44 requests per run (a packument and a tarball per package) from shared CI addresses. I confirmed with a stub that a 429 ends after one call: "could not read @prisma/orm-a from the registry: it answered 429". The run then fails closed, which is safe, but a pull request fails for a reason a retry would have cleared.
- **Suggestion:** Treat 429 like a server error, and add it to the "retries a server error" test.

#### F11 (nit): A packument without `integrity` ends in a stack trace

- **Location:** scripts/public-api/release.mjs, `fetchReleaseTarball`.
- **Issue:** When `dist.integrity` is missing, `String(undefined)` gives `undefined`, and `createHash('undefine')` throws a plain `Error` ("Digest method not supported"), which `codesOfRelease` rethrows. The registry lists `integrity` for every version this repository has published, so this is unlikely. Round 1 had the same behaviour.
- **Suggestion:** Throw a `LastReleaseError` saying the registry lists no integrity for the tarball.

### Acceptance-criteria verification (round 2)

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1: fails on a code the last release contained that the build no longer contains | **PASS** | `compareCodes` puts the code in `missing` (lines 85–92); `main` returns 1 when `missing` is not empty (lines 271–273). The test "fails on a code that no longer appears in the build, printing a record" asserts exit code 1, the "no longer appears  ORM.GONE (@prisma/orm-a)" line and the record to copy. |
| AC2: a record lets it pass | **PASS** | A valid current record goes into `covering`. Tests "passes on a recorded removal" (`main`) and "accepts a recorded removal, renamed or not" (`compareCodes`, whole result). |
| AC3a: a stale record fails when the code is still in the build | **PASS** | Problem at line 74. Tests "rejects a record for a code the build still raises" and "fails on a stale record" (exit code 1). |
| AC3b: a stale record fails when the code is not in the release | **PASS** | Problem at line 76, which now also covers a code that only a removed package contained. Test "rejects a record for a code the last release does not raise". |
| AC3c: a duplicate record fails | **PASS** | Problem at line 78. Test "rejects two records for one code". |
| AC3d: a record fails when its replacement is not in the build | **PASS** | Problem at line 80. Test "rejects a replacement the build does not raise". |
| AC4: it runs in CI | **PASS** (by inspection) | `ci.yml` lines 186–188: the renamed step runs `pnpm api:compat:error-codes` under the same condition as before. A CI run on the pull request is the final evidence. |
| AC5: a change to the records must be named in the description | **PASS** | `readChangedFiles` diffs `removed-error-codes.json`, and `apiChanges` groups a changed record under its code with `exports: ['ORM.GONE']` (tests near lines 461 and 615 of `api-changes.test.mjs`). The rename of `removed` to `removedPackages` is carried through `sourceOf`, `apiChanges` and the tests. |

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 8 | AC1, AC2, AC3a, AC3b, AC3c, AC3d, AC4, AC5 |
| FAIL | 0 | |
| NOT VERIFIED | 0 | |
| WEAK | 0 | |

All the acceptance criteria still pass. The new findings are a missing test, a retry gap and a nit; none blocks the merge on its own.

## Round 3

Reviewed at commit 096eadd05b, the tip of `ga-compat-additions` (`git diff 34e66eff17 096eadd05b`: commits 2c9a3394df, b1248f5e80 and 096eadd05b). Both lenses: the system-design findings of round 2 are answered here too. I ran the five touched test files from the branch tip: 137 tests, all pass. For each code fix I removed the fix and ran its test file again; each named test failed, so each test can fail.

### Already addressed

| Finding | State | Evidence |
| --- | --- | --- |
| Code F08, plan row | Fixed | The row says "Merged" with prisma/orm#31245, its state once merged. #31245 is open, ready, and its head is 096eadd05b. |
| Code F09, no test for a published package without `dist` | Fixed | The test helper's `withoutDist` writes a package folder with no `dist`. The test "fails when a published package of the release has no dist folder" asserts exit code 1 and the problem line. With the `existsSync` check removed from `codesOfRelease`, it fails. |
| Code F10, a 429 is not retried | Fixed | `requestRegistry` retries 429 like an answer of 500 or more. The test "retries an answer that asks it to slow down" (429, then 200) fails with the 429 exception removed. |
| Code F11, missing integrity ends in a stack trace | Fixed | `fetchReleaseTarball` checks `dist.integrity` against `sha1`, `sha256`, `sha384` or `sha512` before downloading, and throws a `LastReleaseError`. The test "refuses a registry entry that lists no integrity" fails without the check, because `createHash('undefine')` throws a plain `Error`. |
| Unread answer bodies (096eadd05b) | Correct and tested | Every answer that is not read is cancelled before the status is judged, including a 404, which earlier returned before any cleanup. The test "cancels the body of every answer it does not read" covers 503, 429, 403 and 404. It fails with the cancel removed. |
| Design F09, the crosswalk covers more than numeric codes | Fixed | ADR 239 and its first positive consequence now say the crosswalk covers the changes made at adoption, and link the "Dotted-code reconciliations" section. The link's anchor matches the heading. |
| Design F10, ADR 336 does not say where the error-code check is decided | Fixed | The entry links ADR 239's "Adoption and freeze scope", and adds that a package recorded in `removed-packages.json` covers its codes, which matches `main` in `error-codes.mjs` and the docs. |

### New findings

None.

### Acceptance-criteria verification (round 3)

The commits since round 2 change only registry requests, one test helper, ADR text and the plan. The comparison, the records, the CI step and the description check are unchanged, and their tests pass at the tip.

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1: fails on a code the last release contained that the build no longer contains | **PASS** | Unchanged since round 2; "fails on a code that no longer appears in the build, printing a record" passes at the tip. |
| AC2: a record lets it pass | **PASS** | Unchanged; "passes on a recorded removal" and "accepts a recorded removal, renamed or not" pass. |
| AC3a: a stale record fails when the code is still in the build | **PASS** | Unchanged; tests pass. |
| AC3b: a stale record fails when the code is not in the release | **PASS** | Unchanged; tests pass. |
| AC3c: a duplicate record fails | **PASS** | Unchanged; test passes. |
| AC3d: a record fails when its replacement is not in the build | **PASS** | Unchanged; test passes. |
| AC4: it runs in CI | **PASS** (by inspection) | `ci.yml` is unchanged since round 2. CI on #31245 is the final evidence. |
| AC5: a change to the records must be named in the description | **PASS** | `api-changes.mjs` is unchanged; `api-changes.test.mjs` passes at the tip. |

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 8 | AC1, AC2, AC3a, AC3b, AC3c, AC3d, AC4, AC5 |
| FAIL | 0 | |
| NOT VERIFIED | 0 | |
| WEAK | 0 | |

Nothing is left to fix on this branch.
