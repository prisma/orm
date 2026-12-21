# Plan: undefined filter values and bulk writes without a condition

The design is in [spec.md](spec.md). Owner: rhea-77. Will approves each pull request.

**Deadline.** Slices 1 to 3 must merge before the GA release candidate is published. 8.0.1 is the same code, so nothing that changes behaviour can land between the two. Slice 4 is for an Early Access package: it may follow 8.0, but must land before MongoDB is generally available.

| Slice | Outcome | Depends on | Status |
| --- | --- | --- | --- |
| 1. SQL: refuse `undefined` in filter objects | An `undefined` value in a filter object is a compile error and a run-time error, `with` accepts a skipped filter, and `where(all())` says every row | — | Merged (#31494) |
| 2. SQL: writes need a condition | A bulk or first-row write whose filter came out empty is refused at run time, nested writes included, and `variant(...)` alone is no filter in the types either | 1 | Merged (#31517) |
| 3. SQL: refuse `undefined` everywhere else | Comparisons, callbacks, contributed methods and prepared parameters refuse it too | 1 | Merged (#31518) |
| 4. MongoDB | The same rules in the MongoDB client | 1, 2, 3 | Merged (#31524) |
| 5. SQL: `optionalFilters` | `.with(optionalFilters({ status, published }))` filters on each value that is set, and skips each that is `undefined` | 1 | Merged (#31523) |
| 6. Fixes from manual QA | Each compile error and refusal that QA found unclear says what to write, on TypeScript 5.9 and 7 | 4, 5 | Merged (#31527) |

Slice 2 comes before slice 3 because it stops the writes that empty a table.

## Every slice

- **Documents are true when it merges.** A slice updates the documents, decision records, skill pages and error reference for what it changes, and says where something holds only for SQL until slice 4. It carries an upgrade instruction for applications and one for extensions. CI does not notice a missing one outside `examples/`, `packages/3-extensions/` and the target facades, so the reviewer checks it.
- **Validation:** the touched test files; `test --coverage` in each touched package; type-check of those packages, Better Auth, the SQL facades, `test/integration` and the demo; lint; `lint:ratchets`, `lint:deps`, `lint:doc-links`, `check:error-reference`, `check:upgrade-coverage`, `api:check`, `api:compat` and `api:compat:examples`. Where a check covers the whole repository, its result comes from CI.
- **Integration tests** run only in the merge queue, so before asking for approval we run `integration.yml` on the branch, on GitHub.
- **Review:** the in-loop reviewer, then the two independent passes, then a manual QA report that follows each printed error's fix literally.

## Acceptance criteria by slice

| Criterion in the spec | 1 | 2 | 3 | 4 |
| --- | --- | --- | --- | --- |
| 1. Refusals | filter objects, relation filters, criteria, `cursor` | section 4, nested writes | comparisons, callbacks, `_nearest`, prepared parameters | MongoDB's |
| 2. Types | SQL | | | MongoDB |
| 3. Examples | SQL | | | MongoDB's own table |
| 4. `with` | all but the run-time refusal of a write | that refusal | | MongoDB |
| 5. `where(all())` | recorded in the state, live writes | still passes with the check | | MongoDB |
| 6. `variant` and nested bulk writes | | SQL | | MongoDB |
| 7. Better Auth | still type-checks | all | | |
| 8. Type cost | SQL | | | MongoDB |
| 9. Agent trial | SQL skill page | | | MongoDB skill page |
| 10. Documents | yes | yes | yes | yes |

## Slice notes

**1.** Covers spec sections 1, 3 and 5, and the parts of section 2 that take an object or a relation filter's argument. `where(all())` must record itself in the collection's state here, with a test that the mark survives later calls, because slice 2's check reads it. ADR 175, 259, 265 (the meaning of `hasWhere`) and 299. Pull request: prisma/orm#31494, retitled.

**2.** Covers spec section 4. It also takes over from the polymorphism project the type change that `variant(...)` sets no `hasWhere`, which that project could not land before the release candidate, so `variant(...).deleteAll()` is a compile error as well as a run-time refusal. Better Auth's `filterFor` returns `all()` for an empty `where`, including for the single-record `update` and `delete`, which must not pass the new check; they stop using `all()`, so with no clauses they are refused, with tests. ADR 265 (the open question on refusing at run time). Tests that assert the old code: `single-row-writes-graph.test.ts` and `nested-variant-graph.test.ts`; afterwards nothing contains `missing-where`. The rc.17 to rc.18 upgrade guide's `where({})` example becomes `where(all())`, which already works in that release.

**3.** The rest of spec section 2, including PostgreSQL's full-text `using` method. ADR 272.

**5.** Proposed by Serhii Tatarintsev after slice 1. A helper that returns a function for `with()`: `optionalFilters({ status, published })` adds `where({ status })` when `status` is set, and so on for each value, and skips each that is `undefined`; `null`, `0`, `false` and `''` are values to filter by. Equality only: ranges, text search and relation conditions stay `.with((q) => …)`. Required filters stay in `where`, so they are still refused when missing; the documentation warns against putting a required field inside it. It only adds an API, so it may ship in any 8.x release; we aim to have it before the optional-filters docs page, which then shows it first. Its types refuse a field the model does not have and a wrong value type. Export it next to `all`, `and`, `or` and `not`. Built: the function `optionalFilters` returns is generic in the collection, and its return type, not its parameter, holds the type check, so `with` needs no new overload and a wrong field fails on `with`'s last overload with a message that names the field. A check in the parameter made TypeScript compare the whole collection type, about 67,000 instantiations on 10 models and 74,000 on 500; the type-perf case `orm/optionalFiltersHelper` costs 3,869 on both, within its anchor of 3,680 plus headroom. Inside a method of a custom collection class the type check cannot resolve `this`, so there the returned function's run-time check of every key against the model, `undefined` ones included, is what refuses a wrong field; a type check that refused it widened the result of correct calls. An object typed `any` or with an index signature is refused in the types, because request text would choose the fields to filter on, as ADR 259 says for `orderByField`. Passed to `where` or `first` in place of `with`, the returned function throws `ORM.ARGUMENT_INVALID` with `problem: 'not-a-collection'`.

**4.** MongoDB's `RUNTIME.PREPARE_MISSING_PARAM` moves the parameter name from `details` to `meta`, as slice 3 did for SQL. Starts with a short type experiment, as slice 1 did: its `where` takes other types and has its own handling of placeholders. Its filters are not callbacks, so it needs its own side-by-side table. The type experiment held: `where(object)` refuses a value that may be `undefined`, with the hint in the error, with and without `exactOptionalPropertyTypes`. With TypeScript 5.9.3 the first `where({ … })` on a model costs 343 more instantiations than before (1,569 to 1,912) and each further one 62, against 0 before; slice 1 measured 357 and 69 in SQL. Type-checking the `retail-store` example, which has 17 MongoDB `where` calls, costs 113,233 instantiations, against 111,296 before (+1.7%). Decisions made while building: a value compared with a scalar field (a `Json` value among them) is looked at only at its top level and in the items of a list, so no codec id is named in the client; an operator document such as the operand of `$elemMatch` is looked into; a filter expression's `$expr` literal is checked too; `where(all())` is recorded in the state and adds no filter, and a write with no other filter sends `all()`'s own node, `_id $exists: true`; `all()` carries a `Symbol.for('@prisma/orm-mongo/all')` mark, fixed through 8.x, as SQL's does, so two copies of the package recognise each other's `all()` and a user's own `_id $exists` does not count as every document; only `all()` itself means every document: an `$and` whose parts are all `all()` is no condition, as in SQL, so every write after it is refused; `compileMongoQuery` takes the state without the two new fields, so its callers are unaffected.

**6.** Manual QA of `main` after slices 1 to 5 found five problems. Fixed: on TypeScript 5.9, a MongoDB `where({ … })` with two or more values that may be `undefined` reported only the filter-expression form ("'status' does not exist in type 'MongoFilterExpr'"), because 5.9 shows the overload with the fewest errors. `where` now has one signature, `where<Given>(filter: MongoFilterExpr | CheckedWhereFilter<Given, …>)`, so both compilers print the hint for each value, and a generic caller `<T extends MongoFilterExpr>(x: T) => c.where(x)` still compiles; type-checking `retail-store` costs 113,803 instantiations, against 113,306 before (+0.4%). In SQL, `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `like`, `in` and `notIn` given a value that may be `undefined` print "if this value may be undefined, check it before the query, or put the whole where inside with()", from a member of the operand's type that no value has; it shows for a value of the wrong type too, so it is worded as a condition. A `where`, `first` or `firstOrThrow` callback that may return no condition prints "the function must return a condition; if the filter is optional, move the test into with()", from the overload only failing calls reach. The type-perf cases that compare fields cost the same, `orm/projectBoard` 1 more. `optionalFilters` given an unknown field gives a why, a fix that names the fields one by one, and `method: 'optionalFilters'`. The MongoDB `updateFirst`, `deleteFirst` and `upsert` after `where(all())` say "where(all()) names no document". Left as they are: `ilike` and the other operations a target or extension contributes, because their arguments are the operation's own types; mapping each argument to add the hint cost 13 to 15 instantiations in every type-perf case that calls one, and TypeScript 5.9 still printed the hint as `{ ...; }`. And TypeScript 5.9 repeats each field's message in every error of a SQL `where` object, because it joins the errors of the overload it reports; fixing it means merging `where`'s overloads.

## Work that overlaps

- prisma/orm#31404 (typed results for operations) edits `model-accessor.ts` and `types.ts`. Whichever lands second merges `main` and gets a review round on the merge.
- prisma/orm#31368 (deprecated `update` and `delete` aliases, approved) edits `collection.ts` and the relation mutator. Once it lands, slices 2 and 4 test their refusals through the aliases too.

## After slice 3, before the GA release candidate

- Manual QA of the SQL behaviour on PostgreSQL and SQLite, and the upgrade instruction tried on a real application.
- The side-by-side table on the public documentation site (prisma/web).
- The large-schema type benchmark (GA plan, stream 6 row 20) run on these types.

## Later

- A follow-up: `or(...)` whose parts are all trivially true, such as `or(and())`, still counts as a condition for the write check. It is always true, so a write after it changes every row.
- A ticket for comparisons with `undefined` in the MongoDB query builder, due before MongoDB is generally available.
- Close-out after slice 4.
