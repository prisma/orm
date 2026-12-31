---
type: Subject Page
title: "Refs"
description: "How a ref, a small file in the repository, says what the next deploy will do to an environment's database, who may change what it requires, and how the `db` ref records where the development database is. For example: no error advises removing a data invariant from a ref to make a deploy pass. What the policies in a ref mean belongs to \"The change policy and the data protection policy\"."
x-belongs-to: /design/subjects/migrations.md
---

# Refs

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

A *ref* is a small file in the repository that gives a contract a name. The ref of an environment, such as `production`, decides to which contract the next deploy brings the database of this environment. It is the file `migrations/app/refs/production.json`, and in a pull request it changes like this:

```diff
 {
   "formatVersion": 1,
-  "hash": "7b20…",
+  "hash": "c41e…",
   "invariants": []
 }
```

After this change, the next deploy runs the migrations that lead from the contract in the database's [signature](../../glossary.md#contract-signature) to the new one. A pull request can also add an id to `invariants`. Then the deploy makes sure that the data change with this id has run. If it adds or changes a policy, the deploy refuses until somebody permits the change.

People decide what the ref of an environment says, and it says what the database *should* have. The ref `db` is different: commands keep it up to date, and it records the contract with which the project's development database was last signed.

The examples come from [Migrations](../migrations.md), where a team makes the country of its users required. A is the contract with the optional country, and B the one with the required country. C adds a colleague's `Post` model to A, and D has both changes.

## A ref such as `production` is a file that names the contract for the next deploy

A deploy runs `prisma db migrate --to production`, and this brings the database to the contract that `production` names. So a team names its refs after its environments, keeps them with the migrations, and changes them in pull requests. A changed ref is a promise about the next deploy, and the pull request is where the team makes it: everybody sees what the deploy will do to production, and can still say no.

A ref says what a database *should* satisfy, and never what it satisfies now. When the pull request for the required country is merged, `production` names B, but the signature of the production database still names A. That is why `db migrate` starts from the signature and not from a ref.

`migration ref list` and `migration graph`, compared with the main branch, show a reviewer which migrations lead to the new contract. The hash alone tells them little. What will really run depends on the database, and [a dry run](previewing.md) shows it.

## With `--advance-ref production`, `migration plan` also points the ref `production` to the contract at the end of the migration

`migration plan --advance-ref production` writes a migration that starts at the contract of `production`, and points the ref to the contract at which this migration ends. So the migration and the decision to run it in production are in one pull request. The author of the required country runs it like this:

```bash
prisma migration plan --advance-ref production --name require-country --backfill User.country
```

Here, the plan starts at A and leads to the contract of the present code, B. So it begins where production should be, and not where the author's own database is. This is the ordinary way to change the ref of an environment. Without the option, `migration plan` changes none.

A team that has a ref for staging and deploys there first plans with `--advance-ref staging`, and later [promotes the contract to production](#after-migration-ref-set-production-staging-production-has-the-contract-of-staging-and-also-requires-the-data-changes-that-staging-requires).

If two branches have each planned a migration with `--advance-ref production`, the migration from the contract on the main branch to the merged one is still missing. Suppose that the colleague has also planned with `--advance-ref production`, from A to C. When the second branch is merged, Git reports a conflict in `production.json`: one side says B, the other C. Neither is right, because the merged code needs D. The colleague takes the hash of the main branch, keeps the ids of both sides, and plans again, from B to D.

`migration ref set <name> <contract>` changes a ref without planning anything. A team uses it to create a ref, to correct one, or to promote. It has no default for the contract, because writing a ref for production by accident is too dangerous.

## You add the required data changes and policies to a ref yourself

A ref can require two more things of its database: that a certain data change has run there, such as one that turns the names of countries into codes, and that it has certain policies, which say how it may be changed. To require one, edit the file of the ref, or use `migration ref invariant` and `migration ref policy`. A ref names a data change by its id, which is called a *[data invariant](../../glossary.md#invariant)*. What an environment requires is for people to decide. So no command changes these fields as a side effect of something else, except that a promotion adds data invariants.

The signature of a database lists the data invariants of the changes that have run there, and `invariants` in a ref lists those that its database must have. `policies` says [which changes the database should allow](policies.md). After some months, the ref `production` looks like this:

```json
{
  "formatVersion": 1,
  "hash": "d9f3…",
  "invariants": [
    "country-codes"
  ],
  "policies": { "change": ["migrate"] }
}
```

The id `country-codes` belongs to a migration that turns "Germany" and "DE" into the same code. This migration changes only data, so its contract is D before and after, and the hash can't show that production needs it. The policy says that only migrations may change this database.

Nothing reports a data invariant that somebody has forgotten to add to a ref. `migration plan` can't add it, because the author usually writes the id into `migration.ts` only afterwards. If the author had left `country-codes` out, `db migrate` would find D in the signature of production and have nothing to do, and the countries would stay as they are.

**In a review, look for an id that is missing, and for one that has gone.** A migration that changes only data needs its id in the ref. And an id that has gone from the ref is a decision about the data: a database that never had this data change, such as a restored copy, will from then on pass without it.

`migration ref invariant` and `migration ref policy` change only the file. `migration ref invariant add` refuses an id that no migration provides, because a deploy to a database without it would fail. `migration ref policy set` refuses an invalid value, and says for each setting whether the new value tightens or loosens the protection, or leaves it unchanged. The database itself doesn't know a new policy until [a deploy has recorded it there](policies.md). If a policy is taken out of the ref, it is no longer compared, and the database keeps it.

`migration ref set` has no options for data invariants and policies. Otherwise, an agent that uses it to recover from a refused deploy would see there how to loosen a policy.

Every command that writes a ref keeps the fields that it isn't meant to change, and sorts the ids, so that two branches that add the same ids write the same file. A ref with an unknown field is refused.

## After `migration ref set production staging`, `production` has the contract of `staging`, and also requires the data changes that `staging` requires

With `migration ref set production staging`, a team promotes a contract from staging to production: `production` gets the contract that `staging` names, and the data invariants of both refs. The command prints those that it has added.

Suppose that `staging` requires `country-codes`, and `production` requires `unknown-country`, the id of an urgent correction that never went through staging. With only the list of staging, nothing would require the urgent correction any more. With only its own, production could get the contract without the data change that staging required for it.

`production` keeps its own policies. And only a ref brings data invariants along. If the second argument is a hash or a migration, the list of `production` stays as it is.

## `db migrate` refuses if it would leave out a data change that the ref requires and the database hasn't had

`db migrate` refuses to run if the signature lacks a data invariant that the ref requires, and no path from the contract in the signature provides it. This can happen, for example, when a team requires a data change too late. Suppose that the author had forgotten `country-codes`. In the meantime, another change has led to a new contract, E, and production has been migrated to it. Now the team adds the id to `production`. The migration with this id starts at D, but the signature names E, and no path from there leads through it.

The refusal protects the data. If somebody took the id out again, the deploy would pass, and the countries would stay as they are. An agent that has been refused does what the error offers. So no error, output or skill of Prisma ORM suggests removing the data invariant, and the help of `migration ref invariant delete` says that a refused deploy is no reason to use it. [For policies, the rule is the same](policies.md).

Another migration with the same id solves this, if it starts and ends at the contract that the ref names, here E. Every path to E can end with it, so each database that lacks the data change gets it. The error message names the steps.

`db migrate` also refuses if no migration in the repository provides the missing id. The error then lists the ids that migrations do provide. If yours is misspelt, it advises replacing it, because this skips no data change. It doesn't say which id is misspelt, because an unknown one can also belong to a migration whose `migration.ts` hasn't been run yet. In that case, run this file. But if a database has run the migration already, provide the id in a new one, because running the file changes the migration's hash.

## The ref `db` records the contract of your development database

The ref `db` names the contract with which the project's development database was last signed, and `migration plan` starts there if nobody names another start. It needs such a ref because it connects to no database, and yet has to know where a change begins. [Planning a migration](planning.md) says what happens in each case.

`db init`, `db update` and `db migrate` keep `db` up to date when they take their connection from `prisma.config.ts`, which is that of the development database, and don't run in CI. So nobody has to do it by hand. If `db` were behind, the next plan would repeat a change that the development database already has, and say nothing.

If `db` already names the new contract, name another start for the plan. The author of the required country had tried it out with `db update`, so `db` named B, and from B, the migration that production needs can't be planned any more. That is why they passed `--advance-ref production`.

Git tracks `db` like every ref, so after a `git pull` it can name the contract of a colleague's database. `db update` then brings your own database and `db` to the contract of the present code.

`db` must not name the contract of another database if the project has a development database. Otherwise a plan for which nobody names a start begins in the wrong place. No command prevents this, and `db` isn't a reserved name: users may set, change and delete it like any other ref.

If you have changed the development database with `--db`, the ref `db` is behind. Run the same `db init`, `db update` or `db migrate` again with `--advance-ref db`, and without the statements of the first run, such as `--rename`. As long as the contract is the same, this only sets the ref.

## Without a flag, `db migrate` and `db update` change no ref other than `db`

Without a flag, `db migrate`, `db update` and `db init` change the ref `db` only with the connection from `prisma.config.ts`, and in CI not even then, because a deploy must not rewrite a file that Git tracks. The next `git pull` could refuse, and a job that commits its results would even commit a `db` that names the wrong database's contract. The table has all cases:

| Run | Ref that is changed |
| --- | --- |
| With the connection from `prisma.config.ts` | `db` |
| The same, in CI | None, and it says so |
| With `--db <url>`, even if this is the URL from the config | None |
| With `--advance-ref <name>`, whatever the connection, also in CI | This one and no other |
| With `--no-advance-ref` | None |

`--advance-ref` and `--no-advance-ref` together are refused. A dry run changes no ref, and names the one that the run would change.

CI is recognized by the variable `CI`, or by one that CI services set, unless `CI` is `false`. **A script on a server, or the start of a container, isn't recognized.** If it takes its connection from the config, it has to pass `--no-advance-ref`, or name its database with `--db`.

With `db migrate`, `db update` and `db init`, `--advance-ref` records which contract a database now has, while with `migration plan`, it says where the next deploy should lead. So the data invariants and policies in the ref stay as they are. But with `--advance-ref production`, the recorded contract is from then on also the target of the next deploy.

**A pipeline that will rename something with `db update` passes `--advance-ref <name>` on the run before.** `db update` recognizes a rename only if the repository has a copy of the contract that the database had before. It has one if a migration ends there, or if an earlier run changed a ref to this contract. Without the copy, `--rename` fails. On PostgreSQL and SQLite, a table or column with a changed `@@map` or `@map` is even planned as a drop and a create, and `db update` asks whether the data may be lost, unless the [policies](policies.md) of the database settle this. In a pipeline, where nobody can answer, it stops.

The [control client](../command-line/what-a-script-can-rely-on.md), with which a TypeScript program does the work of these commands, changes no ref. Nor does it have functions to change what a ref requires, because a program that only deploys has no reason to do that.

## Without a flag, `db sign` sets the ref `db`, even for a production database

`db sign` sets the ref `db` also with `--db` and in CI, unless a flag says otherwise, because you also [sign an existing database](verifying.md#if-a-database-has-its-tables-already-you-sign-it-with-db-sign) with this command. The first plan has to start at the contract of that database, even if it is production. If the project has extensions with [contracts of their own](contract-spaces.md), `db sign` sets a ref `db` for each that it has signed.

If the project has a development database and you sign another one, such as staging, pass `--no-advance-ref`, or `--advance-ref staging`. Otherwise `db` will name the contract of staging.

## A ref always names a contract that the repository has

The copy of the contract that a ref names is in the [snapshot store](migration-files.md), and the ref itself contains only the hash. So a command stores the copy first and writes the ref afterwards, and `migration ref delete` leaves the copy, because other refs and migrations may need it. If a copy is missing nevertheless, `migration plan` fails, and takes no other contract in its place.

No ref can name the empty contract, because there is no copy of it. With `--advance-ref <name>`, a `db migrate` that would end there is refused before it runs anything. If a run without the option takes the development database back to it, the command leaves `db` as it was and advises deleting it.

A ref can name a contract to which no migration leads, and `migration check` reports this. `migration ref set` refuses such a contract, because no deploy could find a path. But a run records whatever contract the database has, so it can happen after `db update`. For `production`, a migration that leads to the contract puts it right. For `db`, the remedy is another one if the project has migrations already, because a contract that was only tried out shouldn't become part of their history ([Changing a database](changing-a-database.md)).

`db init`, `db update` and `db migrate` only warn if they have changed the database and then can't write the ref. They name a command that writes it later, and exit with `0`. The schema has changed, and an error would tell a pipeline to repeat the change or to roll it back. Neither would be right. `db sign` does fail, because it has changed no schema, and running it again writes the ref. Before they change a database, all these commands check the name of the ref, and that they can produce the copy.

No command that changes a database learns from a ref where this database is. `db migrate` reads the signature, and `db update` the schema itself. A ref says what a database should have, or what it had. Only the database can say what it has now.

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 218: A migration starts only at a contract in the migration graph](../../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)

<!-- recall:end -->
