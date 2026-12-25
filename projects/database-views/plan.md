# Database views — plan

Spec: [spec.md](spec.md). Coordinator: isabella-33.

**Merge policy.** Every pull request stays a draft until its checks are green, both passes of `drive-review` are clean, and the coordinating session has judged it. Will approves on GitHub; then the implementer turns on auto-merge.

**Version 2 and releases.** A release that reads version 2 fixes its content, even if it never writes it: a later contract with something new in version 2 would fail there on an unknown key, not with "a newer release wrote this". So slice 1 merges only when the first change that uses version 2 is ready to follow it at once. What isn't on `main` when the next release is cut needs version 3. Nobody holds a release for this (TML-4382).

| # | Slice | Depends on | State |
|---|---|---|---|
| 0 | Type-checking trial, thrown away | – | Done, within the limit |
| 1 | Contract format version 2 | – | Merged, #31638 |
| 2a | The stored view | 0, 1 | Merged, #31654 |
| 2b | The client reads a view | 2a | Merged, #31661 |
| 3a | PostgreSQL verifies a view | 2a | Merged, #31662 |
| 3b | PostgreSQL plans around a view | 3a | Merged, #31667 |
| 3c | TypeScript declares a view | 2b, 3b | Merged, #31669 |
| 4 | `@@view` in a Prisma 8 schema, and `contract print` | 3c | Merged, #31674 |
| 5 | The Prisma 7 reader reads `view` blocks | 4, TML-4404 | In progress |
| 6a | SQLite | 4 | Merged, #31671 |
| 6b | Includes match by the relation's columns | 6a | Merged, #31676 |
| 6c | MySQL and MariaDB | 6b | Merged, #31678 |

Every slice tests first, and proves itself with the test files it touches, `pnpm typecheck` and lint for its packages, and `pnpm lint:deps`. CI runs the whole suites. Each slice updates the docs its own change makes wrong. "Criteria" are the spec's acceptance criteria.

**Until a target supports views, its namespace factory refuses them,** as MySQL's already refuses expression indexes. Without that, SQLite, MySQL and MariaDB would sign a database without looking at the view. Slice 2a adds the refusals; 6a and 6b each remove their own.

## 0. Type-checking trial

Looking up a model's columns in a table or a view changes conditional types that every query goes through. If that costs too much, the stored shape may have to change, so this comes before anything permanent. Limit: at most 5% more instantiations, and no measurable rise in check time, on contracts without a view.

**Result.** The stored shape stands. On contracts without a view, instantiations rise by 3.7% in the ORM client's type tests, 0.6% in the SQL builder and 0.3% on a contract with 500 models. Check time showed no clear rise, but the machine was too busy to rule out a few percent. Most of the 3.7% comes from keeping the write methods hidden after `select()` and `variant()`; hiding them only on the root collection costs 1.3%, and lets `create` and `deleteAll` come back after `select()`. One existing check, `pnpm type-perf`, would fail: the query `orm/renameProject` had 55 instantiations left in its budget and needs 179.

## 1. Contract format version 2

**Outcome.** Prisma reads versions 1 and 2 and writes the oldest that holds the contract; every contract is still version 1. The operator-class work (dali-65) builds on it.

**Criteria.** 9 without its last sentence.

## 2a. The stored view

**Outcome.** A contract with a view validates, hashes, is written as version 2 and has emitted types. This is everything that can't change later, in one review.

**Work**

- The `view` kind, its schema and normal form; the model storage type beside `SqlModelStorage`; `SQL_BUILTIN_KINDS` stays as it is, because a new built-in kind is a major change (`packages/9-public/value-sets.json`), so a contract view gives a database view at `entries.view.<name>`; the published JSON schema; the emitted types.
- The condition for version 2, with a test on each reading path that a version 1 file with a view is refused.
- The stored columns for all four targets, with fixed-answer hash tests for each: an aggregate, an enum, a MySQL `varchar` with a stated length. One without is refused. The refusal of views in a target's factory also blocks reading a contract, so on SQLite, MySQL and MariaDB these tests call the normal form and the filling directly; don't weaken the refusal for them. MySQL's factory fills parameters for tables; for a view it fills enum members and no defaults.
- A view and a table with one name in one namespace are refused. So are views on targets that don't support them yet.
- `ContractDefinition` is public and requires a table name for each model, so views go into a separate optional list.
- **Optional relations.** A relation without a foreign key may be optional over required fields; a required one stays required. The rule is "this relation has no foreign key", not "a side is a view", because TML-4404 needs it too. ADR 250 states the old rule. `resolveToOneRelationNullable` in the framework stays as it is: the exception goes into the SQL family's validator and its builder (`contract-ts/src/model-relations.ts`, and `belongsToNullable` in `contract-lowering.ts`, which refuses first). Release 8.0.x refuses such a contract, so it is a second thing that needs version 2, also without a view.
- The new ADR and the records it changes, except ADR 252. It also records two gaps: a name shared by a table and a view in two contract spaces, and a view that only an extension declares, which `db verify` checks but `db init` and `db update` don't compare beforehand.
- Run `pnpm api:compat` as soon as the types stand. The operator-class work had to change its stored shape because the first one broke published types.
- Upgrade notes for the public types that change. `db verify` and every command that signs a database refuse a view on PostgreSQL until 3a; emitting, reading and the client don't.
- Fixtures whose source is `typescriptContract(buildSqlContractFromDefinition(…))`, so that `contract emit` writes them and `fixtures:check` covers them.

**Criteria.** The last sentence of 9.

## 2b. The client reads a view

**Outcome.** Every query surface reads a view, and no write to one compiles.

**Work.** One function for everything a model can be read from; every use of `entries.table` and `storage.table` sorted into reading or table work, with the sorted list in the pull request; runtime codecs and startup checks; the SQL builder; the ORM client, nested writes included; collection methods from extensions; includes that need a row identity.

From the trial: `pnpm type-perf` passes without raising the budget of `orm/renameProject`, by making that query's types cheaper. Only a person may raise a budget, so if it can't be done, the coordinating session hears of it with the numbers. The write methods are also hidden inside a `fragment()` body and on `this` in a custom collection class. A model name that is a table in one namespace and a view in another resolves to both. The error for a nested write names the view.

From the review of 2a: the startup checks and the codec registry in `5-runtime/src/sql-context.ts` and `codecs/validation.ts` walk only tables (criterion 11).

**Criteria.** 2 and 3 on a view the test creates with SQL, 11, 14, and the missing related row in 10.

## 3a. PostgreSQL verifies a view

**Outcome.** `db verify` and `db sign` check a declared view.

**Work.** Introspection from `pg_catalog`, because `information_schema.columns` leaves out materialized views; comparison, with parameters only where stated; one text for a type mismatch that gives the database's type and the edit in each schema language, because the verifier can't know which one the contract came from.

**Watch.** Verification and planning build their trees with the same code, and the planner throws on a node it doesn't know, so this slice leaves views out of the plan diff until 3b. `pruneTableLessNamespaces` removes a schema without tables, so views in a schema of their own would never be checked. Such a schema must be compared without counting as Prisma's to clean up.

A view's policy is the one stored on it. Don't resolve it with `governingControlPolicy`, which returns `external` under an `external` default (ADR 360); 3b must not either. Each slice tests an `observed` view under an `external` default.

Remove the sentence in "1. Data Contract.md" that these commands refuse a view on PostgreSQL, and the same notes in ADR 360 and under `CONTRACT.ARGUMENT_INVALID` in the error reference.

**Remove the refusal of 2a.** Until this slice merges, PostgreSQL's `db verify` and every command that signs a database refuse a contract with a view, because development builds are published from every push to main and a stable release may be cut at any time. If a stable release reads a stored view before the client and PostgreSQL have used that form, a later change to it needs format version 3.

**Criteria.** 4.

## 3b. PostgreSQL plans around a view

**Outcome.** `migration plan` leaves a named step for each view, `db init` and `db update` refuse before changing anything, and no plan drops a view.

**Work.** A planner call that renders one SQL text to fill in, with its comment and no postcheck, placed after foreign keys. It is written into `migration.ts` as the documented `rawSql`, because that publishes no new method and stores nothing new, and SQLite and MySQL have it too; the comparison before `db init` and `db update`, returned as a planner conflict; a schema value that says whether it came from a database or a contract; moves between a table and a view; a refusal of renames that name a view; the advice for a table change under a declared view, written by the target's runner.

**Watch.** A view just removed from the contract is still introspected, because the origin contract declares it, so the diff must drop every unexpected view itself. 3a already leaves an undeclared table alone that has the name of a declared view, but a table that the origin contract declares is still dropped, because then the model moved to a view. A schema that leaves the contract while a view stays in it can't be dropped, so no `DROP SCHEMA` is planned for it.

A native enum declared in a schema that has only views is compared by nothing, because a schema without tables is pruned. A database whose enum has other members is signed today. Verification and planning both have to compare it, and nothing else in that schema may count as Prisma's. TML-4103 is the same fault without views. **Condition:** 3c and 4, which let users declare a view, merge only after this is fixed on `main`. #31662 promises that.

After a difference in a view, `db verify` suggests `db update`, which can't fix a view, and the dry runs of `db init` and `db update` don't mention a missing one. The first text is in the framework and stays. The finding itself says that `db update` doesn't create or change a view, and `db update` refuses with a way that works.

When one plan renames a schema and the only table in it becomes a view, the `DROP TABLE` is left out: `buildPostgresPlanDiff` gets the origin's schemas by their old names and doesn't count the renamed one as owned. No data is lost, and the check after the change fails. This slice passes the names after the renames, and tests the case without a second table.

From the final review of 3a, about the filter that leaves alone a table with the name of a declared view: if a table it keeps uses an enum type nobody declares, the plan still drops the type, PostgreSQL refuses, and the run rolls back. If it has a foreign key to a table whose primary key changes, the plan is refused with the wrong reason. No test shows yet that `db migrate` succeeds with a view; this slice adds one.

**Criteria.** 6 and 7.

## 3c. TypeScript declares a view

**Outcome.** `.sql({ view: '…' })` works, with its refusals. This opens the feature, when everything behind it works.

**Work.** The builder and its inferred types, which are a second implementation beside the emitter's; `hasMany` and `hasOne` on a view, which look for a field called `id` today (`contract-ts/src/contract-lowering.ts:371-386`); the docs on declaring a view, which also say that `contract infer` doesn't write views yet, and on migrations, the `prisma-8` skill, and upgrade notes. The two fixtures of 2a stay definitions: one has a value object, which TypeScript can't declare (TML-4137), and one a model of one name in two namespaces. A third fixture states in TypeScript everything a view may state, and a test holds its output to the first one's.

The TypeScript project in the stored samples, which 2a adds for optional relations, gets a view.

A many-to-many relation to a view states the view's columns it joins on (`targetColumns` beside `through`'s other columns in the definition), and the builder never takes them from the order of a unique key. 2a refuses such a relation unless the view has exactly one unique key, on one column.

The contract check of `@prisma/orm-better-auth` (`src/contract/compare.ts`) says when one of its models is read from a view, because it writes to them all.

The docs on declaring a view say that a wrongly stated unique key can attach children to the wrong parent.

The error reference lists where `ORM.OPERATION_UNSUPPORTED` with `reason: 'view'` comes from. Add the custom collection class over a model name that is a table in one namespace and a view in another.

The docs show how to change a view's SQL when its columns stay the same, as the spec describes.

**Criteria.** 10 in TypeScript, and 14 again on a large contract that isn't emitted.

## 4. `@@view` in a Prisma 8 schema, and `contract print`

**Outcome.** The same in PSL. A `view` block in a Prisma 8 schema gives an error that shows the `@@view` form, unless a pack claims the keyword.

**Work.** `@@view` as a family attribute beside `@@control`; the allow-list; relations without a foreign key and with the author's nullability; printing; the language server's completion and documentation of the attribute; the skill's contract reference, tried by a fresh agent.

The stored form sorts a view's unique keys and the columns within each, so a many-to-many relation to a view states its columns, and `contract print` writes them. A test prints and emits again such a relation to a view with a compound key.

**An extension's own `@@view` keeps working.** ADR 342 promises that a name we add gives way to one an extension already has. An extension's `@@view` that stores an entry falls under the exception for kinds of storage entry and is refused since 2a. One that adds an index has to win over ours. Today two attributes with one name stop every command (`assembleAttributeSpecs` in the framework). `prismaContract(...).load()` in the SQL family leaves our `view` out when an extension has one, so every command reads the schema as 8.0.1 did, however the configuration is composed. For the editor, `defineConfig` passes a family descriptor without it (`sqlFamilyFor`). What is left is the editor with a configuration composed by hand, which gets the framework's error; one sentence in ADR 342 allows that, and the pull request names it with the way out. The docs say that an application with such an extension can't declare a view in a Prisma schema, and a test shows that a schema that tries gets an error that makes sense. Two extensions with one attribute name are still refused. Tests hold every command that reads the schema to the same choice, for both ways to compose a configuration. If a second name needs the same, the registries get a general solution.

A many-to-many relation to a view needs work in the Prisma schema reader: it accepts a junction only when its key refers to the target's `@id` (`PSL_JUNCTION_TARGET_FK_NOT_ID`), which a view doesn't have. The junction's own `@relation(references: …)` names the view's columns, and the stored relation gets them as `through.targetColumns`. For a table the reader stays as it is; TML-2933 has that.

The two view fixtures of 2a change their source to a Prisma schema, and their output must stay the same.

**Criteria.** 10 in PSL.

## 5. The Prisma 7 reader reads `view` blocks

**Outcome.** The schema in prisma/orm#31367 emits, signs and reads. TML-3269 is done.

**Work.** Lower a `view` block as a view; extend TML-4404's condition for relations without a foreign key; keep an optional relation without one optional, for `relationMode = "prisma"` as well, where TML-4404 (#31640) refuses it until then with `PSL.PRISMA7_RELATION_MODE_UNSUPPORTED` and has a fixture to turn round, `relation-mode-optional-over-required`; leave out default type parameters; raise `PSL.PRISMA7_VIEW_UNSUPPORTED` only for a target that doesn't support views yet, and update the error reference and both READMEs; `orm init` stops refusing such schemas; ADR 252; the upgrade guide.

From 3a: `db verify` tells the author which Prisma 7 type states what a view returns. So `@db.Char` and `@db.Bit` without a length stay without one on a view, and criterion 5 shows with Prisma 7 itself that the edits it names are valid.

The upgrade guide says what to do for people who read a view through a model with `@@control(observed)` or `@@control(external)` on 8.0.

**Criteria.** 1, 2, 5, 8 and 12.

## 6a, 6b and 6c. SQLite; includes; MySQL and MariaDB

**Outcome.** The same reading, verification and planning. MySQL's planner has no step left to fill in at all yet, so 6c builds that. A plain `String` on a MySQL view arrives with length 191 from its type constructor and has to ask for the real length, in TypeScript and PSL. Its DDL commits as it runs, so the state after a failed migration needs a test.

**The error codes.** One refusal goes away in this project: `PSL.PRISMA7_RELATION_MODE_UNSUPPORTED`, in slice 5. `PSL.PRISMA7_VIEW_UNSUPPORTED` stays, for a view that states what a view can't have and for a target that refuses views. Slice 5 checks whether every input that raised the code in 8.0.1 is now accepted. If some are still refused, the code stays for them. If none are, the slice proves it, removes the code and records it in `packages/9-public/removed-error-codes.json`, starts its entry in the error reference with "Retired.", and adds a line for the release notes to TML-4382. The first slice to do so also adds this case to "Public API Compatibility" and ADR 239: a code may go when every input that raised it in the last release is now accepted, and no other code is raised for it.

From the review of 2a: the `SqliteDatabase` and `MysqlDatabase` classes turn only tables into class instances, and MySQL's filling of type parameters turns a `StorageView` into a plain object. Both must construct views once the refusal goes.

**6b. Includes without a key.** A database that loads includes with one query per relation matches the rows by the parent's identity, which for a view is its stated unique key. A stated key that isn't unique attaches children to the wrong parent without an error. Instead, the second query joins the related rows to a numbered list of the values that the parent rows hold in the relation's columns, and rows are attached by the number. The database does every comparison, because one in JavaScript is wrong under a case-insensitive collation (ADR 164). The syntax tree has no node for a list, so it is raw SQL with bound parameters (ADR 341). A table keeps its primary key or required unique key; one without gets the list too, for reads. The list carries each value as the driver returned it, because decoding and encoding changes some: the reviews found dates, JSON and large numbers that then matched nothing, or another row. An unpublished subclass of `ParamRef` marks such a value, so that the encoder leaves it alone. MariaDB always loads that way, SQLite only when the contract leaves out the capabilities.

From the review of 3a: `resolveControlPolicy` in the SQLite and MySQL targets looks up only tables, so under an `observed` default a missing `external` view would only warn and the database would be signed. Both read the view's own policy. SQLite reports no type for a computed column, so the family needs a rule for comparing one.

`contractToSchemaIR` fills `SqlSchemaIR.views` since 3a, so each planner leaves view issues out, as PostgreSQL's does. SQLite also rebuilds its tree in two places that copy only tables: `mapTables` in `working-schema.ts` and `withRecordKeyNames` in `diff-database-schema.ts`.

The decisions in PostgreSQL's `view-planning.ts` and most texts in `view-advice.ts` hold for every SQL database. 6a moves them to the SQL family, and publishes as little as it can.

**`@@view` on the other databases.** The schema reader has no list of databases; the refusal in a target is the only switch. #31671 is stacked on #31674 and takes SQLite out of `view-in-schema.unsupported-targets.test.ts`, out of the entry of `PSL_VIEW_UNSUPPORTED_TARGET` and out of the docs page and the skill, and adds a test that a SQLite schema with `@@view` stores what TypeScript stores, and one that reads the view. 6c does the same for MySQL and MariaDB and deletes that test file.

**6c, from the reviews of 6a.** On MySQL and MariaDB the operations before a failure are already committed. So a `DROP VIEW` step may run a second time and needs `IF EXISTS`, and the advice says what is already applied; the family's `declaredViewsBlockAdvice` assumes that a failed run changed nothing. MySQL lets a table be dropped or changed under a view, as SQLite does for a drop, so the runner checks at the end that each declared view that could be read before can still be read. A warning or an error never names a cast that can change a value: on SQLite `cast(sum(price) as text)` hid the rounding of a total.

**Criteria.** 13, 6 and 7 on each database.

## Close-out

Manual QA of the whole path by a fresh agent, an answer on prisma/orm#31367 once a release has it, and removal of this folder.
