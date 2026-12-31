---
type: Subject Page
title: "The change policy and the data protection policy"
description: "How a team records in a database whether it may be changed only by migrations, and whether an operation may lose data or remove row-level security. What each command does under these policies, how a policy gets from a ref into the database, what the policies can't stop, and why no error suggests changing one. For example: by default, `db migrate` drops a table without a question. When migrations are the right way belongs to \"Changing a database\", and the file in which a ref declares policies to \"Refs\"."
x-belongs-to: /design/subjects/migrations.md
---

# The change policy and the data protection policy

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

The *[change policy](../../glossary.md#change-policy)* of a database says whether it may be changed by migrations, which can be reviewed, directly with commands such as `db update`, or in both ways. Its *[data protection policy](../../glossary.md#data-protection-policy)* says whether an operation may run that loses data, or that removes row-level security.

Every command that changes the database obeys the two policies. You have to record them in the database yourself, because Prisma ORM can't tell whether a database is production.

You protect production in two steps. First, declare the policies in the [ref](refs.md) `production`, and have the pull request reviewed:

```bash
prisma migration ref policy set production --change migrate
```

Then whoever is responsible for the database runs:

```bash
prisma db migrate --to production --permit-policy-change
```

From then on, only migrations can change production, and `db update` is refused there.

A migration can still drop a table, and the deploy [doesn't ask](#by-default-db-migrate-drops-a-table-without-asking). If a deploy must never lose data, add `--data-loss forbidden` to the first command, and `--access-widening forbidden` if it must never remove row-level security. This has a price: when you want to drop a column one day, you have to change the policy first.

The policies stop mistakes. They don't replace the review of the migrations, because [some losses can't be recognized](#the-data-protection-policy-covers-the-loss-of-data-and-the-removal-of-row-level-security). And they don't replace the access rights of the database, because [some people can get around them](#the-policies-stop-mistakes-and-dont-replace-access-rights).

If a command has refused because of a policy, correct what you were about to do, and leave the policy alone. If the error says that the ref and the database have different policies, report it to whoever owns the database.

## Each database records its own policies

Each database records its two policies itself, and every command finds them there, also without the repository ([ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)). Neither the URL of a database nor the name of its environment says that it is production. A separate command for production would protect only those who choose the right one. And a rule in a document is easily passed over, by an agent as well as by a person.

There are two policies because they answer two questions, and all four combinations occur. Once each database has recorded its own, development databases can be changed automatically, while production, and staging if the team decides so, change only after a review:

| | The data must be kept | The data can be lost |
| --- | --- | --- |
| **Only migrations** | Production | A staging database that is filled again from test data |
| **Also `db update`** | A database that a team shares for development. `db update` asks before it loses data there | Your own database |

A database in which nothing is recorded can be changed in both ways, and `db update` asks before it loses data or removes row-level security.

The policies cover the whole database, also the migrations of extensions. A command that doesn't use the policies, such as `db verify`, works with a role that may not read them.

## The change policy allows migrations, `db update`, or both

The change policy contains `migrate`, `reconcile` or both, the names of the [two ways to change a database](changing-a-database.md#use-migrations-if-you-have-to-control-what-happens-to-a-database-and-its-data-and-otherwise-db-update). `migrate` allows migrations: `db migrate` needs it, and so does a deploy with Prisma Composer, our deployment tool. `reconcile` allows direct changes: `db update`, `db init` and `db sign` need it.

`db sign` needs `reconcile` although it changes no table. It signs the database with whatever contract this satisfies, also one at which no migration starts or ends, and then `db migrate` could no longer change this database. `db sign` goes by the policy that the database records. It has no flag with which it could write another one from a ref into the database.

A command that isn't allowed is refused with `MIGRATION.CHANGE_POLICY_FORBIDS`, also in a dry run, and the message names the way that is allowed. In production, you plan a migration. On a database that allows only `reconcile`, you use `db update`.

`db sign --force` signs a database in spite of its change policy. It overrides nothing else. It still checks that the schema satisfies the contract, and changes neither the schema nor a policy. It exists for upgrades of Prisma ORM that change how hashes are computed, and only their instructions offer it.

## The data protection policy covers the loss of data and the removal of row-level security

The data protection policy has two settings, `dataLoss` for the loss of data and `accessWidening` for the removal of row-level security. `dataLoss` covers the operations of the [class](planning.md#the-class-of-an-operation-such-as-destructive-says-whether-it-can-lose-data) `destructive`, such as one that drops a table.

`accessWidening` covers two operations on PostgreSQL: disabling row-level security on a table, and dropping a row-level security policy that the same migration doesn't replace. Without this row-level security policy, more people may see the rows, or fewer. The operation doesn't show which, so it counts in both cases. On other databases, this setting covers nothing. Whether an operation changes access is decided by what it does, and never by a label that somebody has given it.

The policy lets some changes pass, and only the review can find them:

- a new row-level security policy, or a looser one that replaces another, even if it lets more people see the rows
- whatever somebody has written as raw SQL or as a change of data. Prisma ORM doesn't read it. It counts as a loss only if its author has given it the class `destructive`, and never as a removal of row-level security

The *control policy* in a contract is not one of these policies. It says whether Prisma ORM may change a certain table at all.

## By default, `db migrate` drops a table without asking

`db migrate` runs a migration without asking, because your team can review it beforehand. It never asks, whatever the level of the data protection policy, although the default level is called `with-consent`. Each of the two settings has one of three levels:

| Level | `db update` | `migration plan` | `db migrate` |
| --- | --- | --- | --- |
| `forbidden` | Refuses | Asks about a loss. Refuses, if you pass `--to` with a ref that declares this level | Refuses |
| `with-consent` | Asks. `--delete Coupon` consents to a loss, and each `--allow Parcel` to one operation that removes row-level security from this model | Asks about a loss | Runs it |
| `permitted` | Runs it | Asks about a loss | Runs it |

Under `with-consent`, everything depends on the review of the migration:

- The migration `tidy-parcels` in [Planning a migration](planning.md) drops the table `Coupon`. Its author consented when `migration plan` asked.
- Somebody writes an operation by hand that drops a table. Nobody was asked.
- A migration disables row-level security on the table of parcels. Nobody was asked either, because `migration plan` leaves this to the review.

Only `forbidden` stops such operations in a deploy, as far as Prisma ORM recognizes them. Each setting is for its own kind. If you forbid only the loss of data, row-level security can still be removed.

Consent doesn't help under `forbidden`, and the command is refused with `MIGRATION.DATA_PROTECTION_FORBIDS`. Nor does it help to copy the data elsewhere first, because the original is still dropped. A plan passes only if Prisma ORM sees no loss in it. If a field was meant to be renamed, say so with `--rename`. If its type changes, `migration plan --convert` lets the author write the conversion. But Prisma ORM doesn't check whether this conversion keeps the values. The reviewer has to.

`db init` isn't checked for data protection, because it only adds to the schema.

## A changed policy takes effect in a database only with `--permit-policy-change`

Without `--permit-policy-change`, a command refuses with `MIGRATION.POLICY_MISMATCH` if the policies of the ref differ from those that the database has. The two can differ because the ref says which policies its database should have, and the database records those that it has. The refusal applies to `db migrate --to production`, `db update --to production`, their dry runs, and a deploy with Prisma Composer. `migration status` only reports the difference. If the ref says nothing about a setting, it isn't compared, and the database keeps what it has.

A deploy doesn't take over the policies of the ref by itself, because they are there to stop a deploy. An agent with an edited ref, or a branch that somebody deploys to a shared database, would loosen the protection, and nobody would have decided that. So whoever runs the deploy has to say it, with `--permit-policy-change`. The flag needs a ref in `--to`. Without one, the command fails, because only a ref declares policies.

The run with the flag checks its migrations against the policies of the ref. If one of them breaks these policies, the run is refused, and the database keeps the old ones. Otherwise, the run brings the database to the contract of the ref, like any deploy, and writes the policies at the very end. If they were written first and the run then failed, the database would be left with a looser policy, and without the change for which it was loosened. On MongoDB, a run can fail even after it has written them, and then they stay. If there is nothing else to change, the run writes only the policies. The [ledger](../../glossary.md#ledger) has no entry for this, because it records migrations. The history of the ref in Git shows which policies were declared, and when.

Other deploys to the ref are refused until somebody has made this run. Start it from the commit that is to be deployed, because it also runs all pending migrations. Prisma Composer never passes the flag, so there somebody has to make the run by hand. If the ref no longer allows `migrate`, use `db update --to production --permit-policy-change`. Prisma Composer can't deploy to this database afterwards.

A team that has forbidden every loss can still drop a table for good. One pull request loosens the policy in the ref and contains the migration. Both are reviewed together, and one run brings both into the database. There is no command that changes only the policies of a database, because a team could then change them without the pull request. The looser policy stays until a later pull request and another such run tighten it again.

## The policies stop mistakes, and don't replace access rights

The policies stop a mistake: somebody has taken the wrong connection, or an agent tries the next command that comes to its mind.

Some people can get around the policies. Whoever may write the tables in which Prisma ORM keeps its records can change the policies there. Whoever may deploy can edit a ref and pass the flag. And other programs, such as `psql`, don't know the policies at all.

## No error message suggests changing a policy

No error, output or skill of Prisma ORM suggests that anybody change a policy, not even to a stricter one, and not even the owner of the database. It doesn't matter whether the text names a command or only describes what it does. An agent does what an error message offers. Suppose that its deploy is refused, because a migration drops a column in production. If the message said how to loosen the policy, the agent would do that next, and the column would be gone.

The message speaks about the work that was refused. If the column was only renamed, `--rename` says so. If it was meant to go, that is for the team to decide. And if the ref and the database have different policies, the message states the difference, and says to report it to whoever owns the database ([ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)).

The commands and the flag are described where somebody looks them up: in the help, the README, the skill and these pages, but not as an answer to a refusal. The skill, our instructions for agents, may also use the flag to rehearse a deploy on an empty scratch database. When a message repeats your command, it keeps the flag if you had passed it, and never adds it. The `migration ref policy` commands never mention the flag, and the help of `set` and `delete` says that a refusal is no reason to change a policy.
