---
type: Subject Page
title: "Row-level security on PostgreSQL"
description: "How an application states in its contract who may see or change which rows of a table on PostgreSQL, how Prisma ORM compares these policies with those in the database, and when it removes one. For example: policies are compared by a name that contains a hash of their content. It also shows how a target adds a kind of object for which the framework has no word. Supabase's roles belong to \"Extensions\"."
x-presents: [POS-84921, POS-67617]
x-belongs-to: /design/subjects/databases.md
---

# Row-level security on PostgreSQL

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Databases](../databases.md). <!-- recall -->

With *row-level security*, PostgreSQL decides for each row whether a user of the database may read or change it. The rules for this are *policies*. They also apply if a query reaches the database past the application's own checks, for example in raw SQL.[^ASM-336997] (PostgreSQL has roles that bypass them, such as `service_role` on Supabase.)

[^ASM-336997]: **ASM-336997.** Row-level security applies to every statement that reaches PostgreSQL, also to raw SQL, unless the role may bypass it. *Explained in:* [The extension for Supabase](../extensions/supabase.md#asuser-asanon-and-asservicerole-each-give-a-client-for-one-role)

You can state the policies in the contract, together with your models. Whoever changes or removes one changes who sees which rows.[^ASM-207550] So Prisma ORM never guesses whether two policies are the same[^POS-84921], and never removes one alone from a table that the contract doesn't list.[^POS-33021] But on a table that the contract lists and Prisma ORM manages, it drops every policy that isn't in the contract, and `db update` drops even one that somebody has made by hand.[^POS-436500] This page explains all three. It also shows how a target can add a kind of object for which [the framework](../databases.md) has no word.

[^ASM-207550]: **ASM-207550.** Whoever adds or removes a row-level security policy can change who may read or write which rows. *Explained in:* [Verifying and signing a database](../migrations/verifying.md#db-verify-allows-a-database-to-have-more-than-the-contract-lists)
[^POS-84921]: **POS-84921.** The target must add a hash of its content to the name of a policy, and Prisma ORM must look only for this name to find out whether the database has the right policy. *Scope:* PostgreSQL, because it rewrites the condition of a policy when it stores it. The exception is a policy whose exact name the author states with `@@map`.
[^POS-33021]: **POS-33021.** If the contract doesn't have a table, `db update` must plan to drop its policies only together with the table. *Scope:* PostgreSQL. `db verify` doesn't report such a policy by itself either. A table of another contract space, such as that of an extension, is left alone, and so is every table that the contract doesn't have if its default control policy isn't `managed`.
[^POS-436500]: **POS-436500.** `db update` must drop a policy that isn't in the contract, also one that somebody has made by hand. *Scope:* PostgreSQL, for tables that the contract lists and Prisma ORM manages, because `db update` compares the contract with the database itself. A migration is planned from two contracts and doesn't know of such a policy. As long as it is there, `db verify` fails. Whoever wants to keep it adds it to the contract.

## Row-level security policies are part of the contract

In a Prisma schema, you write each policy as a block of its own, for a model that has `@@rls`[^POS-86036]. Here, each user may read only their own profile:

[^POS-86036]: **POS-86036.** A policy may stand only on a model with `@@rls`. *Scope:* PostgreSQL. *Explained in:* [Prisma Schema Language](../data-contract/prisma-schema-language.md#targets-and-extensions-can-add-blocks-and-types-but-no-new-grammar)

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

The role `authenticated` and the function `auth.uid()` come from Supabase, which creates them in its databases ([Supabase](../extensions/supabase.md)). With another provider, you name your own.

The framework and the SQL family don't know the words `@@rls` and `policy_select`.[^POS-67617] The PostgreSQL target describes them as data: what the block and the attribute are called, what they may contain, and that a policy is possible only for a model with `@@rls`.[^POS-86036] The framework reads such descriptions, and works in the same way for every target and every extension that brings some ([ADR 236](../../../architecture%20docs/adrs/ADR%20236%20-%20Target-contributed%20model%20attributes.md)).[^POS-67617] In a contract in TypeScript, there are functions for the same purpose. Both ways use the same code of the target, so the same policy gives exactly the same `contract.json`.[^POS-88684]

[^POS-67617]: **POS-67617.** A target must add the kinds of objects that only its database has through interfaces that every target and extension can use, and the framework and the family must have no word for them. *Scope:* Every such kind in the contract and in migrations, for example the policies for row-level security on PostgreSQL. *Explained in:* [Data contract](../data-contract.md#the-contract-is-data-and-contains-no-code), [Databases](../databases.md#the-target-descriptor-supplies-a-databases-types-migration-operations-and-capabilities), [Adding a database](adding-a-database.md#the-target-descriptor-describes-your-database-to-prisma-orm)
[^POS-88684]: **POS-88684.** The same policy must give exactly the same `contract.json`, whether it is written in the Prisma schema or in TypeScript. *Scope:* PostgreSQL. Both ways use the same code of the target.

In a migration, too, policies are treated like other objects.[^POS-46004] They hang below their table in the description of the schema that the framework compares.[^POS-46004]

[^POS-46004]: **POS-46004.** Migrations must treat policies like other objects, below their table in the description of the schema that the shared code compares. *Scope:* PostgreSQL.

## Prisma ORM compares policies by a hash in their name

The PostgreSQL target adds a short hash of the content to the name of a policy: `profile_owner_read` becomes `profile_owner_read_` with eight characters after it.[^POS-84921] If the content changes, the name changes. To find out whether the database has the right policy, Prisma ORM only looks for the name ([ADR 234](../../../architecture%20docs/adrs/ADR%20234%20-%20Content-addressed%20wire%20names%20for%20Postgres-normalized%20objects.md)).[^POS-84921]

The condition itself can't be compared reliably, because PostgreSQL doesn't store it as it was written.[^ASM-105543] It adds or removes parentheses and spaces, for example. If Prisma ORM compared the texts, it would find a difference in nearly every policy, although nobody has changed any.

[^ASM-105543]: **ASM-105543.** PostgreSQL rewrites the SQL text of a condition or a check when it stores it, so the text that an author has written can't be compared with the one that the database returns. *Explained in:* [The contents of contract.json](../data-contract/contract-json.md#prisma-orm-recognizes-indexes-by-name-and-keys-by-their-columns)

If a policy exists already, you can state its exact name with `@@map`. It then gets no hash, and Prisma ORM compares the content as well, the condition character by character.[^POS-61863] If the policy in the database has another content, `db update` plans to drop it and to create it again as the contract has it. The comparison is reliable only with the text as PostgreSQL prints it. If you write such a condition by hand, Prisma ORM warns.[^POS-61863]

[^POS-61863]: **POS-61863.** A policy whose exact name the author states with `@@map` must get no hash, and Prisma ORM must compare its content as well, the condition character by character. *Scope:* PostgreSQL, for policies that exist already. If the policy in the database has another content, `db update` plans to drop it and to create it again as the contract has it. If the author writes such a condition by hand, Prisma ORM warns, because only the text as PostgreSQL prints it is compared reliably.

## `db update` can drop policies that the contract doesn't list

On a table that the contract lists and Prisma ORM manages, a policy that isn't in the contract is dropped[^POS-508535], and by `db update` even one that somebody has made by hand.[^POS-436500] On a table that the contract doesn't list, a policy goes only with the table.[^POS-33021] This matters because removing a policy can change who sees which rows.[^ASM-207550] (A policy applies to certain *roles*, which are users or groups of users in PostgreSQL.)

[^POS-508535]: **POS-508535.** If a policy is deleted from the contract and its model stays, the next migration or `db update` must drop it. *Scope:* PostgreSQL, for tables that Prisma ORM manages. This counts as a change of access: `migration plan` doesn't ask about it, so only the review of the migration shows it, unless the database forbids such changes. `db update` asks first, unless the policies of the database decide it.

- **If you delete a policy from the contract and keep the model, the policy is dropped on a table that Prisma ORM manages,** by the next migration or by `db update`. This counts as a change of access. `migration plan` doesn't ask about it, so only the review of the migration shows it, unless the database forbids such changes. `db update` asks first, unless the [policies of the database](../migrations/policies.md#the-data-protection-policy-covers-lost-data-and-removed-row-level-security) decide it.[^POS-508535]
- **If somebody has made a policy by hand on such a table, `db update` drops it, too,** because it compares the contract with the database itself. A migration is planned from two contracts, and doesn't know of such a policy. As long as the policy is there, `db verify` fails ([Verifying and signing a database](../migrations/verifying.md#db-verify-allows-a-database-to-have-more-than-the-contract-lists)). If you want to keep it, add it to the contract.[^POS-436500]
- **A table that loses its last policy stays closed.** As long as the model has `@@rls`, row-level security stays on.[^POS-27266] Without a policy, no row is visible to those to whom it applies.
- **A policy is removed only with its table, if the contract doesn't list the table.**[^POS-33021] In this case, `db update` plans to drop the whole table, unless it belongs to another contract space or the default control policy of the contract isn't `managed`, and its policies go with it.[^POS-33021] The command never removes only the policies.[^POS-33021] Without them, the rows would stay, and other users could read or write them. `db verify` doesn't report such a policy by itself either.[^POS-33021]
- **A policy in the way isn't cleared away.** PostgreSQL refuses to drop a table that is used in a policy of another table.[^POS-30933] If Prisma ORM sees such a policy, it doesn't write the plan, and names the policy.[^POS-30933] It sees those in the schemas that the contract names.[^POS-30933] With a policy in another schema, the migration fails only when it runs, and is undone.[^POS-30933] If the policy is in the contract, you change it there or keep the table. Otherwise, somebody has to remove it by hand. This is because removing a policy counts as a change of access.[^ASM-207550]
- **Prisma ORM checks that a role exists, and never creates or changes one.**[^POS-34087] If the contract names a role that the database lacks, `db verify` fails, also if the contract leaves the role to somebody else to manage.[^POS-34087] Other roles in the database are ignored.[^POS-34087]

[^POS-27266]: **POS-27266.** Row-level security must stay on for a table that loses its last policy, as long as its model has `@@rls`. *Scope:* PostgreSQL. Without a policy, no row is visible to those to whom row-level security applies.
[^POS-30933]: **POS-30933.** If a policy of another table uses a table that is to be dropped, Prisma ORM must not write the plan, and must name the policy. *Scope:* PostgreSQL, for policies in the schemas that the contract names. With one in another schema, the migration fails when it runs, and is undone. If the policy is in the contract, the author changes it there or keeps the table. Otherwise, somebody has to remove it by hand.
[^POS-34087]: **POS-34087.** Prisma ORM must check that a role that the contract names exists, and never create or change a role. *Scope:* PostgreSQL. If the role is missing, `db verify` fails, also if the contract leaves the role to somebody else to manage. Other roles in the database are ignored. *Explained in:* [Data contract](../data-contract.md#the-contract-is-data-and-contains-no-code)
