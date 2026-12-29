---
type: ADR
title: "A variant model's collection is its base narrowed to the variant"
description: "In the SQL ORM, `db.Bug` is the same collection as `db.Task.variant('bug')`, also as the target of a relation: only bugs, with the fields of both models. If a variant has its own table, writes reach that and the base's. A variant is no filter, so updating or deleting all bugs needs `where(all())`. In MongoDB, a variant is reached only through `variant()` on its base."
x-belongs-to: "/design/subjects/queries.md"
---

# ADR 353 — A variant model's collection is its base narrowed to the variant

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Queries](../../design/subjects/queries.md). <!-- recall -->

**Status:** Accepted
**Date:** 2026-12-22
**Builds on:** [ADR 173 — Polymorphism via discriminator and variants](ADR%20173%20-%20Polymorphism%20via%20discriminator%20and%20variants.md), [ADR 265 — A collection keeps its class through the chain](ADR%20265%20-%20A%20collection%20keeps%20its%20class%20through%20the%20chain.md), [ADR 259 — Query fragments are functions](ADR%20259%20-%20Query%20fragments%20are%20functions.md)

---

## At a glance

`Task` is a polymorphic model stored in table `tasks`. `Bug` is a variant in the same table, and `Feature` is a variant with a table of its own, `features`, joined to `tasks` by the primary key.

```prisma
model Task {
  id    Int    @id @default(autoincrement())
  title String
  type  String

  @@discriminator(type)
  @@map("tasks")
}

model Bug {
  severity String

  @@base(Task, "bug")
}

model Feature {
  priority   Int
  assigneeId Int?
  assignee   Person? @relation(fields: [assigneeId], references: [id])

  @@base(Task, "feature")
  @@map("features")
}

model Person {
  id       Int       @id
  features Feature[]
}
```

In the SQL ORM client, each variant is a collection, and it is the same collection `variant()` gives:

```ts
db.Bug;                     // db.Task.variant('bug')
db.Feature;                 // db.Task.variant('feature')

await db.Bug.all();         // only bugs, each with id, title, type: 'bug' and severity
await db.Feature.create({ title: 'Dark mode', priority: 1 });  // writes tasks and features
await db.Bug.where({ severity: 'low' }).deleteAll();           // deletes only bugs

db.Person.include('features', (features) => features.where({ title: 'Dark mode' }));

db.Bug.variant('bug');      // compile error: the variant is already selected
db.Bug.deleteAll();         // compile error: a variant is not a filter
db.Bug.where(all()).deleteAll();  // deletes every bug
```

On MySQL and MariaDB, `db.Feature.create(...)` throws `ORM.CAPABILITY_MISSING`: a create or upsert of a variant with its own table needs `db.returning`, which they do not have. To create a new feature there, insert both rows with the SQL query builder in one transaction. That does not replace an upsert, because the inserts fail when the feature exists.

## Context

[ADR 173](ADR%20173%20-%20Polymorphism%20via%20discriminator%20and%20variants.md) left open whether the ORM offers a collection for each variant or only for the base. [ADR 174](ADR%20174%20-%20Aggregate%20roots%20and%20relation%20strategies.md) said variants are reached through the base. The SQL client did neither on purpose. It built a collection for every model in the contract, so `db.Bug` existed, but it was a collection over the `Bug` model alone, and a variant model lists only the fields it adds:

- `db.Bug` covered every row of `tasks`, because nothing told it that only some rows are bugs. `db.Bug.where((b) => b.severity.isNull()).deleteAll()` deleted every feature and chore. Its rows were typed with `severity` alone.
- `db.Feature` covered `features` alone. `deleteAll()` left the row in `tasks`, and `create()` failed.
- A relation to a variant, such as `Person.features`, had the same defects in includes, relation filters and nested writes.

`db.Task.variant('bug')` already did the right thing in each case.

## Decision

**Wherever the client gives a collection of a variant model, it is the base model's collection narrowed to that variant.** That holds for:

- the namespace member, `db.Bug`, also when the variant is in another namespace than its base;
- the target of a relation whose target is a variant: in includes and their refinements, in relation filters, counts and orders, and in nested writes.

So a variant's collection reads only rows of the variant, with the base's fields and relations and its own. Its writes reach both tables of a variant that has its own, and its creates set the discriminator. Its type is the type `variant()` returns, with the variant already selected. `variant()` on it is therefore refused, in the types and at run time, as a second `variant()` is. In a nested write, the mutator of a relation to a variant has no `variant` member.

**A variant is not a filter.** A variant names a kind of row, not a condition the caller wrote. A bulk write on `db.Bug` needs a `where`, as one on `db.Post` does, and `where(all())` is how to write every bug. The reason is in ADR 265: "every bug" is as easy to reach by mistake as "every post".

**On a narrowed collection, what a package or an index adds comes from both models.** A callback's `indexes` holds the indexes of the base's table and those of the variant's own table. `using` holds the methods packages contribute for the base and those for the variant. On a shared name the variant's wins, as the variant's own relation wins over a base relation of the same name.

**Messages name the variant.** An error about `db.Bug` says `Bug`, not `Task`, in its message and in `meta.model`, and TypeScript prints its type as `VariantCollection<Contract, "Bug", "public">`. The exceptions are: `ORM.CAPABILITY_MISSING`, which for a create without `db.returning` names the capability and no model, and for an upsert gives the base in `meta.model`; `ORM.VARIANT_KEY_CONFLICT`, because the variants share the base's key; `ORM.FIELD_REQUIRED`, whose message names both models, and which gives the base in `meta.model` and the variant's discriminator value in `meta.variant`; a foreign key a nested write would set to null, which belongs to the model that declares it; and a fragment applied to the wrong collection, which it names by the call that gives each, such as `public.Task.variant('bug')`.

This applies to the SQL ORM client. The MongoDB client has no collection for a variant: a variant is reached through `variant()` on its base.

## How it works

One function, `collectionTargetOf`, turns a model name into the collection it stands for: the base's namespace and name, and the variant's discriminator value. One type, `CollectionTargetOf`, does the same for the compiler. The namespace member and every relation go through them. A resolved relation names the base model and the variant (`to`, `toVariantValue`), so code that follows a relation reads the base and narrows it, and never sees the variant model as a target of its own.

The columns a relation joins on can be on either of a variant's two tables. `Person.features` joins on `features.assigneeId`. A relation that references a key the variant inherits joins on `tasks.id`; the client follows one, but PSL does not accept it yet. `resolveRelationTargetColumns` says which table holds them. When it is the variant's own table:

- a read joins that table to the base table, as `variant()` does, and correlates on it;
- a nested create puts the parent's key on the insert into that table;
- `connect` and `disconnect` update that table, for the rows whose base row meets the criteria;
- the other nested writes find the base rows through that table.

Each query is still one statement, and a nested write is still several statements in one transaction ([ADR 003](ADR%20003%20-%20One%20Query%20One%20Statement.md)).

## Cost

Measured as type instantiations on 2026-12-22, with TypeScript 5.9.3, against the built packages. `examples/prisma-8-demo`, whose `Task` has two variants, goes from 1,246,258 to 1,292,561 (+3.7%); most of that is the two variants' collections, which now have the base's fields and relations. Eleven chains on `db.Bug` and `db.Feature` over the integration tests' polymorphism contract cost 43,764 as a whole program, and the same chains on `db.Task.variant(...)` 44,015, so the namespace member costs no more than the call. A schema without variants pays about 40 instantiations for each relation of a model whose update data is checked, and every query in `test/type-perf` stays within its budget and costs the same on 10 models and on 500.

## Consequences

- `db.Bug` and `db.Task.variant('bug')` are interchangeable. A fragment made from one applies to the other, and a value of one type is assignable to the other.
- A custom collection class cannot be registered for a variant, because `variant()` returns the base `Collection` type (ADR 265, "Later decisions"). Register it for the base model.
- A relation to a variant hides rows that are not of the variant. For a variant in the base table, a row of another variant whose foreign key column happens to hold a value is not a related row.
- In a callback, a variant's field has the nullability the variant declares, as in its row type: `b.severity` is not nullable on `db.Bug`, although its column is. An update of it refuses an expression that can be null. A nested write that would set it to null, such as `disconnect()` on a relation whose foreign key contains it, is refused. A column reached through `indexes` keeps its own nullability, because an index belongs to the table.
- `db.fragment` matches a variant's own field on the nullability the variant declares (ADR 259). A fragment that declares a required field of `Bug` as optional, which matched `db.Bug` by its nullable column, no longer does.
- A row in `tasks` whose discriminator says `feature` and that has no row in `features` is not in `db.Feature`. The client does not create such rows, because it writes only through a variant.

## Alternatives considered

- **Only the base is a collection**, as ADR 174 said and the MongoDB client does. It removes the entry point people who know an ORM with inheritance reach for first. Rails scopes `Bug.all` to `type = 'Bug'`; in Django, deleting a child of a multi-table model deletes its parent row; Hibernate filters a subclass query on the discriminator; Entity Framework Core offers both `context.Bugs` and `Tasks.OfType<Bug>()`, with one meaning.
- **A separate kind of collection for variants.** `variant()` already had the right behaviour. Two implementations of one meaning would drift apart, as these had.
- **`variant()` counts as a filter**, so that `db.Bug.deleteAll()` compiles. Then the shortest call on a variant's collection would delete every row of it, which the same call on any other collection refuses.
