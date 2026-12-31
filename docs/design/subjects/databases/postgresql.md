---
type: Subject Page
title: "PostgreSQL"
description: "What is particular to PostgreSQL among the databases of Prisma ORM: it is the reference for all others, and its target adds row-level security, for which the shared code has no word. For example: policies are compared by a name that contains a hash of their content. How PostgreSQL differs in another respect belongs to the subject of this respect, and which versions are supported belongs to \"Supported platforms\"."
x-presents: [POS-84921, POS-12533, POS-67617]
x-belongs-to: /design/subjects/databases.md
---

# PostgreSQL

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Databases](../databases.md). <!-- recall -->

The PostgreSQL target belongs to the SQL family, and is the reference for all other targets.[^POS-12533] They follow its patterns, and are meant to support all features of PostgreSQL, except where the database itself makes something impossible, or where another way is usual there ([Vision](../../00-purpose/vision.md#values)).[^POS-12533][^POS-24950]

[^POS-12533]: **POS-12533.** The PostgreSQL target must be the reference for all other targets, which follow its patterns. *Applies to:* Every target.
[^POS-24950]: **POS-24950.** The other targets are meant to support all features of PostgreSQL. *Applies to:* Every target, except where the database itself makes something impossible, or where another way is usual there.

Most of what applies to PostgreSQL is therefore explained on the other pages. This page is about something that only PostgreSQL has: *row-level security*. It shows how a target can add a kind of object of which the shared code knows nothing.

## Row-level security policies are part of the contract, and only the PostgreSQL target interprets them

With row-level security, PostgreSQL decides for each row whether a user of the database may read or change it. The rules for this are *policies*. An application can state them together with its models:

```prisma
model Profile {
  id     Int    @id
  userId String

  @@rls
}

policy_select profile_owner_read {
  target = Profile
  roles  = [authenticated]
  using  = sql`"userId"::uuid = auth.uid()`
}
```

The code that all databases share doesn't know the words `@@rls` and `policy_select`.[^POS-67617] The PostgreSQL target describes them as data: what the block and the attribute are called, what they may contain, and that a policy can only stand on a model with `@@rls`.[^POS-86036] The shared code reads such descriptions, and works in the same way for every target and every extension that brings some ([ADR 236](../../../architecture%20docs/adrs/ADR%20236%20-%20Target-contributed%20model%20attributes.md)).[^POS-67617] In a contract in TypeScript, there are functions for the same purpose. Both ways use the same code of the target, so the same policy gives exactly the same `contract.json`.[^POS-88684]

[^POS-67617]: **POS-67617.** A target must add the kinds of objects that only its database has through interfaces that every target and extension can use, and the framework and the family must have no word for them. *Applies to:* Every such kind in the contract and in migrations, for example the policies for row-level security on PostgreSQL. *Why:* [Data contract](../data-contract.md#targets-and-extensions-can-add-column-types-and-database-objects-to-the-contract), [Databases](../databases.md#the-target-descriptor-supplies-a-databases-types-migration-operations-and-capabilities)
[^POS-86036]: **POS-86036.** A policy may stand only on a model with `@@rls`. *Applies to:* PostgreSQL. *Why:* [Prisma Schema Language](../data-contract/prisma-schema-language.md#targets-and-extensions-can-add-blocks-and-types-but-cant-change-the-grammar)
[^POS-88684]: **POS-88684.** The same policy must give exactly the same `contract.json`, whether it is written in the Prisma schema or in TypeScript. *Applies to:* PostgreSQL. Both ways use the same code of the target.

In a migration, too, policies are treated like other objects.[^POS-46004] They hang below their table in the description of the schema that the shared code compares.[^POS-46004]

[^POS-46004]: **POS-46004.** Migrations must treat policies like other objects, below their table in the description of the schema that the shared code compares. *Applies to:* PostgreSQL.

## Prisma ORM compares policies by a name that contains a hash of their content

PostgreSQL doesn't store the condition of a policy as it was written. It adds or removes parentheses and spaces, for example. If Prisma ORM compared the texts, it would find a difference in nearly every policy, although nobody has changed any.

So the target adds a short hash of the content to the name: `profile_owner_read` becomes `profile_owner_read_` with eight characters after it.[^POS-84921] If the content changes, the name changes. To find out whether the database has the right policy, Prisma ORM only looks for the name ([ADR 234](../../../architecture%20docs/adrs/ADR%20234%20-%20Content-addressed%20wire%20names%20for%20Postgres-normalized%20objects.md)).[^POS-84921]

[^POS-84921]: **POS-84921.** The target must add a hash of its content to the name of a policy, and Prisma ORM must look only for this name to find out whether the database has the right policy. *Applies to:* PostgreSQL, because it rewrites the condition of a policy when it stores it. The exception is a policy whose exact name the author states with `@@map`.

If a policy exists already, its author can state the exact name with `@@map`. It then gets no hash, and Prisma ORM compares the content as well, the condition character by character.[^POS-61863] This is reliable only with the text as PostgreSQL prints it. If the author writes such a condition by hand, Prisma ORM warns.[^POS-61863]

[^POS-61863]: **POS-61863.** A policy whose exact name the author states with `@@map` must get no hash, and Prisma ORM must compare its content as well, the condition character by character. *Applies to:* PostgreSQL, for policies that exist already. If the author writes such a condition by hand, Prisma ORM warns, because only the text as PostgreSQL prints it is compared reliably.

## Prisma ORM drops a policy only together with its table, if the contract has neither

A role in PostgreSQL is a user or a group of users, and a policy applies to certain roles. Whoever removes a policy can thereby change who sees which rows. So these rules apply:

- **A table that loses its last policy stays closed.** As long as the model has `@@rls`, row-level security stays on.[^POS-27266] Without a policy, no row is visible to those to whom it applies.
- **A policy is removed only with its table, if the contract doesn't have the table.**[^POS-33021] In this case, `db update` plans to drop the whole table, unless it belongs to another contract space or the default control policy of the contract isn't `managed`, and its policies go with it.[^POS-33021] It never removes only the policy.[^POS-33021] A policy belongs to its table, and without it, the rows would stay, and other users could read or write them. `db verify` doesn't report such a policy by itself either.[^POS-33021]
- **A policy in the way isn't cleared away.** PostgreSQL refuses to drop a table that is used in a policy of another table.[^POS-30933] If Prisma ORM sees such a policy, it doesn't write the plan, and names the policy.[^POS-30933] It sees those in the schemas that the contract names.[^POS-30933] With a policy in another schema, the migration fails only when it runs, and is undone.[^POS-30933] If the policy is in the contract, the author changes it there or keeps the table. Otherwise, somebody removes it by hand. This is because removing a policy counts as a change of access, which has [rules of its own](../migrations/changing-a-database.md).
- **Prisma ORM checks that a role exists, and never creates or changes one.**[^POS-34087] If the contract names a role that the database lacks, `db verify` fails, also if the contract leaves the role to somebody else to manage.[^POS-34087] Other roles in the database are ignored.[^POS-34087]

[^POS-27266]: **POS-27266.** Row-level security must stay on for a table that loses its last policy, as long as its model has `@@rls`. *Applies to:* PostgreSQL. Without a policy, no row is visible to those to whom row-level security applies.
[^POS-33021]: **POS-33021.** If the contract doesn't have a table, `db update` must plan to drop its policies only together with the table. *Applies to:* PostgreSQL. `db verify` doesn't report such a policy by itself either. A table of another contract space, such as that of an extension, is left alone, and so is every table that the contract doesn't have if its default control policy isn't `managed`.
[^POS-30933]: **POS-30933.** If a policy of another table uses a table that is to be dropped, Prisma ORM must not write the plan, and must name the policy. *Applies to:* PostgreSQL, for policies in the schemas that the contract names. With one in another schema, the migration fails when it runs, and is undone.
[^POS-34087]: **POS-34087.** Prisma ORM must check that a role that the contract names exists, and never create or change a role. *Applies to:* PostgreSQL. If the role is missing, `db verify` fails, also if the contract leaves the role to somebody else to manage. Other roles in the database are ignored. *Why:* [Data contract](../data-contract.md#the-contract-says-what-the-database-must-have-not-how-to-create-it)
