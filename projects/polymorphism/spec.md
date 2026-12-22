# Polymorphism is production-ready on PostgreSQL — Spec

**Linear:** TML-4108. **GA plan:** stream 6, row 29 (branch `planning/prisma-8-ga`).

## Problem

Polymorphism is part of the API that is Generally Available at release 8.0 on PostgreSQL. A base model declares `@@discriminator(type)`; each variant declares `@@base(Task, "bug")`. A variant without `@@map` shares the base model's table; a variant with `@@map("features")` has its own table, joined to the base table by the primary key. The ORM client reads the base as the union of its variants (`db.Task`) and narrows to one variant with `db.Task.variant('bug')`. It also offers every variant model as a collection of its own (`db.Bug`, `db.Feature`).

On main at `abc90cb7e8` ordinary calls lose data or write rows that break the model, and the compatibility policy forbids changing which code compiles or what a call does after 8.0. An audit with probe tests against PGlite found the following. Every item was observed by running it; the probes and full reports are in the coordinator's `wip/poly-audit/`.

Examples use `Task` (table `tasks`) with `Bug` and `Chore` in its table and `Feature` in table `features`.

**The ORM client loses or corrupts data:**

1. `db.Bug` is a collection over the whole `tasks` table with no condition on `type`. `db.Bug.where(b => b.severity.isNull()).deleteAll()` deletes every feature and chore; `all()`, `updateAll()` and `groupBy()` cover every row. TypeScript accepts all of it.
2. `db.Feature` is a collection over `features` alone. `deleteAll()` leaves the `tasks` row behind; `create()` fails.
3. A relation whose target is a variant with its own table (`Person.features Feature[]`) has the same defect: deleting through it leaves the `tasks` row, and `include('features')` returns rows without the inherited fields.
4. `upsert` through `variant('chore')` with a bug's id overwrites the bug.
5. `db.Task.create({ title, type: 'feature' })` compiles and writes a `tasks` row with no `features` row. Nested `r.create(...)` and `createAll` without `variant()` are not refused at run time either; with a discriminator default they write a row of that variant without going through it.
6. `variant('bug').create({ title })` compiles without the required `severity` and stores null; the row type then claims `severity: string`.

**The database and the migration planner lose data:**

7. A required field of a variant that shares the base table is a nullable column with nothing that ties it to the variant. Making a field required, or adding a required field while rows exist, plans nothing and asks no backfill question.
8. Adding `@@map` to a variant that shares the base table (or removing it) creates an empty table and leaves the existing rows without their variant row; with no fields the planner asks nothing. Those rows then disappear from `variant('bug')` and read back with required fields null.
9. Renaming a variant's field whose column another variant shares adds a new column and asks nothing; the old values stay where nothing reads them.

**The contract accepts what it cannot honour:**

10. Two variants that give one shared column different types are accepted; one type is silently lost.
11. A variant that restates a base field is accepted; the emitted `contract.d.ts` declares the property twice, which TypeScript rejects, and the domain type can differ from the column.
12. A variant with its own table whose base has no primary key gets a table with no key and no link to the base.
13. `@default(autoincrement())` on a shared-table variant field emits a contract that cannot be applied.
14. The SQL TypeScript contract builder (`defineContract`) accepts `discriminator`, `variants` and `base` from a JavaScript or cast caller and silently ignores them, giving the variant a table of its own.

**Types and results are wrong:**

15. `db.Bug`'s row type has only the variant's own fields, though it returns full rows; filtering, ordering, selecting, updating or including on a base field or relation is refused, and `db.Bug.create` requires the wrong fields.
16. `select(...)` and `include(...)` before `variant(...)` are dropped from the result type, though the rows have them.
17. `select` and `include` before `create` on a variant with its own table are ignored at run time.
18. After `variant()`, a variant's own fields are refused in update data, object-form `where`, `select`, `groupBy`, `distinct`, `distinctOn`, `cursor` and aggregates, by the types and at run time (`ORM.FIELD_UNKNOWN`). This affects shared-table and own-table variants. Users reach for `db.Bug` and `db.Feature` instead, where these calls compile today.

## Outcome

On PostgreSQL, every call on a polymorphic model either does what it says to exactly the rows it names, or is refused with an error that says what to do instead. A required field of a shared-table variant cannot hold null in the database, as a required field of an own-table variant already cannot. A migration that would leave a variant's rows incomplete is refused or asks. The contract refuses what it cannot honour. What compiles matches what runs. Every change that alters which code compiles or what an existing call does lands before release 8.0.

We will know when each acceptance criterion below has a committed test, every listed defect has a committed regression test, and the docs describe the behaviour.

## Design

### A variant model's collection is its base narrowed to the variant

Wherever the client gives a collection of a variant model, it is the base model's collection narrowed to that variant, the same collection `db.Task.variant('bug')` gives. That covers:

- the namespace member `db.Bug` (and `db.orm.<ns>.Bug`), including a variant in a namespace other than its base's;
- the target of a relation whose target is a variant (`Person.features`): includes, include refinements, relation filters and nested writes;
- anywhere else the client builds a collection from a model name.

So `db.Bug` reads only bugs, with every inherited field and relation; for a variant with its own table it joins the base table, and its writes reach both tables; its creates set the discriminator. Its type has the variant row: base fields, own fields, base and own relations, the discriminator narrowed to its literal. Its type state records that the variant is selected, so `variant()` on it is refused, as a second `variant()` is today. On a relation whose target is a variant, the nested mutator, the include refinement and the relation accessor get the already narrowed collection, which has no `variant()` member, so `r.variant(...)` there does not compile and is refused at run time as a second `variant()` is. The client resolves a relation's target collection in one place, at run time and in the types, so every relation path gets the same rule.

Why: every established ORM with inheritance gives each subtype an entry point that means exactly the rows of that type. Rails single-table inheritance scopes `Bug.all` to `type = 'Bug'` and sets `type` on `Bug.create`. Django multi-table inheritance's `Bug.objects` joins the parent, and deleting a child deletes the parent row. Hibernate and JPA filter a subclass query on the discriminator and delete both rows for a joined subclass. Entity Framework Core offers both `context.Bugs` and `Tasks.OfType<Bug>()` with the same meaning. A user who writes `db.Bug.where(...).deleteAll()` means "delete these bugs".

This answers ADR 173's open question about the ORM surface: both the base and each variant are collections, and the variant's collection is the narrowed base. It reverses ADR 174's line that variants are reached only through the base model. Both are recorded in a new ADR, and ADR 173 and 174 point to it.

Rejected: **removing variant models from the client's namespace**, as ADR 174 intended and the MongoDB client does. It hides the entry point every user of an inheritance ORM reaches for first. **A separate collection kind for variants.** `variant()` already has the right run-time behaviour; two implementations of one meaning would drift, as they have.

### A variant's own fields work everywhere a field works

Because `db.Bug` becomes the narrowed collection, every call that takes a field must accept the variant's own fields after `variant()` and on `db.Bug`: update data (setting `severity`, or `priority` in the variant's own table), object-form `where`, `select`, `orderBy`, `groupBy`, `distinct`, `distinctOn`, `cursor`, and aggregates. Otherwise calls that compile on `db.Bug` and `db.Feature` today, some of them correct on `db.Feature`, would stop compiling, and no ORM call could change a bug's `severity`. An update that sets fields in both tables of an own-table variant writes both, in one transaction, as a nested write does today. The same holds for nested `r.variant(v).updateAll` and `updateFirst`, and for `upsert`'s update data through `variant()`.

### A variant is not a filter

`variant()` no longer records `hasWhere` in the type state. `db.Bug.deleteAll()` and `db.Task.variant('bug').updateAll(...)` without a `where` do not compile, as `db.Post.deleteAll()` does not. ADR 265's check exists so a bulk write states which rows it changes; "every bug" is as easy to reach by mistake as "every post". The run time already tells the variant's condition apart from the caller's filter. This amends ADR 265, which says `variant` records `hasWhere: true`. Writing every row of a variant on purpose is `db.Bug.where(all()).deleteAll()`, using the `all()` filter the client exports beside `and`, `or` and `not`; the undefined-filters work (prisma/orm#31494) makes `where` record it as "every row, on purpose". It is accepted after `variant()` and on a variant collection. That work's planned run-time refusal of a bulk write with no real filter treats the variant's condition the same way; its owner agreed this rule. Nested `r.variant(v).deleteAll()` and `updateAll()` are unchanged: they are already limited to the parent's related rows and need no `where`.

### Fragments apply to variant collections

A collection's model for fragments is its model, namespace and variant value. `db.Bug.fragment(body)` and `db.Task.variant('bug').fragment(body)` make the same fragment, for bug collections; it applies to both. The check that `fragment` is called on a collection with no chained calls ignores the variant's own condition, as the write path's `hasCallerFilter` already does. `db.fragment` with declared fields matches a variant collection when the variant's full field set (base and own) has them, so a scope on `deletedAt` declared on `Task` applies to `db.Bug`. This keeps what works on `db.Bug` today. Applying a fragment made from `Task` to a variant collection is a later addition. This amends ADR 259's description of what a fragment for one model accepts.

### Custom collection classes are registered for the base only

`orm({ collections: { Bug: BugCollection } })` is accepted today and gives `db.Bug` that class. Keeping a class through `variant()` needs the change ADR 265 lists under "later decisions". Until it exists, the `collections` option's key type excludes variant models, and the client refuses a class registered for a variant model when it is created, with `ORM.ARGUMENT_INVALID` naming the variant and saying to register a class for the base. Supporting it later only adds something.

### Upsert works on a variant with its own table

`db.Feature.upsert(...)` on an existing feature works today: it updates the feature's own fields (observed). Making `db.Feature` the narrowed collection must not take that away, so `upsert` through `variant()` and on a variant collection works for a variant with its own table: an existing row of the variant is updated in both tables, a new one is created in both, and a key another variant's row holds is refused as for shared-table variants. Today `variant('feature').upsert(...)` is refused with `ORM.OPERATION_UNSUPPORTED`.

### Rows are written only through a variant

ADR 309 states that the ORM writes a row only through a variant, so every row's discriminator names a variant and its variant row exists. The client enforces that at compile time and at run time: `create`, `createAll`, `createAndCount` and `upsert` on a polymorphic base without `variant()`, and nested `r.create(...)` on a relation whose target is a polymorphic base, are refused in the types (no overload accepts them) and at run time with the new code `ORM.VARIANT_REQUIRED` (`meta`: `method`, `model`, `namespaceId`, `variants`, the declared discriminator values). Its message says to call `variant(value)`. A discriminator default does not bypass this. The type error says the same, not "Property 'type' is missing". The discriminator stays refused in create and update input.

### A required variant field is required, in the types, the client and the database

A field the contract declares required on a variant (`nullable: false` in the domain) is required in every create input of that variant, read from the domain field, not from the shared column's nullability. At run time a create without it is refused with the new code `ORM.FIELD_REQUIRED` (`meta`: `method`, `model`, `field`, `variant`).

On a variant that shares the base table, the contract derives a check on the base table, one per such column: `"type" NOT IN ('bug') OR "severity" IS NOT NULL`, listing every variant that maps the column and declares it required, with each value written through the discriminator's codec. It is built where ADR 309 builds the discriminator's value set (`buildSqlContractFromDefinition`), as a structured check kind so `contract print` recognises it as derived and writes no `@@check` for it, and rendered by the target on managed tables only, as the discriminator check is. Targets that render no such check (SQLite, MySQL) keep their contracts unchanged.

The planner treats a new or changed derived check as it treats a column becoming `NOT NULL`: the plan marks the check as one that rows may lack a value for, naming the field (`Bug.severity`) and limited to that variant's rows. `migration plan` runs without a database, so it writes the check; `db migrate` and `db update` stop before changing anything when a bug row holds null, naming `Bug.severity` and `--backfill`, as they do for `NOT NULL` today. With `--backfill Bug.severity`, the plan fills only bug rows before the check. This holds when the schema changes (a field becomes required, a required field is added) and when it does not (upgrading to the release that derives the check, over rows written by the defects above).

Why the database: the client cannot protect writes from raw SQL, other applications or older releases, and a migration needs a storage fact to ask for a backfill. Hibernate 6 generates the same check for a non-null subclass column in a single table; we already derive discriminator and value-object checks. Cost: every contract with a required shared-table variant field gets a new check, its storage hash changes, and `db update` or `migration plan` plans it. That is why it lands before 8.0.

### A migration that changes where a variant is stored is refused, with the hand-written route

ADR 348 lists "moving a variant between single-table and multi-table storage" among the changes that stay hand-written migrations. Today the planner instead plans a lossy change without saying so. `migration plan` works without a database, so it cannot know whether the variant has rows. The plan for a variant that gains or loses a table of its own therefore starts with a precheck that no row of that variant exists, the kind of precheck the planner already writes for checks over existing rows. On a database with such rows the precheck stops the apply before anything changes, and its message gives the hand-written route: a migration that creates the table, copies each row's values by the base key, then removes the old columns or table, and deletes the planner's precheck, which would otherwise still stop it. `db update`'s refusal points to `migration plan` or `migration new` to write that migration. The precheck is written by the SQL family's planner, so SQLite and MySQL get it too. With no such rows the plan applies as today, except that a storage move never drops a column another variant still maps. Because `migration plan` cannot see the rows, it prints a notice that the migration stops on a database holding rows of the variant, and `migration.ts` carries the same text beside the precheck, so the reviewer of the migration sees it before it reaches production. `db update` plans the same check and stops at it while applying, before changing anything, as `db migrate` does.

On PostgreSQL, renaming a variant's field whose column another variant shares asks, as a dropped column does, with `--delete` and the route the existing `--rename` refusal already gives. SQLite and MySQL keep their current behaviour, since their polymorphism is not audited here (see Non-goals).

Planning the move automatically would reverse part of ADR 348. It only turns a refusal into a working plan, so it can come in any 8.x.

### The contract refuses what it cannot honour

The SQL contract builder (`buildSqlContractFromDefinition`, where shared-table variant refusals already live) refuses, and PSL places each refusal at its source position (ADR 306):

- two variants that map one column with different types (codec or type parameters);
- a variant field whose name is a base field's name, or whose column is a base field's column, unless it restates the base field exactly; an exact restatement is accepted and emitted once, on the base, as MongoDB PSL already does;
- on a variant with its own table, a field of another name in the column of the base's key, whatever its type: the variant inherits the key, and its table gets that column to join on;
- a variant with its own table whose base has no primary key;
- `@default(autoincrement())` on a field of a variant that shares the base table.

Each refusal has its own PSL diagnostic code, named after the situation (for example `PSL_VARIANT_FIELD_DIFFERS_FROM_BASE`, the code MongoDB PSL uses, `PSL_VARIANT_COLUMN_TYPE_CONFLICT`, `PSL_VARIANT_TABLE_NEEDS_BASE_KEY`, `PSL_VARIANT_SHARED_AUTOINCREMENT`); the builder's own refusal carries the same situation in its `meta`. `defineContract` refuses with `CONTRACT.VALIDATION_FAILED` naming the key. `validateSqlContractFully` also checks that each field's codec matches its column's, so a hand-written `contract.json` is covered. The SQL `defineContract` builder refuses `discriminator`, `variants` and `base` at run time in its own lowering, before `buildSqlContractFromDefinition`, which PSL uses to pass those keys through, until it supports polymorphism.

Django refuses a field that clashes with its parent's; every single-table ORM has one type per column.

### What compiles matches what runs

- `variant()` after `select()` keeps the selection, narrowed to the variant; after `include()` keeps the included relations.
- `select`, `include` and relation callbacks before `create` on a variant with its own table are honoured (open fix prisma/orm#31117).
- `upsert` through `variant()` refuses a key another variant's row holds and leaves that row unchanged (open fix prisma/orm#31118).
- `ResultType<typeof db.Bug>` is the emitted `Scalars<Models.public_Bug>`.
- Errors and hover text on a variant collection name the variant model.

## Breaking changes

Each has upgrade instructions and a release-note entry.

| Before | After | What the user does |
| --- | --- | --- |
| `db.Bug` reads, updates, deletes and groups every row of `tasks`; `db.Feature` acts on `features` alone | Only bug rows; `db.Feature` joins and writes both tables | Remove manual `type` filters; review bulk writes that relied on the old scope |
| `db.Bug`'s row, filters and update data are own fields only; create input is own fields | Base and own fields; create requires the base's required fields | Add base fields to `db.Bug.create` calls |
| An authored `@@check` named `<table>_<column>_required` (or with that prefix) | Refused: the name is reserved for the derived check of a required variant field | Rename the check |
| `db.Task.variant('bug').updateAll(...)` / `deleteAll()` compile without `where` | They need a `where` | Add a `where`; to change every bug on purpose, write `db.Bug.where(all()).deleteAll()` |
| A custom class registered for a variant model | Refused when the client is created | Register the class for the base; call `variant()` |
| `db.Task.create({ type, ... })`, base create with a discriminator default, base `createAll`, nested `r.create(...)` on a polymorphic target | Type error and `ORM.VARIANT_REQUIRED` | Use `variant('bug').create(...)` |
| `variant('bug').create({ title })` without a required own field | Type error and `ORM.FIELD_REQUIRED` | Supply the field |
| `create` on any model without a required foreign key or a relation callback compiled, and the database refused it | Type error | Supply the key or a callback |
| `meta.variant` of `ORM.OPERATION_UNSUPPORTED` with `reason` `mti-variant` or `variant-already-selected` was the name of the variant's model | The discriminator value, as in every other ORM error; the model's name is in `meta.variantModel` | Read `meta.variantModel` |
| `select`/`include` before `variant()` | Result type is the selection or keeps the include | Remove casts that worked around it |
| `include` through a relation to an own-table variant returned own fields only; nested `deleteAll` left the base row | Full rows; deletes both | None |
| No check on required shared-table variant fields | Derived check; storage hash changes | Run `db update` or `migration plan`; backfill existing nulls when asked |
| Adding or removing `@@map` on a variant with rows planned an empty table | Stops at a precheck, with the hand-written route | Write the migration by hand |
| Renaming a shared-column variant field planned a new column | Asks | Answer, or write the migration by hand |
| Four contract shapes accepted; `defineContract` ignored polymorphism keys | Refused at emit | Change the schema as the diagnostic says |

The upgrade instructions also give queries that find rows damaged by the defects on earlier release candidates: shared-table variant rows with null in a required field, base rows whose discriminator names an own-table variant with no variant row, and rows of an own-table variant where a base field and a variant field map to the same column name, where an earlier `create()`, `createAll()` or nested `r.variant(value).create()` wrote one of the two values, the one given last, to both tables, with what to do about each. For the last kind a query can only find rows where the two columns are equal; it cannot prove that they are wrong.

### After 8.0.1

Bug fixes, the first of which can stop a build, with upgrade instructions and a release-note entry in the release that ships it.

| Today | New | What the user does |
| --- | --- | --- |
| `create` on any model with a relation callback compiles without a required key that the callback does not supply. The database refuses the row, unless a trigger or a default the contract does not declare fills the key | Type error | Supply the key or the callback of its own relation |
| When the discriminator is a foreign key, a `create` or `connect` on its relation, or from the row it points to, stores the row as another variant | `ORM.FIELD_IMMUTABLE`, and nothing is stored | Leave the relation out, or link the variant's own value |

## Non-goals

These only add things, so they can land in any 8.x. Each is recorded as a follow-up.

- Planning a variant's move between shared and own table automatically.
- `createAndCount` on a variant with its own table. It fails today through `variant()` and on `db.Feature` (observed: the insert breaks the foreign key to `tasks`), so supporting it only adds something.
- Relations *from* other models to a single-table variant in PSL, and required relations on a single-table variant (open pull requests prisma/orm#31250 and #31509, owned by their authors).
- Relation filters that narrow to a variant (`p.tasks.variant('bug').some(...)`).
- A custom collection class for a variant model, and keeping a class through `variant()`.
- Applying a fragment made from the base to a variant collection.
- Deriving a variant index's `where:` condition automatically, as ADR 173 says. ADR 173 is corrected: today the user writes the condition, and it is an opaque SQL expression (ADR 244), so the client cannot check it, and after a `--convert` of the variant's value the condition still names the old value; `contract.md` says both. That stays true after 8.0; deriving the condition later only adds something.
- Changing a row's variant. The update refuses the discriminator today; the docs give the route (delete and create, or raw SQL in a transaction).
- Polymorphism in the SQL `defineContract` builder.
- Better type errors for refused calls beyond the cases above.
- MongoDB, SQLite and MySQL. Fixes in shared code are not held back from them, and their tests must still pass, but their polymorphism is not audited here.
- The database cannot stop a base row whose own-table variant row is missing; that stays a property the client keeps by writing only through a variant.

## Requirements and acceptance criteria

Each holds on PostgreSQL, with an integration test against PGlite unless noted. Each listed defect also has a committed regression test.

**Variant collections**

1. `db.Bug.all()` returns only bug rows, each with every base and own field. `db.Bug.where(...).deleteAll()`, `updateAll()`, `updateAndCount()`, `deleteAndCount()`, `groupBy()` and aggregates touch only bug rows.
2. `db.Feature.where(...).deleteAll()` removes the `tasks` row and the `features` row. `db.Feature.create(...)` writes both and returns the full row.
3. `db.Bug.create({ title, severity })` sets `type` to `'bug'` and returns the full row.
4. Through `Person.features`: `include` returns full feature rows; `select` and `where` in a refinement and relation filters accept inherited fields; nested `deleteAll`, `create`, `connect` and `disconnect` act on feature rows and leave no base row without its variant row; `r.variant(...)` on that relation does not compile and throws at run time.
5. Type tests: the row of `db.Bug` equals the row of `db.Task.variant('bug')`; `ResultType<typeof db.Bug>` equals `Scalars<Models.public_Bug>`; base-field `where`, `orderBy`, `select`, `include` and update compile on `db.Bug`; `db.Bug.variant(...)`, `db.Bug.deleteAll()` and `db.Task.variant('bug').deleteAll()` without `where` do not compile; `db.Bug.where(all()).deleteAll()` and `db.Task.variant('bug').where(all()).deleteAll()` compile and run, and delete only bug rows. An error on `db.Bug`, such as an unknown field, names `Bug`.
6. A variant in another namespace than its base: `db.<variantNs>.Bug` reads and writes the base's table in the base's namespace.
7. `collections: { Bug: BugCollection }` does not compile, and throws `ORM.ARGUMENT_INVALID` when the client is created.
8. `db.Bug.fragment(...)` and `db.Task.variant('bug').fragment(...)` compile, do not throw, and apply to `db.Bug` and `db.Task.variant('bug')`; a `db.fragment` declaring a base field applies to `db.Bug`.

**A variant's own fields**

9. On `db.Bug`, `db.Feature` and after `variant()`: update data setting an own field (in the base table and in the variant's own table, and both at once, also through nested `r.variant(v).updateAll`/`updateFirst` and `upsert`'s update data), object-form `where`, `select`, `groupBy`, `distinct`, `distinctOn`, `cursor`, and `sum`/`min`/`max` on own fields compile and return the right rows.

**Writes through a variant**

10. `db.Task.create({ title, type: 'feature' })`, `db.Task.create({ title })` and nested `r.create(...)` on a polymorphic relation target do not compile, and at run time each throws `ORM.VARIANT_REQUIRED`; nothing is written. The same with a discriminator `@default`. `createAll`, `createAndCount` and `upsert` on the base likewise.
11. `variant('bug').create({ title })` does not compile, and at run time throws `ORM.FIELD_REQUIRED` naming `severity`; nothing is written. Same for `createAll`, `upsert`'s create row, and nested `r.variant('bug').create(...)`.
12. `variant('chore').upsert(...)` and `db.Chore.upsert(...)` on a bug's key reject and leave the bug unchanged, on PostgreSQL. `variant('feature').upsert(...)` and `db.Feature.upsert(...)` update an existing feature in both tables, create a new one in both, and reject a bug's key.
13. `variant('feature').select(...).create(...)` returns the selection; `include` before it loads the relation; a relation callback in the row works.

**Types match rows**

14. `db.Task.select('id', 'title').variant('bug')` and `db.Task.include('comments').variant('bug')` have result types equal to their run-time rows.

**Database and migrations**

15. A contract with `Bug { severity String }` sharing `tasks` has the derived check on `tasks`; inserting a bug with null `severity` by raw SQL fails; a chore with null `severity` is accepted; `db verify` passes on a database built from it; `contract print` of the contract writes no `@@check` for it, and the printed PSL emits back to the same storage hash.
16. Changing `severity String?` to `String`, or adding `rank Int` to `Bug`, while a bug row holds null: `db update`, and `db migrate` of a plan from `migration plan`, stop before changing anything with an error naming `Bug.<field>` (not another variant's field) and `--backfill`; with `--backfill Bug.<field>` the migration applies, fills only bug rows, and leaves no null. When `Chore` maps the same column as optional, chores keep their nulls. With no null bug rows, no backfill is needed.
17. Upgrade: a database built by the current release (its contract captured from main) with a bug row whose `severity` is null, and an unchanged PSL schema: `db update`, and `db migrate` of a plan from `migration plan`, stop with the same error, and `--backfill Bug.severity` resolves it.
18. Adding or removing `@@map` on `Bug` while bug rows exist: `db update`, and `migration plan` + `db migrate`, stop at the precheck before changing anything, and the message gives the hand-written route; a hand-written migration that copies the rows and removes the precheck applies and keeps every value; `db update`'s refusal names `migration plan` or `migration new`. With no bug rows they apply as today, and a column `Chore` still maps is kept. `migration plan` prints the notice and `migration.ts` carries it. The same for a variant with no fields.
19. On PostgreSQL, renaming `Bug.note` to `Bug.remark` where `Chore.note` shares the column asks before planning (SQLite and MySQL are outside this project; see Non-goals).

**Contract**

20. Each refusal under "The contract refuses what it cannot honour" fails `contract emit` with its named diagnostic code at the field or attribute, naming both models where two are involved; the same contract built by hand fails validation. `defineContract` with `discriminator`, `variants` or `base` throws.

**Docs**

21. A new ADR records that a variant model's collection is its base narrowed to the variant and that a variant is not a filter; ADR 173, 174, 259 and 265 point to it where they say otherwise. ADR 309 is amended for the required-field check; ADR 173's index section says the condition is written by the user. The ORM client README, `skills/prisma-8/references/contract.md`, `queries-postgres.md` and `migrations.md` describe the behaviour, including that the SQL TypeScript builder cannot declare polymorphism, that a variant's storage move is hand-written, and how to change a row's variant. The error reference lists the new codes. Each breaking change has upgrade instructions and a release-note entry.

## Constraints

- The compatibility policy (`docs/oss/versioning.md`): after 8.0 no GA change may alter which code compiles or what a call does, except bug fixes. Everything in this spec lands before 8.0, except the bug fixes under "After 8.0.1".
- Never change the framework domain (`packages/1-framework`). If a design here needs it, stop and raise it. The planner's backfill marking uses the framework's existing `RowsWithoutValue`.
- One query, one statement (ADR 003) holds for a query plan; multi-statement writes are the statement graph's explicit orchestration in one transaction, as today.
- No target branches in shared code; target behaviour goes through adapters.
- Run only touched test files locally; CI runs the suites.

## Assumptions

- **Riskiest: the migration planner can ask for a backfill for a derived check, keyed by field and variant value, including when only the derived storage changed.** Tested first, in the first slice that adds the check. If it cannot, the fallback is a precheck that refuses the plan and names `--backfill`, as `db update` does for a model's first discriminator.
- Narrowing in the namespace member costs little type-checking time, because the variant type already exists for `variant()`. Measured on `examples/prisma-8-demo` in the slice that changes it.
- The planner can tell from the two contracts that a variant changes storage, and can write a precheck for "no row holds this discriminator value".
- prisma/orm#31117 and #31118 can be reviewed and landed as they are, after a rebase, with their author.

## Open questions

None that block the design.
