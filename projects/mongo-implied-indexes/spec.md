# The indexes a MongoDB schema implies are the ones it gets

Linear: [MongoDB GA: the indexes a schema implies are the ones it gets](https://linear.app/prisma-company/project/P-TML-1223), in the initiative MongoDB GA.

## Problem

Three schemas mean one thing on PostgreSQL and another on MongoDB.

1. **A relation has no index.** `author User @relation(fields: [authorId], references: [id])` gets an index on `authorId` on PostgreSQL and none on MongoDB. `include('posts')` then makes MongoDB read the whole `posts` collection, on 7.0 once for every user in the result. Slow reads are the loudest complaint in the older MongoDB issues (#16916, #14871, #22878, #29000).
2. **`email String? @unique` allows one document without an email.** MongoDB indexes a missing value as null, so the second one fails with a duplicate key. PostgreSQL allows any number. `sparse: true` doesn't help when the field holds an explicit `null` (#3419, #13444, #17689, #20217).
3. **A one-to-one relation whose key isn't unique is accepted** (TML-4385). Two profiles can then belong to one user, and an include returns one of them without saying so. SQL refuses the schema. Requiring `@unique` first would push every optional one-to-one into case 2.

What should happen is recorded. ADR 161 gives a relation its index on SQL. `planning/decisions.md` on `planning/mongodb-ga` has the rows "Indexes for relations" and "`@unique` on an optional field", both decided by the coordinator and told to Will. The skill's `contract.md` states the one-to-one rule without limiting it to SQL.

An index is part of the storage hash, and refusing a schema breaks whoever wrote it, so all three are settled before GA.

## Outcome

A person or agent who knows how Prisma behaves on PostgreSQL writes the same relation and the same `@unique` on MongoDB and gets the same meaning. Everything implied is written out in `contract.json` and in the migration, where it can be read and refused.

## Design

### 1. A relation gets an index

For each relation written with `fields:` (`belongsTo` in TypeScript) on a model that has a collection, a Prisma 8 schema gets an ordinary ascending index on the stored names of those fields, in the order written. It has MongoDB's default name, such as `authorId_1` (ADR 317).

**Why this isn't magic.** The vision says code is "explicit and unambiguous, never magical". ADR 161 settled the same question for SQL: the schema is short, and the contract states each index as an entry of its own with its name. That holds here. The case is stronger on MongoDB, because without the index an include reads the whole collection.

**When none is added:**

- The relation says `index: false`.
- Its only local field is stored as `_id`, which MongoDB always indexes.
- The collection is `external` or `observed`, unless the relation says `index: true`. See "Collections Prisma doesn't manage".
- Another index already serves it. That is an index whose first keys are the relation's fields in the same order, and whose keys are all ascending or descending, or a hashed index on the relation's one field. Text, `2dsphere` and wildcard indexes don't serve an include. It also holds every document the include can look for: it isn't sparse, has no filter, and has no collation other than the collection's own (`simple` counts as none, and an option written with its usual default counts as left out, because MongoDB refuses a second index beside such a one). One filter is allowed, a variant's own condition for a relation of that variant.
- More than one of its fields is a list. MongoDB can't index two lists of one document, so the index would make writes fail. This also holds when they are lists only on another variant of the collection, because the index covers that variant's documents too.

This departs from ADR 161, which adds the index unless another one is on exactly the same columns, and otherwise lets the relation name the index that serves it. On MongoDB the relation has no foreign key entry in which to record a name, and MongoDB advises dropping an index that is the beginning of another. If the user later removes the longer index, the next plan creates the relation's own.

**`index:` on a relation** takes `true` or `false`. `true` says that the index is meant: on a managed collection it is the default written out, and on any other it adds the index and silences the warning below. A name, which SQL accepts, is refused: the contract has no place for it, and an index that serves the relation is found without it. On the side without `fields:` it is refused, as on SQL. In TypeScript it is an option of `belongsTo` only. SQL nests it under `fk`, which MongoDB doesn't have.

**When the name is taken.** An index the user wrote without a name can be called `authorId_1` and not serve the relation, for example `@@index([authorId], sparse: true)`, or an index another variant writes on the same field. The schema is refused at the relation. The message says that the relation implies `authorId_1` and offers two ways out: name the other index with `map:`, or write `index: false`. If the other index is unique, the first way is different: keep it, and write a second, plain index with a name for the relation, such as `@@index([authorId], map: "authorId_lookup")`. Renaming the unique index would drop it and build it again, and nothing would refuse a repeated value in between. ADR 317 rejects inventing a second name here. Two relations on different fields can also give one name, such as `a_1_b_1` for the fields `a` and `b` and for one field `a_1_b`. The second is then refused, and the message says to write an index with a name for one of them, or `index: false`.

**Collections Prisma doesn't manage.** `db verify` must not report an index nobody wrote. MongoDB already follows this for the other thing Prisma derives: only a `managed` collection gets a validator, "since Prisma does not own the shape of its documents" ("10. MongoDB Family"). So what is implied follows the policy that governs the collection, read with `collectionControlPolicyOf`, and what the user writes is always kept.

| Policy | A relation's index | The filter on an optional `@unique` |
| --- | --- | --- |
| `managed` | added | added |
| `tolerated` | added, because Prisma creates such a collection with its indexes when it is absent; `contract emit` warns that `db verify` fails if the collection exists without it, and names `index: false` | added, with a warning that names `nullsDistinct: false` |
| `external`, `observed` | not added | added, because the user wrote the unique index; the same warning |

The policy has to be in the contract when it is built, because the validators and the indexes follow from it. The config helpers `typescriptContract` and `typescriptContractFromPath` can set a default policy on a finished contract, which is too late. They refuse one that would change the contract's policy, and say to write it in `defineContract` (TML-4468).

The warnings stop when the user states the choice: `index: true` or `false`, `nullsDistinct: true` or `false`, or an index of their own that serves the relation. SQL gives an index to every foreign key whatever the policy. There the user declared a foreign key, a thing of the database, and here only a relation.

**A Prisma 6 schema** gets no index and no change in its contract. But an include that Prisma 6 answered with one more query can now read the whole collection for each parent, on MongoDB 7.0. So `contract emit` gives one warning that lists the relations nothing serves, by the same rule, each with the line to add, such as `@@index([authorId])`. Prisma 6 accepts that line, and its `db push` builds the index. The warning is a slice of its own (TML-4752), which also settles how a team that doesn't want an index silences it. It changes no contract, so it can come after GA.

**A variant's relation** gets an index over the whole collection, as on SQL, where it goes on the base table (ADR 173). If it were limited to the variant, two variants with a relation on `authorId` would give two different indexes named `authorId_1`. Covering the collection, they share one.

**A list of ids** gets the same index, once the Prisma 6 reader project's relation over a list is in. MongoDB indexes each element and an include uses it.

### 2. `@unique` on an optional field ignores documents without a value

A unique index over one or more optional fields or lists gets a filter: each of them must hold a value. For `email String? @unique` the contract has:

```json
{ "keys": [{ "direction": 1, "field": "email" }], "kind": "mongo-index", "name": "email_1_not_null", "partialFilterExpression": { "email": { "$gte": "" } }, "unique": true }
```

`{ "$gte": <the lowest value of the type> }` matches every value of that type and neither `null` nor a missing field. The obvious forms don't work (run on 7.0.50 and 9.0.9; scripts and output in [evidence](evidence/)):

| Filter | Two documents without a value | Used for `where({ email })` |
| --- | --- | --- |
| `{ $type: 'string' }` | allowed | no, reads the whole collection |
| `{ $exists: true }` | refused when they hold `null` | yes |
| `{ $gte: '' }` | allowed | yes |

The last form behaved the same for text, `int`, `long`, `double`, `decimal`, ObjectId, date, UUID and bool, and on a collection with a default collation. MongoDB uses the index for equality, `in`, `>`, `upsert`, update and delete, on 7.0, 8.0, 8.3 and 9.0.

**It doesn't serve a relation.** With the plain `$lookup` the ORM sends for an include, MongoDB 8.0 and 8.3 don't use an index with a filter and read the whole collection for each parent. 7.0 and 9.0 use it (run on all four; the first version of this spec rested on 7.0 and 9.0 only). So an optional one-to-one gets an ordinary index for its relation, `userId_1`, beside `userId_1_not_null`. That also serves the queries listed next.

**What the index no longer serves,** and a plain unique one did:

- a sort by the field, `<`, "is not null", `where({ email: null })`, `in` with a `null` in it, and a plain `$lookup` on the field;
- for `@@unique([orgId, email])` with an optional `email`: `where({ orgId })`.

Who needs these writes `@@index([email])` or `@@index([orgId])` beside it. A relation on `orgId` gets its own index anyway.

**Its name** ends in `_not_null` when the user gives none. It would otherwise be `email_1`, and three things would go wrong. `@unique` beside `@@index([email])` would be refused for one name. A relation on the field, which needs its own index, would be refused too. And the old index would have to be dropped before the new one is built. ADR 317 rejects invented names because they "would depend on the order the indexes are written in, or change when another index appears". This one depends only on the index's own fields.

**Replacing one unique index by another.** MongoDB can't change an index in place, but it holds both at once when their names differ (run). So when a plan replaces a unique index with another unique one on the same keys, and both the name and the options differ, it creates the new one first and drops the old one after. The order in a plan is given below. A plain index that takes the old one's name comes last, as `@@index([email])` beside `email String? @unique` does with `email_1`. Uniqueness doesn't lapse. If two documents have the same value, the create fails and the old index is still there. This happens at the upgrade, and later whenever an optional field becomes required or the other way round. Otherwise the drop has to come first, and the plan warns that nothing enforces the uniqueness in between. That happens when both have one name: the user wrote `map:`, an optional unique field changes its type, or another field of a compound index becomes the optional one. It also happens when only the name changes, such as `User_email_key` to `email_1` on a required field, because MongoDB refuses two indexes with one content, and when the new name is still held by another index that waits to be replaced. ADR 317 says drops always run first, because MongoDB refuses an index with the content of one it already holds. Here the contents differ, so the reason doesn't apply, and the ADR gets this exception.

**Before a unique index is dropped and built again under the same name,** in `db update` as in a migration, Prisma looks for documents with equal values for the new index and stops with nothing changed when it finds some. All these checks run before the first drop of the plan. Today a plan drops every changed index and then creates them, so one create that fails leaves the indexes after it missing too, on other collections as well (run). If that check turns out large to build, a warning comes before the drop instead. Today `db update` says nothing, and equal values leave the collection without the index (run, with an index that changes its collation).

**The order of a plan,** shared with the contract-fields project, which adds writes to it:

1. rename collections, then create new ones;
2. drop indexes, except a unique index that another one replaces;
3. create the unique indexes that only gain the filter, then drop those they replace;
4. rewrite documents, the writes of `[]` and of Prisma 6's literal defaults among them;
5. create the other unique indexes that replace one, then drop those they replace;
6. create all other indexes;
7. change validators, after checking the documents, then the other collection options;
8. drop collections.

Step 3 comes before the rewrites because the old index would refuse some of them. In `@@unique([orgId, active, code])` with an optional `code`, one document lacks `active` and another has `false`, both without a `code`. Writing the default into the first gives two equal entries in the old index, and the new one holds neither (run). Removing an enum value from an optional unique field writes a second `null`, which the old index refuses too. An index that only gains the filter covers fewer documents than the old one, so it can be built on any data the old one allowed. One that loses the filter, because a field becomes required, covers more, and has to wait until the rewrites have filled the missing values. So does one whose field changes its type in the same plan, because the new filter doesn't hold values that are still of the old type.

**Rules:**

- **Several fields.** A document without a value in any optional field of the index never conflicts, as on PostgreSQL.
- **The lowest value** is declared on the MongoDB data type, beside `bsonTypes`, in its stored form, so an extension's type can have one: `""`, `false`, minus infinity for the four number types, the zero ObjectId, the earliest JavaScript date, empty binary. It is final once released. Two `NaN`s are allowed, which PostgreSQL refuses.
- **A field without one** (`Json`, `Bson`, a value object) is refused in an optional unique index. The message offers a required field, a written filter, or `nullsDistinct: false`. An enum follows its codec.
- **A list,** optional or required, gets the filter for its elements. Several documents may hold an empty list; no two may share an element. A plain unique index refuses the second empty list, and an empty list is a normal value of a required list (run on 7.0, 8.3 and 9.0 by the Prisma 6 reader project).
- **A list whose elements may be null** is refused in a unique index unless it says `nullsDistinct: false`. No filter helps: `["a", null]` and `["b", null]` conflict, because a document that the filter lets in is indexed with all its elements (same run).
- **A filter or `sparse: true` the user writes** is kept as written, and nothing is added. `sparse: false` counts as not written, as in `indexLookupKey`.
- **A variant's unique index** has the variant's condition as well, as today.

**`nullsDistinct: false`** on `@unique` and `@@unique`, and as an option of a unique index in TypeScript, gives the plain unique index with its plain name. A missing value then counts as a value: one document without an email, or one for each `orgId` in `@@unique([orgId, email])`. `contract print` needs it to describe a database Prisma 6 built, and a team needs it to keep its index. The name follows PostgreSQL's `NULLS NOT DISTINCT` and Django's `nulls_distinct=False`. `true` is the default written out, and silences the warning on a collection Prisma doesn't manage. The option is refused beside `filter` or `sparse: true`, and where no field is optional or a list. It is an authoring option: the contract holds only the resulting index. Other tools are split between this word and "nulls not distinct". Our own language decides: an option that switches a default off names the thing and says `false`, as `index: false` does. `nullsNotDistinct` is refused with the exact replacement, because people who know PostgreSQL or Drizzle will write it. The documentation opens with the effect: "At most one document may have no email. A missing field and `null` count as the same value."

**Values JSON can't hold** (ObjectId, date, binary, minus infinity) are written in `partialFilterExpression` as Extended JSON, in the form the migration-values project's converter writes. The contract-fields project owns the format and decided this (its spec, "How BSON values are written in `contract.json`"): a filter then reads the same in the schema, in `contract.json` and in `ops.json`, and its dates are readable.

- **They stay in that form** in the contract, the hash, the schema IR and `indexLookupKey`. They are converted in two places: introspection turns what the server returns into it, and the command to the server turns it back. Comparing converted values would make all dates equal, and `-Infinity` equal to `null`.
- **In a filter a user writes** the same form is accepted in both languages and documented. TypeScript also takes `new Date(…)`, `new ObjectId(…)` and the other BSON values, as `migration.ts` does, and `defineContract` converts them. It recognises them by their type tag (`_bsontype`), not by a class, for the same reason. PSL has only the JSON form. Another spelling of the same value, or a malformed one, is refused at `contract emit` with the right spelling. So is one in a stored `contract.json` of the new format when it is read, because two spellings would give one index two hashes. That check builds no BSON value, because a contract is read and written where no driver is loaded (ADR 274). The migration-values project provides it beside its converter.
- **Numbers are compared by value,** not by their text, because the driver returns a long 5 and a double 5.0 as one number and MongoDB takes them for the same index. The contract and its hash keep the exact text.
- **8.0.1 sent `{ "$gte": { "$oid": "…" } }` as it stands,** and MongoDB takes it for a comparison with an object that has a key `$oid`, so the index holds no document (run). A contract without `documentShapes` is one that 8.0.1 wrote. In it such an object means that literal object, whatever its spelling, so old snapshots still load. The first plan after the upgrade therefore sees a difference and replaces the index. Introspection keeps the literal object apart from an ObjectId, so that `db verify` reports the index and `db update` replaces it. Only `dropIndex` can name a filter with a literal object.
- **An older release** would misread these values. So this ships in the release in which the contract format changes, which older releases refuse, and not before the pull request that adds `documentShapes`.
- **`migration.ts`** needs `new ObjectId(…)`, `new Date(…)` and so on with their imports. The planner's `createIndex` and `dropIndex` calls print them, in the MongoDB target. `jsonToTsSource` is in the framework and doesn't change.

### 3. A relation to one document needs a unique key on the other side

Two relations load one document, and both can find several today:

- **One-to-one, from the side without the key** (TML-4385): `profile Profile?` when `Profile.userId` isn't unique.
- **The side with the key, when it references another field than the id** (TML-4463): `author User @relation(fields: [authorName], references: [name])` when `name` isn't unique. An include then returns one of the matching users without saying so. PostgreSQL refuses such a foreign key, and Prisma 6 refuses the schema on MongoDB too, by the same rule ([run](evidence/prisma6-references.md)), so the Prisma 6 reader needs nothing.

Both are refused unless the fields the relation looks up are `_id` or have a unique index on exactly those fields, in any order. One function decides it for both. A to-many relation from a field that isn't unique loads every match and stays accepted.

The filter of section 2, `nullsDistinct: false`, `sparse: true`, a collation, and the variant's condition for a relation to that variant all keep the promise and count. A filter other than section 2's doesn't, because we don't prove what it covers; the message says to use `@unique` instead.

For a one-to-one relation PSL reports `PSL_NON_UNIQUE_BACKRELATION` with SQL's wording, and TypeScript the matching contract error. For referenced fields the message names the line to write, `@unique` on the field or `@@unique` on several, and says to reference the id when the values aren't unique.

### Where it happens

Sections 1 and 2 are steps in `@internal/mongo-contract-ts` that PSL and `defineContract` call, in this order: the filter of section 2, which also gives an unnamed index its `_not_null` name, `nameIndexes`, the relation indexes, `mergeRedundantIndexes`. They are not in the builder: the Prisma 6 reader uses it, and ADR 252 names "deriving an index for a foreign key" as something no builder step may do to its contract. The relation's `index: false` and `nullsDistinct` are inputs to these steps, which remove them; the builder's own types don't have them.

The definition's `IndexNode` gains one fact, that an index on a variant covers the whole collection, which only the relation step sets and `checkModelIndexes` honours. Implied indexes come after a model's written ones, and the relation step reports its own refusals, so no builder refusal points at an index the source didn't write. A relation whose fields the model doesn't declare is left for the builder to refuse.

Section 3 is a family rule and goes in the builder, once for every source. Prisma 6 already refuses such a schema.

## What an existing project sees

**Signing with a Prisma 6 schema** changes nothing. A team that replaced Prisma's index by hand sees the difference `db sign` reports today; the guide tells it to write the index in a Prisma 8 schema. `contract print` can't write it, because it reads the Prisma 6 schema and not the database.

**Prisma 6's `db push` after the move** changes the indexes back to what the Prisma 6 schema says (prisma/orm#12751 reports that it deletes indexes it doesn't know). The guide says to stop using it once Prisma 8 migrates the database. Manual QA runs it to say exactly what happens.

**Moving from a Prisma 6 schema to a Prisma 8 one** goes one of two ways:

- **`contract print` (project 2.2), recommended.** The first plan changes no index. It still writes missing lists and defaults and adds validators (contract-fields project). Print writes `index: false` on a relation nothing serves, and `nullsDistinct: false` on an optional unique field. It lists both, with what removing them does. The team then takes each new index when it chooses. For a unique index it removes `map:` together with `nullsDistinct: false`: with the old name kept, the old index has to be dropped first. The plan's warning in that case says to remove or change `map:`.
- **Written by hand.** The first plan creates the relation indexes and replaces the optional unique ones. Names change too, such as `User_email_key` to `email_1_not_null`, unless `map:` keeps them.

**A Prisma 8 schema from 8.0.1:** `contract emit` changes the storage hash, and `migration plan` creates and replaces the indexes. `index: false` and `nullsDistinct: false` keep the database as it is.

**For everybody,** in the upgrade instructions and the skill's migration page:

- which queries lose their index, and the line that keeps them fast. To have it in place before the upgrade, it needs a name, `@@index([email], map: "email_sort")`, because 8.0.1 merges an unnamed one into `email_1`;
- queries that find repeated values, and two documents behind a one-to-one, before the plan does;
- how long a build may take on a large collection, that reads and writes go on meanwhile, how to build a relation's index beforehand under the same name, and that `db migrate` can be run again after a timeout. Manual QA runs the last three on a large collection before we write them;
- the warnings for a collection Prisma doesn't manage, and what to write.

The release has one upgrade text, written with the contract-fields project, whose format change ships with section 2. It lists both: the hash changes with no operations except where a validator changes, and the indexes that are created and replaced.

`migration plan` already lists each index it creates and drops, by collection and name.

## Non-goals

- Indexes on fields inside embedded documents (project 2.1). It has to follow section 2 before GA: a field counts as optional when any part of its path is.
- A setting that turns relation indexes off for a whole schema, as SQL's `foreignKeyDefaults` does. It can be added later.
- `nullsDistinct` on PostgreSQL. It can be added later under the same name.
- An index from `hasMany` without a `belongsTo` in TypeScript. The docs say that `belongsTo` gives it, as on SQL.
- Two null keys that join each other in an include (TML-4378).
- Any change in `packages/1-framework`, except what [slice 1b](slices/unfinished-index.md#what-belongs-to-this-slice) allows.

## Acceptance criteria

1. A relation in PSL and the same one in TypeScript give byte-identical contracts with the index `authorId_1`. `index: false` leaves it out in both.
2. No index is added for each case under "When none is added". One is added beside a named index that is filtered, sparse, has its own collation, or has the relation's field as a later key. For each of these without a name, and for another variant's index, the schema is refused at the relation with the message described.
3. On a real server, `include` of a to-many relation, of a relation on a variant and of an optional one-to-one uses an index, shown by `explain`.
4. For each supported type, an optional unique field accepts several documents with `null` and several without the field, refuses a repeated value, and `where` by equality, `in` and `upsert` use the index. Tested on 7.0, 8.x and 9.0, and on a collection with a default collation.
5. The same for a compound unique index with one optional field, and for a variant's. For a list, optional or required: several empty lists are accepted and a shared element is refused; a list with nullable elements is refused at `contract emit` unless it says `nullsDistinct: false`.
6. For every type in criterion 4: `db init`, `db verify --strict` and a second plan report no difference; a live index with another bound, or with the literal object `{ $oid: … }` as its bound, is reported; the generated `migration.ts` gives the planner's `ops.json`; and the lowest value is pinned by a test that writes it out.
7. Replacing a plain unique index creates the new one before it drops the old. With a repeated value in the collection the migration fails and the old index is still there. With one name for both, the plan warns and says to remove or change `map:` when that is the cause; tested with `map:` and with a changed type. With one name for both and equal values for the new index, `db update` and `db migrate` stop before the drop, or have warned before it. It also warns when only the name changes. With a new plain index that takes the old name, the steps run in the order given. A plan that also writes a default, writes `[]` or removes an enum value applies to the documents described under "The order of a plan".
8. Every refusal in sections 1 and 2 names what to write, in both languages, at the right place in PSL. `nullsNotDistinct` is one of them. A stored `contract.json` with another spelling of a value is refused too.
9. `nullsDistinct: false` gives exactly the index 8.0.1 gave, name included.
10. A one-to-one relation without a unique key, and a relation to one document that references fields without a unique index, are refused in PSL and TypeScript, and accepted for each form in section 3, in any field order. A to-many relation from a field that isn't unique is accepted. Each message names the line to write, and the second one also the id as the way out.
11. A contract read from a Prisma 6 schema is byte-identical before and after. Emitting it warns once, with every relation nothing serves and the line to add, and doesn't warn when none is left.
12. For each control policy, `db verify` passes on a database that has only the indexes the user wrote, or `contract emit` has warned and named what to write. The warning goes away for each choice in the table.
13. In TypeScript, a filter with `new Date(…)` or `new ObjectId(…)` gives the same contract as the JSON form. Reading and writing a contract with such a filter loads neither `bson` nor the driver.
14. A plan from 8.0.1's contract to the new one applies to a database with data. The skill, the upgrade instructions, "10. MongoDB Family", ADRs 173 and 317 and a new decision record describe the behaviour.

## Constraints and assumptions

- Constraint: no change to the framework, except in [slice 1b](slices/unfinished-index.md#what-belongs-to-this-slice).
- Constraint: section 1 needs TML-4378, which makes an include name the variant. Section 2 needs the migration-values project's converter and ships with the contract-fields project's format change. Section 3 comes after section 2.
- Riskiest assumption: MongoDB goes on using a `$gte` filter for equality. It follows from the documented rule that a partial index is used when the query selects a subset of what the filter selects. A test with `explain` in CI guards it, on 7.0, 8.x and 9.0: the versions between the oldest and the newest behave differently.

## Alternatives rejected

- **Only warn about a missing relation index.** It leaves the slow read in place for everyone who doesn't read warnings, and can't become an index after GA.
- **Add a relation index unless one is on exactly the same fields,** as on SQL. It would build `authorId_1` beside `authorId_1_createdAt_-1`, which serves the same lookups.
- **Refuse `@unique` on an optional field.** It was the fallback if no filter worked. One does.
- **`sparse: true`.** It still holds an explicit `null`, and the ORM stores `null` when it is given one.
- **Keep `email_1` as the name of the filtered index.** See "Its name".
- **Convert the values when the contract is read.** See "They stay in that form".
