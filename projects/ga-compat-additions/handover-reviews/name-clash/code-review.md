# Code review: a name we add never hides or breaks a name a user or an extension chose

Branch `ga-compat-name-clash` against `origin/main` (merge base `1de2fbc3f9`), tip `ad4b5d19aa`. Decision record: ADR 342.

## Summary

Moving `fragment` from `db.orm` to the facade clients is complete and well tested: every facade, connection, transaction and static entry carries the same function, and `orm()`'s client holds only the contract's names. The second half, letting an extension's aggregate operation win over a collection member added after 8.0, has one real defect: the run-time check that decides who wins looks at whether `CollectionBase.prototype` has the name, not at which prototype owns it first, so a member we add later takes the name away from a custom collection class that already declared it. That is the exact break ADR 342 exists to prevent.

## What looks solid

- `fragmentMember()` returns the same function on every client, so `db.fragment === tx.fragment === connection.fragment === postgresStatic(...).fragment`, and the tests assert identity across all of them. The function uses no `this`, so `const { fragment } = db` works, and it needs no connection, so the serverless client offers it before `connect()`.
- The SQLite and MySQL `withFragment` objects built with `Object.create` are gone, along with the conditional `'fragment' extends keyof ...` types. `db.orm` is now the namespace itself.
- The reserved list is now a fixed literal, and a test pins it to a separate copy, so it cannot grow by accident. A second test fails when a collection member is on neither list, with a message that tells the author what to do.
- A type probe (temporary file, removed) on the real `CollectionBase` with one name on the second list showed that chaining keeps the reducer's signature (`s.where(...).limit` is the reducer) and that the row type survives `Omit`. With the list empty, `CollectionMembers` resolves to the class itself, so nothing changes for 8.0 users and the type cost is zero today.
- I ran `reserved-collection-member-names`, `contributed-aggregates` and `fragment-run-time-checks` in `sql-orm-client` (59 tests pass), SQLite `orm-fragment` and MySQL `fragment-member` (pass), the `sql-orm-client` type check (clean apart from my probe), and `pnpm check:upgrade-coverage` (passes).

## Findings

### F01 — A member we add later takes the name away from a custom collection class that already declared it

- **Location:** packages/3-extensions/sql-orm-client/src/collection.ts, lines 391–409 (`#installAggregateReducers`, `#declaredOutsideBase`).
- **Issue:** In 8.0, an application has `class PostCollection extends Collection<C, 'Post'> { headcount() {...} }` and an extension contributes an aggregate operation `headcount`. `#declaredOutsideBase('headcount')` is true, so the reducer is skipped and the custom method wins, as ADR 342 says. In 8.3 we add `headcount` to `CollectionBase` and put it on `collectionMembersAddedAfter8_0`. Now `Object.hasOwn(CollectionBase.prototype, 'headcount')` is true, `#declaredOutsideBase` returns false, and the reducer is installed as an own property of the instance, shadowing the user's method. The user's code silently starts calling the extension's reducer. A release that only added a name changed what code already written does. The type side breaks too: the probe showed a custom class overriding a listed member fails with TS2416 and TS2425 once a reducer of that name exists.
- **Suggestion:** Decide by the first prototype that owns the name, not by whether the base has it. Install the reducer only when that owner is `CollectionBase.prototype` (or nobody owns it). Add a test: a custom class declares `addedLater`, `withMemberAddedLater('addedLater', ...)` adds it to the base, an operation `addedLater` is contributed, and `posts.addedLater()` still returns the custom result.

```ts
#ownerOf(name: string): object | undefined {
  for (let proto = Object.getPrototypeOf(this); proto !== null; proto = Object.getPrototypeOf(proto)) {
    if (Object.hasOwn(proto, name)) return proto;
  }
  return undefined;
}
// install when: !reserved.has(op) && !Object.hasOwn(this, op) && [undefined, CollectionBase.prototype].includes(this.#ownerOf(op))
```

### F02 — An operation named like an `Object.prototype` member is typed as a reducer but never installed

- **Location:** packages/3-extensions/sql-orm-client/src/collection.ts, lines 391–409.
- **Issue:** For an operation named `valueOf`, `toString` or `hasOwnProperty`, `#declaredOutsideBase` is true (the name is in `this`, owned by neither the instance nor `CollectionBase.prototype`), so no reducer is installed and `orm()` does not refuse it. The collection type still says `valueOf` is the reducer, so `rows.valueOf('amount')` type-checks and returns the collection at run time. This was already true before the branch (`operation in this`), but the branch rewrote this exact check, and the code now treats `Object.prototype` as if it were a custom class, which is not what the ADR describes.
- **Suggestion:** The owner check from F01 fixes it if `Object.prototype` counts as "nobody owns it": install over it, which matches the rule that the name an extension chose wins. Add one test case with an operation named `valueOf`.

### F03 — An instance field, or a member our own code calls, cannot safely go on the second list, and nothing says so

- **Location:** packages/3-extensions/sql-orm-client/src/collection.ts, lines 365–384 and 2785–2791; packages/3-extensions/sql-orm-client/test/reserved-collection-member-names.test.ts, lines 133–146.
- **Issue:** Instance fields are own properties by the time `#installAggregateReducers` runs at the end of the constructor, so `#declaredOutsideBase` is false for them and `Object.defineProperty` replaces the field with the reducer. The next field we add (say `options`) would pass the "every member" test once listed, and every internal read of `this.options` on that client would get a function. The same happens to any listed method that our own code calls through `this` or through another collection. The ADR and the test message say "our code must not call it through a collection", but nothing checks it.
- **Suggestion:** Make the test fail when a name on `collectionMembersAddedAfter8_0` is an own property of a fresh collection (that is, a field). In the list's doc comment, say how to follow the rule: a member added after 8.0 is a public wrapper over a `#` method, and internal code calls the `#` method. New internal state goes in `#` fields, which no reducer can replace.

### F04 — The app upgrade detection misses `db.orm.fragment` calls whose first argument is not an object literal

- **Location:** upgrade-instructions/pending/fragment-on-the-client/app/instructions.md, lines 7–10.
- **Issue:** The only pattern is `\.fragment\(\s*\{`. It misses `db.orm.fragment(deletedAt, body)` with the declarations in a variable (the repository's own type tests write it this way, in declared-fields-fragment.types.test-d.ts line 183), and the `const { orm } = db; orm.fragment(...)` row in the instruction's own table when `fields` is a variable. Those files are not offered to the upgrade, and the user only finds them through type errors.
- **Suggestion:** Add `'(?<![\w$])orm\.fragment\('` to the app detection, and to the extension detection.

### F05 — The clash itself is tested on SQLite only

- **Location:** packages/3-targets/mysql/1-mysql/9-facade/test/runtime/fragment-member.test.ts; packages/3-targets/postgres/9-facade/test/transaction-members.test.ts, lines 377–413.
- **Issue:** The acceptance criterion is that a namespace or model named `fragment` no longer hides the builder on every SQL facade. A model named `fragment` is tested on SQLite (orm-fragment.test.ts) and a namespace named `fragment` on `orm()` alone. MySQL had the same `withFragment` special case that this branch removed, and nothing shows a MySQL model named `fragment` is now reachable beside `db.fragment`. The MySQL transaction is checked by type only.
- **Suggestion:** Add a MySQL case with a model named `fragment` (as the SQLite test does), and one PostgreSQL facade case with a namespace named `fragment` showing `db.orm.fragment.<Model>` and `db.fragment` side by side.

### F06 — The collection type with a non-empty second list is tested only on stand-in interfaces

- **Location:** packages/3-extensions/sql-orm-client/test/collection-members.types.test-d.ts; packages/3-extensions/sql-orm-client/src/collection-members.ts.
- **Issue:** The type test uses a two-method `Base` interface. The first real addition will be the first time `CollectionMembers` runs over `CollectionBase` with its `this`-typed methods, symbol-keyed state and private members, and inside the public `Collection` alias, which names `CollectionMembers` although the package does not export it (api.txt lists it as not exported). The probe showed the result is no longer assignable to `CollectionBase` (TS2740, because `Omit` drops private members), and the brief notes the demo already hit TS4053 once. A failure there would land on the release that adds the member, not on this one.
- **Suggestion:** Add a type test that applies `CollectionMembers` to the real `CollectionBase<TestContract, 'Post'>` with a stand-in name, checks the reducer signature after a chain (`where`, `orderBy`, `include`), and is exported from a declaration fixture like examples/prisma-8-demo/test/fixtures/declaration-library.ts so declaration emit is exercised.

### F07 — The branch no longer merges cleanly with main

- **Location:** packages/9-public/@prisma/orm-{postgres,sqlite,mysql,extension-supabase}/api-breaks.json; projects/ga-compat-additions/plan.md.
- **Issue:** `origin/main` gained `6916aa81c2` (ADR 341, open value sets) after the merge base. `git merge-tree` reports conflicts in those four records and the plan. The records' fingerprints are per export, so the resolved files need regenerating, and the earlier `api:compat --only` result does not cover the merged tip.
- **Suggestion:** Merge main, resolve, and re-run `pnpm api:compat --only` for the five packages before review.

### F08 — The plan names Will as the party who agreed

- **Location:** projects/ga-compat-additions/plan.md (the "The name rule" section).
- **Issue:** "Agreed with Will on 2026-11-29" records a person in a committed file. The decision and its reasons are already in ADR 342.
- **Suggestion:** "Decided on 2026-11-29; recorded in ADR 342."

## Deferred (out of scope)

- **Shared registries (column operators, aggregate operations, `using` methods) still refuse two contributions with one name.** The spec now says so explicitly and places it outside this project.
- **The ORM client README lists the clients that offer `fragment` as "Postgres, SQLite and MySQL"** (README line 196), leaving out serverless and Supabase. Wording for readers; belongs to the docs pass, not this code review.

## Already addressed

No earlier code-review round on this branch.

## Acceptance-criteria verification

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1: a namespace or model named `fragment` no longer hides the builder, on every SQL facade, in transactions too, with tests | **WEAK** | Code: every facade spreads `fragmentMember()` into its static members and transaction members, and SQLite and MySQL dropped the `withFragment` object. Tests assert one identical function on the PostgreSQL client, serverless client, connection, transactions, nested transactions and static entry; on Supabase role-bound clients, their transactions and the Supabase root; on SQLite and MySQL clients and static entries. The clash itself is asserted only for a SQLite model and an `orm()` namespace (F05). |
| AC2: `orm()`'s client holds only the contract's names | **PASS** | `orm.ts` returns `namespaceFacet(prop)` or `undefined`. fragment-run-time-checks.test.ts asserts `Reflect.get(ormClient, 'fragment')` is undefined; namespace-keys.test.ts and row-types.test-d.ts assert `keyof client.orm` is the namespaces alone; facade type tests assert `orm` has no `fragment`. |
| AC3: an operation named like a listed 8.0 member is still refused | **PASS** | `assertAggregateOperationsNotReserved` checks the fixed set; the test contributes `where` and asserts `ORM.AGGREGATE_OPERATION_RESERVED` with `meta.operation`. |
| AC4: an operation named like a second-list member installs, wins, and the type has the reducer's signature | **WEAK** | Run time: the test adds `addedLater` to the prototype and asserts an own, different function on the collection. Type: asserted only on stand-in interfaces, not on `Collection` (F06). The custom-class case gives the wrong winner (F01). |
| AC5: a test fails on a member on neither list, and on the reserved list gaining a name | **PASS** | "on neither list is reported" plants `addedLater` and asserts it is reported; "are exactly the members collections have in 8.0" compares the set with an independent copy. Gap for instance fields (F03). |
| AC6: the upgrade-instruction entry exists and `pnpm check:upgrade-coverage` passes | **PASS** | App and extension entries exist under upgrade-instructions/pending/fragment-on-the-client; I ran the check and it exits 0. Detection gap (F04). |
| AC7: `api-breaks.json` records each break | **PASS** | Records exist for `OrmClientRootMembers` (family-sql, postgres), `MysqlOrm`, `SqliteOrm` and the changed facade types, and the caller's `api:compat --only` run passes on this tip. Must be redone after merging main (F07). |

### Summary

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 5 | AC2, AC3, AC5, AC6, AC7 |
| FAIL | 0 | |
| NOT VERIFIED | 0 | |
| WEAK | 2 | AC1, AC4 |

## Round 2

Branch tip `7d0b55dce3`, reviewed as `git diff d09f8c8cdc HEAD`: the merge of main (519917fce7), the fixes (8d994bd2b3), and the ADR, plan and `api.txt` commits.

### Summary

Every round-1 code finding is fixed. Two new findings: the merge left 22 stale records in four `api-breaks.json` files, and the way a new member must be declared makes a user's method of that name stop compiling even when its type matches.

### What looks solid

- The reducer rule is simple and matches ADR 020: no reducer for a reserved name, for an own property of the instance, or for a name any class between the instance's class and `CollectionBase` declares. The walk stops at `CollectionBase.prototype`, so a member on the second list and an `Object.prototype` name such as `valueOf` are both taken by the reducer. Reducers are defined `configurable` and `writable`, so a subclass instance field, assigned after `super()`, still replaces one.
- The test that refuses a non-method on the second list is not vacuous: it proves its helper reports an own property and accepts a prototype method, so the empty-list check can fail.
- `MemberAnExtensionMayTake` is tested on the real `Collection`: our signature without an operation, the reducer's signature with one, the same after `where`, `orderBy` and `include`, and the result still extends `CollectionBase`.
- The upgrade detection's new pattern `(?<![\w$])orm\.fragment\(` matches `db.orm.fragment(`, `tx.orm.fragment(` and a destructured `orm.fragment(` with any first argument, and not `db.orm.public.Post.fragment(` or `db.orm.fragment.Audit`.
- I ran `reserved-collection-member-names.test.ts` and `member-an-extension-may-take.types.test-d.ts` with type checking (17 pass, no type errors), MySQL `fragment-member.test.ts` and Postgres `fragment-namespace.test.ts` (pass), and `pnpm typecheck` in `sql-orm-client`, the MySQL facade and the Postgres facade (clean).

### Findings

#### F09 — The merge left 22 stale records beside their replacements

- **Location:** packages/9-public/@prisma/orm-postgres/api-breaks.json (9), orm-sqlite (5), orm-mysql (5), orm-extension-supabase (3).
- **Issue:** Resolving the conflict by taking both sides kept main's version of each record that this branch had rewritten. For example, `./runtime` `PostgresClient` (type) now has `1f4b468d34f0c48c` (main's text) and `b83522c658f2b37c` (the same text plus the `fragment` sentence). Each of the 22 older records has a fingerprint that no longer matches the export in `api.txt`. `pnpm api:compat` still passes because scripts/public-api/compat.mjs only fails a record whose break has gone; a record with a wrong fingerprint is ignored when another record covers the same export and test. So the run cannot catch this, and the files now say each break twice with different reasons.
- **Suggestion:** Remove every record whose fingerprint does not match `api.txt`, except the two `PostgresRuntimeImpl` records with `bcb7bc3336efed49`, which are stale on main too and are not this branch's. The records that stay already carry main's reasons. MariaDB and the SQL family have no stale records.

#### F10 — A user's method named like a member we add stops compiling even when its type matches

- **Location:** packages/3-extensions/sql-orm-client/src/types.ts, lines 1216–1228; src/collection.ts, lines 2796–2801.
- **Issue:** See R2-S1 in system-design-review.md. A member typed with `MemberAnExtensionMayTake` is a property, and TypeScript refuses a subclass method over a base property (TS2425) whatever the signature. ADR 342 says only a different type breaks. The doc comment also does not say how to declare such a member (a `declare` property plus a prototype definition).
- **Suggestion:** Decide as R2-S1 describes, then make the ADR and the doc comment say what happens and how to declare the member.

### Deferred (out of scope)

- **`PostgresRuntimeImpl` records `bcb7bc3336efed49` (type and value) are stale on main.** They came with ADR 341's change, not this branch; removing them belongs to a fix on main.

### Already addressed

| Round-1 finding | Fixed in | How |
| --- | --- | --- |
| F01, a member we add takes the name from a custom class | 8d994bd2b3 | `#declaredByCustomClass` checks every prototype up to `CollectionBase`; test with a direct and a two-level subclass, both return the custom result. |
| F02, an `Object.prototype` name typed as a reducer but not installed | 8d994bd2b3 | The walk stops before `Object.prototype`; test with `valueOf`. |
| F03, an instance field on the second list | 8d994bd2b3 | Own properties are skipped; a test refuses a second-list name that is not a prototype method; the private-implementation rule is in the doc comment and test message. |
| F04, upgrade detection missed variable field declarations | 8d994bd2b3 | `(?<![\w$])orm\.fragment\(` added to the app and extension detections; the instructions cover a variable first argument. |
| F05, the clash tested on SQLite only | 8d994bd2b3 | MySQL model named `fragment` beside `db.fragment`; Postgres namespace named `fragment` on the client and the serverless client. |
| F06, the type path tested on stand-ins only | 8d994bd2b3 | `CollectionMembers` removed; `MemberAnExtensionMayTake` tested on the real `Collection`. |
| F07, the branch did not merge with main | 519917fce7, 7d0b55dce3 | Merged; SQL family `api.txt` refreshed, MariaDB breaks recorded. Stale records left behind: F09. |
| F08, the plan named a person | fb11e61ffa | "Agreed on 2026-11-29. Recorded in ADR 342." |

### Acceptance-criteria verification

| AC | Verdict | Detail |
| --- | --- | --- |
| AC1: a namespace or model named `fragment` no longer hides the builder, on every SQL facade, in transactions too, with tests | **PASS** | Round 1's identity tests stand. New: a MySQL model `fragment` is a `Collection` at `db.orm.fragment` with `db.fragment` a function; a Postgres namespace `fragment` gives `db.orm.fragment.Audit` and a working `db.fragment`, and the serverless connection's `orm` type has `fragment.Audit`. MariaDB uses the MySQL client. |
| AC2: `orm()`'s client holds only the contract's names | **PASS** | Unchanged since round 1. |
| AC3: an operation named like a listed 8.0 member is still refused | **PASS** | Unchanged since round 1. |
| AC4: an operation named like a second-list member installs, wins, and the type has the reducer's signature | **PASS** | Run time: installed over a base member, not over a custom class's member at any depth. Type: the reducer's signature alone on the real `Collection`, also after a chain. F10 concerns user classes, not this criterion. |
| AC5: a test fails on a member on neither list, and on the reserved list gaining a name | **PASS** | As round 1, plus the non-method check. |
| AC6: the upgrade-instruction entry exists and `pnpm check:upgrade-coverage` passes | **PASS** | Entry updated with the new pattern. I did not re-run the coverage check; the entry ids and folder are unchanged. |
| AC7: `api-breaks.json` records each break | **PASS** | Every break has a matching record, and the caller's `api:compat --only` passes on the merged tip. F09: 22 extra stale records. |

### Summary

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 7 | AC1–AC7 |
| FAIL | 0 | |
| NOT VERIFIED | 0 | |
| WEAK | 0 | |

## Round 3

Scope: `git diff 252ecfa205 HEAD` on `ga-compat-name-clash` (one commit, 0b1a720387). Both lenses: system design and code.

### Summary

A record in `examples/last-release-errors.json` may now carry an optional `column`, and then matches only the error at that column. The report prints `column` in a record only when other errors on the same line share the code and message, so such errors can now be recorded. The change is correct, small, and tested; three small reporting gaps remain.

### What looks solid

- System design: `column` is not a new concept. It is the column the report already prints for every error (`file(line,column)`), and the tag's files never change, so it is as stable as the line. It narrows a match and never widens one, so no existing record changes meaning.
- Matching: a record without `column` still matches by app, file, line, code and message, and still fails when it matches two errors (existing test "fails a record that matches more than one error"). A record with `column` matches only that error; a wrong column fails with "matches no error".
- Validation: `column` is checked only when present, must be a whole number from 1, and `null`, `0`, `-1`, `1.5` and `"17"` are rejected. The shape message marks it "(optional)". `column` sits after `line` in the field order, so `recordLine` in `.github/workflows/scripts/api-changes.mjs` writes it in that place, and two records that differ only by column stay two lines in the pull-request change list.
- The two new records are right: line 49 of `examples/prisma-8-demo/test/fixtures/declaration-library.ts` at `v8.0.0-rc.25` has `(row) =>` at columns 17 and 57.
- Docs: `docs/Public API Compatibility.md`, the header comment of `api-examples.mjs` and the comment in `records.mjs` say what the code does.
- Tests fail without the change. I ran the new test files against the implementation at 252ecfa205: the five new tests fail (column matching, wrong column, the printed text record, the printed summary record, validation). At HEAD, `node --test` on `api-examples.test.mjs`, `records.test.mjs` and `api-changes.test.mjs` passes, 106 of 106.

### Findings

#### F11 — The lists of recorded and removable records leave out the column

- Location: `scripts/public-api/api-examples.mjs`, `describeRecord` (around line 373), used by `reportText` and `reportMarkdown`.
- Issue: `recordLabel` now adds `:<column>`, but `describeRecord` does not. The two new line-49 records have the same app, file, line, code, release and reason, so the "deliberate breaks" list in the log and the job summary shows the same line twice. The same happens in the list of removable records.
- Suggestion: print `line:column` in `describeRecord` when the record has a column, as `recordLabel` does.

#### F12 — The problem for a record that matches several errors does not say how to fix it

- Location: `scripts/public-api/api-examples.mjs`, `applyRecords`, the `matches.length > 1` branch.
- Issue: when a record without `column` matches two errors (for example after the build adds a second error with the same message on that line), the run says "matches 2 errors; it must match exactly one." The fix is now to add `column`, but the message does not say so.
- Suggestion: add "Name the column, as the records printed for these errors do."

#### F13 — Errors that a column cannot tell apart now get a record that cannot work

- Location: `scripts/public-api/api-examples.mjs`, `recordOf`.
- Issue: before, errors sharing a line and message got "no record printed" and the reason. Now every such error gets a record with `column`. For errors with no location, `column` is 0, which validation rejects; for two errors at the same position, the two records are identical and each matches two errors. Both cases are rare (TypeScript removes duplicate diagnostics), but the report now gives advice that fails where it used to explain.
- Suggestion: name the column only when it is above 0 and no other twin has the same column; otherwise keep the old "no record printed" line.

### Deferred (out of scope)

None.

### Already addressed

| Finding | Commit | How |
| --- | --- | --- |
| Errors sharing a line and message could never be accepted (raised outside this review) | 0b1a720387 | Optional `column` on records, printed for such errors. |

### Acceptance-criteria verification

| AC | Verdict | Detail |
| --- | --- | --- |
| A record without `column` matches exactly one error, and fails as before when it matches two | **PASS** | `recordMatches` skips the column test when `column` is undefined; the existing two-error test still passes. |
| A record with `column` matches only that error | **PASS** | New tests: two records at columns 17 and 57 each cover their own error; a record at column 9 matches none and fails. |
| `records.mjs` validates `column` | **PASS** | New test accepts 17 and rejects 0, -1, 1.5, "17" and null; the shape message test expects "(optional)". |
| The log and the job summary print a record with `column` for each twin | **PASS** | Two new tests compare the exact printed JSON for columns 1 and 9. Edge cases in F13. |
| Tests fail without the change | **PASS** | Five new tests fail against the old implementation. |
| Docs say what the code does | **PASS** | Checked all three places. |
| Nothing else in `scripts/public-api` relies on the old record shape | **PASS** | Other readers: `recordLine` (ordered by `RECORD_KEYS`, which includes `column`) and `describeRecord` (F11). |

### Summary

| Result | Count | ACs |
| --- | --- | --- |
| PASS | 7 | all |
| FAIL | 0 | |
| NOT VERIFIED | 0 | |
| WEAK | 0 | |
