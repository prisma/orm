---
type: Subject Page
title: "Refs"
description: "What a ref is: a file that names the contract, the data invariants and the policies that an environment should have, or as `db`, the contract with which the development database was last signed. Also how a command names a contract, which commands move a ref, and who edits what it declares. For example: without `--advance-ref`, `db migrate` moves the `db` ref only if its connection comes from the config and not in CI. What the policies mean belongs to \"Changing a database\", and where a migration may start to ADR 218."
x-presents: [POS-90780, POS-50413, POS-74593]
---

# Refs

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Migrations](../migrations.md). <!-- recall -->

A *ref* is a named, persisted, file-backed pointer to a contract. It stands in the repository, beside the migrations, is versioned and reviewed like them, and can be used wherever a command takes a contract.[^POS-24128]

[^POS-24128]: **POS-24128.** Every argument that takes a contract must accept the same forms: a full hash, at least six characters from the beginning of a hash, the name of a ref, and a migration directory by name or path, with `^` after it for the contract at its start. *Applies to:* Every command. A directory without `^` means the contract at the end of its migration. `@contract`, `@db` and `@empty` are accepted only by some arguments.

**Refs are defined by CD behavior, not Git habit.** The load-bearing semantics of a ref is **"the contract CD will `db migrate --to` in this environment."** Everything else (naming, on-disk form, PR conventions) derives from that primitive.

- **Refs are environment-named** (`production`, `staging`, ...).[^POS-93170] A ref is a *promise* the repo makes about the next CD run. The PR is the moment that promise is staked.

  CD is continuous delivery, which deploys to the environment. Such a ref says what the database of this environment *should* have: the contract, and also the data invariants and the policies.[^POS-24573]
- **The `db` ref differs in meaning, not mechanics.** It has two roles: it is the default origin of `migration plan`, and it is the checkpoint of the contract the project's dev database was last brought to.[^POS-13214] A default name, not a magic one.

  `migration new` starts there, too. `--from` names another start for both, and `--advance-ref` one for `migration plan`. They work offline, so this file is all that they know about the database.

[^POS-93170]: **POS-93170.** A ref should be named after the environment whose database a deploy migrates to its contract. *Applies to:* Every ref that users create. No command enforces it. The names `db`, for the development database, and `head`, which the tools keep, are exceptions.
[^POS-24573]: **POS-24573.** A ref for an environment must say what its database should have: the contract, the data invariants and the policies. *Applies to:* Every ref of the application except `db`. `db init`, `db update`, `db migrate` and `db sign`, for example with `--advance-ref production`, write the contract with which they signed the database into the `hash` of a ref, and leave its invariants and policies, which go on saying what the database should have. *Why:* [Migrations](../migrations.md#migration-plan-compares-two-contracts-and-writes-the-migration)
[^POS-13214]: **POS-13214.** The `db` ref records the contract with which the development database was last signed, and `migration plan` and `migration new` must start from it unless `--from` names another start, or `migration plan` gets one from `--advance-ref`. *Applies to:* Every project that has a `db` ref. On an empty migration graph, `migration new` refuses to start there.

Each contract space has its refs. Users name only those of the application.[^POS-79266] The tools write those of extensions, among them `head`.

[^POS-79266]: **POS-79266.** Planning a migration and every argument that names a contract or a ref concern only the contract space of the application. *Applies to:* `migration plan`, `migration new`, `migration ref`, `--from`, `--to` and `--advance-ref`. `db sign` is the exception: it moves the ref in each contract space that it signs. *Why:* [Migrations](../migrations.md#an-extension-of-prisma-orm-can-bring-its-own-contract-and-migrations), [Contract spaces](contract-spaces.md#an-extension-is-changed-only-by-its-own-migrations)

```json
// migrations/app/refs/production.json
{
  "formatVersion": 1,
  "hash": "4b1c…e09a",
  "invariants": ["backfill-user-phone"],
  "policies": { "change": ["migrate"] }
}
```

## What a ref says

| Field | Meaning |
| --- | --- |
| `formatVersion` | The version of this format, `1` |
| `hash` | The contract, by its storage hash. The contract itself stands in the snapshot store, `migrations/snapshots/` ([ADR 240](../../../architecture%20docs/adrs/ADR%20240%20-%20Contract%20snapshots%20live%20in%20a%20content-addressed%20store.md))[^POS-61292] |
| `invariants` | The ids of the *[data invariants](../../glossary.md#invariant)* that the database must have. Each names a data change that a migration makes. A deploy to the ref takes a path whose migrations provide those that the signature doesn't record yet |
| `policies` | Optional. The [change policy and the data protection policy](changing-a-database.md#which-changes-a-database-allows) that the database should have. A setting that is left out isn't declared[^POS-60968] |

[^POS-61292]: **POS-61292.** A ref must name its contract by the storage hash only, and contain no copy of the contract, which stands in the snapshot store. *Applies to:* Every ref file, in every contract space.
[^POS-60968]: **POS-60968.** Every setting in the `policies` of a ref is optional, and a ref declares nothing about a setting that it leaves out. *Applies to:* Every ref of the application. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)


A file with any other field is refused.[^POS-64511]

[^POS-64511]: **POS-64511.** A command that writes a ref must keep the fields `hash`, `invariants` and `policies` that it doesn't mean to change. *Applies to:* Every command that writes a ref. A file with a field that the format doesn't define is refused. *Why:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

A command that points a ref to a contract stores the contract's snapshot first, and the ref afterwards.[^POS-17206] If it is interrupted in between, there is at worst a snapshot that nothing uses, and never a ref without its contract. `migration ref delete` removes only the ref,[^POS-97116] because other refs and migrations can use the same snapshot. If the snapshot of a ref is missing nevertheless, `migration plan` fails, and doesn't take another contract in its place.[^POS-23629]

[^POS-17206]: **POS-17206.** A command that points a ref to a contract must store the snapshot of the contract first, and the ref afterwards. *Applies to:* Every command that writes a ref, in every contract space.
[^POS-97116]: **POS-97116.** `migration ref delete` must remove only the ref, and never the snapshot of its contract. *Applies to:* Every ref, because other refs and migrations can use the same snapshot.
[^POS-23629]: **POS-23629.** If the snapshot of a ref is missing, `migration plan` must fail, and never take another contract in its place. *Applies to:* Every ref from which a plan starts or to which it leads.


**A ref can't say what a database has now,** because the database may have changed since the file was written. Only the database can: its [signature](../../glossary.md#contract-signature) names the contract and the data invariants, and its [database config](../../glossary.md#database-config) the policies.

**With `--advance-ref production`, a command writes the contract with which it has just signed a database into this ref.** Its `hash` then records what this database got, and the next deploy to the ref goes to the same contract. The ref's invariants and policies stay, and go on declaring what the database should have.[^POS-24573]

**The commands use two names by themselves.** The others are the names of environments, which each team chooses.

- **`db`** isn't protected: users may set, change or delete it like any other ref.[^POS-78151] Without a `db` ref, `migration plan` and `migration new` refuse and ask for `--from`, unless the project has no migrations yet, or `migration plan` gets a start from `--advance-ref`.[^POS-28752] If there is a `db` ref but no migration yet, as after `db update` in a new project, `migration plan` first writes a migration that leads to the ref's contract, and `migration new` refuses ([ADR 218](../../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)).
- **`head`** belongs to the tools, which keep it at the newest contract of a contract space. The application's newest contract is the emitted `contract.json`, so it needs no `head`. The commands that edit the invariants or policies of a ref refuse `head`.[^POS-20814]

[^POS-78151]: **POS-78151.** The name `db` must not be reserved or protected: users may set, change and delete this ref like any other. *Applies to:* Every `migration ref` command, and every command with `--advance-ref`.
[^POS-28752]: **POS-28752.** Without a `db` ref and without `--from`, `migration plan` and `migration new` must refuse and ask for a start if the project has migrations. *Applies to:* The application's contract space. With `--advance-ref`, `migration plan` has a start. If the project has no migrations either, they start at the empty contract.
[^POS-20814]: **POS-20814.** The `head` ref is kept by the tools at the newest contract of a contract space, and commands must refuse to edit its invariants and policies. *Applies to:* `migration ref invariant` and `migration ref policy`.


## How a command names a contract

What names a contract on the command line is a *[contract reference](../../glossary.md#contract-reference)*. **Every argument that takes one accepts the same forms:** a full hash, the beginning of a hash with at least six characters, the name of a ref, or a migration's directory, as a name or a path. A directory stands for the contract at which its migration ends, and `<directory>^` for the one at which it starts.[^POS-24128] `^` works only after a migration, because several migrations can end at the same contract. Git's other forms, such as `HEAD` and `~2`, don't exist.[^POS-82256]

[^POS-82256]: **POS-82256.** A contract reference has none of Git's forms `HEAD`, `~N` and `@{N}`, and `^` is allowed only after a migration, not after a ref or the hash of a contract. *Applies to:* Every argument that takes a contract.


**If an input fits more than one contract, the command refuses it and names the candidates.**[^POS-23371] Users choose the names of their migration directories, so one can look like the beginning of a hash.

[^POS-23371]: **POS-23371.** A command must refuse an input that fits more than one contract or migration, and name the candidates. *Applies to:* Every argument that takes a contract or a migration.


There are three *reserved references*. `@contract` stands for the emitted contract, `@empty` for the empty contract, and `@db` for the one that the database's signature names, or the empty contract if there is no signature.[^POS-48709] Only some arguments take them:

[^POS-48709]: **POS-48709.** In a contract reference, `@contract` means the emitted contract, `@db` the contract that the database's signature names, and `@empty` the empty contract. *Applies to:* Every argument that accepts them. If the database has no signature, `@db` means the empty contract.


- `--to` of `db migrate`, its dry run and `migration status` takes all three.[^POS-18456]
- `--from` of `migration plan` and `migration new` takes `@empty`.[^POS-57948]
- `migration plan --to`, `db update --to`, `db sign` and `migration ref set` take none of them.[^POS-47831]

[^POS-18456]: **POS-18456.** `db migrate --to`, `db migrate --dry-run --to` and `migration status --to` accept `@contract`, `@db` and `@empty`. *Applies to:* Every target.
[^POS-57948]: **POS-57948.** `migration plan --from` and `migration new --from` accept `@empty`, and must refuse `@contract` and `@db`. *Applies to:* Every target.
[^POS-47831]: **POS-47831.** `migration plan --to`, `db update --to`, `db sign` and `migration ref set` must refuse `@contract`, `@db` and `@empty`. *Applies to:* Every target. Without an argument, `db sign` and `db update` use the emitted contract.


The argument decides whether an input names a contract or a migration. For example:

```bash
prisma db migrate --to production                      # a ref: its contract
prisma db migrate --to 1f3b7c4a                        # the beginning of a contract's hash
prisma db migrate --to 20260117T1042_add_users_table   # a migration: the contract at its end
prisma db update --to 20260117T1042_add_users_table^   # the contract at its start
prisma migration show 20260117T1042_add_users_table    # the migration itself
prisma migration show 1f3b7c4a                         # the beginning of a migration's hash
```

A *[migration reference](../../glossary.md#migration-reference)*, as in `migration show`, names a migration and not a contract: by its directory, as a name or a path, or by its migration hash or at least the first six characters of it.[^POS-76672] Here, too, a command refuses an input that fits more than one.[^POS-23371]

[^POS-76672]: **POS-76672.** An argument that takes a migration accepts its directory by name or path, its migration hash, or at least six characters from the beginning of this hash, and not the hash of a contract. *Applies to:* Every command, such as `migration show` and `migration check`.


Help and documentation write `<contract>` for an argument that takes a contract and `<migration>` for one that takes a migration, and use no common word for both.[^POS-21422]

[^POS-21422]: **POS-21422.** Help and documentation must write `<contract>` for an argument that takes a contract and `<migration>` for one that takes a migration, and no common word for both. *Applies to:* Every command that takes a contract or a migration.


## Which commands move a ref

To *move* a ref is to write another contract into its `hash`.

### `db init`, `db update` and `db migrate`

A developer plans a migration, runs it, and plans the next one, which should contain only the new change. So `db migrate` moves `db` to the contract with which it has signed the database, and the next plan starts there. **These three commands move a ref by one rule:**

| Situation | Ref that moves |
| --- | --- |
| The connection comes from `prisma.config.ts`, and no CI is detected | `db`[^POS-90780] |
| The connection comes from `prisma.config.ts`, in CI | None, and the run says so in one line[^POS-50413] |
| `--db <url>` | None[^POS-74593] |
| `--advance-ref <name>` | `<name>`, also in CI and with `--db`[^POS-51277] |
| `--advance-ref` and `--no-advance-ref` together | The command is refused before anything runs[^POS-39445] |
| `--no-advance-ref` | None, and nothing is said[^POS-93687] |

[^POS-90780]: **POS-90780.** `db init`, `db update` and `db migrate` must move the application's `db` ref to the contract with which they have signed the database if the connection comes from `prisma.config.ts`. *Applies to:* Runs outside CI, without `--db`, `--advance-ref` and `--no-advance-ref`: those that succeed, and a `db migrate` that fails after it has signed the database with another contract, if the signature can still be read. A run that ends at the empty contract leaves `db` as it is, and if the ref can't be written, the run only warns (POS-34483).
[^POS-50413]: **POS-50413.** `db init`, `db update` and `db migrate` must not move a ref in CI, and must say so. *Applies to:* Runs whose connection comes from `prisma.config.ts`, without `--advance-ref` and `--no-advance-ref`, also a dry run of `db init` or `db update`. If `db migrate` ends at the empty contract, the warning about this takes the place of the notice about CI, and without a `db` ref nothing is said.
[^POS-74593]: **POS-74593.** `db init`, `db update` and `db migrate` must not move a ref if the database is named with `--db`, even if the URL is the one from the config. *Applies to:* Runs without `--advance-ref`. `db sign` moves its ref also with `--db`.
[^POS-51277]: **POS-51277.** With `--advance-ref <name>`, `db init`, `db update`, `db migrate` and `db sign` must move the ref of this name and no other, also in CI and with `--db`. *Applies to:* Every target. `db sign` moves it in each contract space that it signed, and the others only in that of the application. `db migrate` refuses it if the run would end at the empty contract.
[^POS-39445]: **POS-39445.** `--advance-ref` together with `--no-advance-ref` must be refused before anything runs. *Applies to:* `db init`, `db update`, `db migrate` and `db sign`.
[^POS-93687]: **POS-93687.** With `--no-advance-ref`, `db init`, `db update`, `db migrate` and `db sign` must write no ref, and no notice that none was moved. *Applies to:* Every target.


**A deploy that takes its connection from `prisma.config.ts` and isn't recognized as CI does write `db.json`,** for example at the start of a container. It has to pass `--no-advance-ref`, or name its database with `--db`.

**A `db migrate` that fails moves `db`, too, if it has signed the database with another contract.**[^POS-90780] On MySQL, MariaDB and MongoDB, a run signs the database after each migration, so if the second one fails, the database is at the contract of the first. If `db` stayed at the contract from before the run, the next `migration plan` would repeat the first migration, and its plan couldn't be applied. So the command reads the signature once more after the failure, and moves `db` to the contract that it names, under the same conditions as after a successful run. If the signature can't be read, for example because the connection is lost, or if the process is killed, `db` stays. It also stays if the run has `--advance-ref <name>`, whose ref moves only after success, because it says to which contract a deploy should bring the database. On PostgreSQL and SQLite, a run is one transaction, so a run that fails leaves the signature and `db` as they were.

In the control API, by which programs such as Prisma Composer, our deployment tool, do the same, `dbInit`, `dbUpdate` and `migrate` write no ref.[^POS-42459]

[^POS-42459]: **POS-42459.** The methods `dbInit`, `dbUpdate` and `migrate` of the control API must not write a ref. *Applies to:* Every program that uses the control API, such as a Composer deploy.


**Why the connection decides.** The connection in `prisma.config.ts` is what the project calls its development database, and `db` records the contract of this one. To reconcile another database, or to run in a pipeline, is not a checkpoint of the project's development. An earlier design didn't move `db` after `db migrate`, because this command is also used for deploys. So the ref stayed behind, and the next `migration plan` repeated a change that was there already, without any warning.

**A pipeline must not rewrite a tracked file.** So in CI, these three commands move no ref, unless `--advance-ref` tells them to.[^POS-50413] If they did, the next `git pull` in a checkout that stays would fail, and a job that commits its results would commit a `db` ref for a database that isn't the development database.

**CI is detected as the command line does everywhere:** if `CI` or a variable that CI services set, such as `GITHUB_ACTIONS` or `BUILD_NUMBER`, isn't empty, unless `CI` is `false`.[^POS-51767] A shell, a `.env` file or a coding agent can set `CI` by accident, and then `db` stays where it was. The notice says only that CI was detected and how to silence it, because every pipeline prints it on every run.[^POS-83455] See the [error reference](../../../reference/error-reference.md#migrationref_not_advanced_in_ci).

[^POS-51767]: **POS-51767.** The command line detects CI if `CI` or a variable that CI services set isn't empty, unless `CI` is `false`. *Applies to:* Every command that behaves differently in CI, such as for refs, prompts and telemetry.
[^POS-83455]: **POS-83455.** The notice that no ref was moved because of CI must be one line, without an explanation or next actions. *Applies to:* `db init` and `db update`, also in a dry run, and `db migrate`.


**Without a ref, there is no snapshot.** `db init` and `db update` store the contract that they applied only together with a ref that they move. If none moves, and no snapshot of this contract is there already, a later `db update --rename` against the same database fails, and a changed `@@map` is planned as a drop and a create instead of a rename, about which `db update` by default asks. Whoever needs the snapshot passes `--advance-ref <name>` on the earlier run.

#### If the ref can't be written

**A ref that can't be written after the database has changed is a warning, and the command exits 0.**[^POS-34483] An error would tell a pipeline to retry or to roll back, and neither fits a schema that has changed: a repeated `db update --delete`, for example, fails, because the question that the flag answers no longer arises. The warning `MIGRATION.REF_NOT_WRITTEN` names a command that writes the ref later.[^POS-80913] If the run itself failed, its error and its exit code stay as they are, and the warning is added.

[^POS-34483]: **POS-34483.** If `db init`, `db update` or `db migrate` can't write the ref after the database has changed, this must be a warning, and the command exits 0. *Applies to:* Every target. A `db migrate` that failed keeps its own error and exit code, and the warning is added. `db sign` fails instead.
[^POS-80913]: **POS-80913.** The warning that a ref couldn't be written must name a command that writes it later. *Applies to:* `db init`, `db update` and `db migrate`.


**What can be checked is checked before the user's schema changes:** the ref's name, and whether `contract.d.ts` can be generated for the snapshot, if the snapshot store doesn't have it yet.[^POS-76766]

[^POS-76766]: **POS-76766.** A command that moves a ref must check the name of the ref, and that `contract.d.ts` can be generated for its snapshot, before it changes the user's schema. *Applies to:* `db init`, `db update`, `db migrate` and `db sign`. No check is necessary if the snapshot store has the contract already. The Prisma contract space may have been brought up to date before. That a ref or snapshot can't be written is found only afterwards.


#### The empty contract

**No command writes a ref at the empty contract.**[^POS-50036] With `--advance-ref <name>`, a `db migrate` that would end there is refused before it runs anything. Without the flag, it runs, and `db` keeps a contract that the signature no longer names. So the run warns, and names `migration ref delete db`, unless there is no `db` ref, or `--db` or `--no-advance-ref` is given. It doesn't delete the file itself, because nobody asked for this change to the repository. In CI, the warning takes the place of the notice about CI.

[^POS-50036]: **POS-50036.** No command may write a ref that points to the empty contract, or delete a ref because a run ended there. *Applies to:* `migration ref set` and `db migrate --advance-ref <name>` refuse it. Without this flag, `db migrate` leaves `db` as it is. It warns if a `db` ref exists, the connection comes from `prisma.config.ts` and `--no-advance-ref` isn't given.


#### A dry run

A dry run reports the ref that the run would move, by the same rule, and moves none.[^POS-90687] The dry run of `db migrate` doesn't print the notice about CI.

[^POS-90687]: **POS-90687.** A dry run must report the ref that the run would move, by the same rule as the run, and write no ref. *Applies to:* `db init`, `db update` and `db migrate`.


### `db sign`

**`db sign` moves `db`, or the ref after `--advance-ref`, also with `--db` and in CI,** and only `--no-advance-ref` prevents it. It does so for each contract space that it signed, those of extensions included.[^POS-58525] What is right depends on the case:

[^POS-58525]: **POS-58525.** `db sign` must move the `db` ref of each contract space that it signed, also if the database is named with `--db`, and also in CI. *Applies to:* The application's contract space and those of extensions. Runs without `--advance-ref`, which names another ref, and without `--no-advance-ref`.


- **A project takes over an existing database,** and has neither migrations nor a `db` ref yet. Its first `db sign` should move `db`, also if this database is production, because the first `migration plan` has to start at its contract. Otherwise, the plan would create every table again. This is why `db sign` moves `db` also with `--db`, by which such a database is usually named.
- **A project signs another database beside its development database,** such as production. Then `db` must stay at the contract of the development database,[^POS-94614] or the next plan would start at the wrong one. So here the user has to pass `--no-advance-ref`, or `--advance-ref` with the name of another ref. The same holds in a pipeline.

[^POS-94614]: **POS-94614.** Signing a database beside the development database must not move the `db` ref to its contract. *Applies to:* What documents, skills and advice tell users to do: such a database, for example production, is signed with `--no-advance-ref`, or with `--advance-ref` and the name of another ref. No command enforces it, because `db sign` moves `db` also with `--db`. The exception is a project that takes over an existing database and has neither migrations nor a `db` ref yet: its first `db sign` moves `db`, also if this database is production, so that the first `migration plan` starts at its contract.


**If `db sign` can't write one of these refs, it fails.**[^POS-50903] It can be repeated: the same command finds the signatures and writes only the refs.

[^POS-50903]: **POS-50903.** `db sign` must fail if it can't write a ref, although the database is signed. *Applies to:* Every target, and the ref of every contract space that it signed.


### Several developers

Git tracks `db.json`, so after a `git pull` it can name the contract of a colleague's database. `migration plan` never connects, so it can't notice that. If this contract isn't in the migration graph, it refuses, and prints the commands that lead back: a plan from an end of the graph, and `db update` for the development database and its ref ([ADR 218](../../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)). If it is, the plan starts there, and the command warns with `MIGRATION.PLAN_ORIGIN_FORKS` if a migration already leads on from this contract. Another contract to start at is given with `--from`.

### `migration plan --advance-ref <ref>`

**With `--advance-ref <ref>`, `migration plan` starts at the contract of this ref, and points the ref to the contract at which the new migration ends.**[^POS-51225] `migration plan --advance-ref production`, for example, plans what leads from the contract that `production` names to the emitted one, wherever the development database is. Producing the migration package and writing the ref pointer are one act, committed in one PR. So this is the normal way to move such a ref, and `migration ref set` is rarely used by hand. Without the flag, `migration plan` moves no ref.

[^POS-51225]: **POS-51225.** With `--advance-ref <ref>`, `migration plan` must start at the contract of the ref, write the migration, and point the ref to the contract at which it ends, as one act. *Applies to:* The refs of environments. Without the flag, `migration plan` moves no ref. *Why:* [Migrations](../migrations.md#migration-plan-compares-two-contracts-and-writes-the-migration)

### `migration ref set`

**`migration ref set <ref> <contract>` points a ref to a contract in the migration graph.**[^POS-96249] The user always has to name the contract,[^POS-52602] because a default could change `production` by mistake. The command is called `set` and not `move`, because a ref is a stored value that somebody writes, and nothing that moves through the migration graph. That is what a database does, with `migrate`. (For what *moving* a ref means on these pages, see [above](#which-commands-move-a-ref).)

[^POS-96249]: **POS-96249.** `migration ref set` must refuse a contract that is not in the migration graph. *Applies to:* Every ref of the application. *Why:* [ADR 218](../../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)
[^POS-52602]: **POS-52602.** `migration ref set` must not have a default for the contract. *Applies to:* Every ref.


**A promotion keeps both refs' invariants.**[^POS-73218] It is a promotion if `<contract>` is another ref. Suppose that `production` requires the data invariant of a hotfix that never went through `staging`. `migration ref set production staging` keeps it, adds those that `staging` requires, and names what it added. A copy of `staging`'s list would silently drop the hotfix, and `production`'s own list alone would let a deploy skip a data invariant that `staging` required. The ref keeps its own policies.[^POS-64511] If `<contract>` is a hash or a migration, the invariants stay as they are.

[^POS-73218]: **POS-73218.** `migration ref set <ref> <other ref>` must give the ref the contract of the other one and the invariants of both, and name those that it added. *Applies to:* Only if the second argument is a ref. For a hash or a migration, the invariants stay as they are.


### Designs that were turned down

- **Move `db` only on request, and warn when it is behind.** The warning would come with the next `migration plan`, when the developer has moved on, and they would still need the flag.
- **Store the snapshot in CI without a ref.** Every pipeline would then write into the repository.

## Who changes what a ref declares

**A person changes a ref's policies, by hand or with the `migration ref policy` commands, and no command changes a ref's policies as a side effect of doing something else.**[^POS-63256] The same holds for its invariants, with `migration ref invariant`, except that a promotion adds some.

[^POS-63256]: **POS-63256.** No command may change the policies or invariants of a ref as a side effect of something else. *Applies to:* Every command that writes a ref, such as `db migrate`, `db update` and `db sign`. A promotion with `migration ref set <ref> <other ref>` adds the other ref's invariants.


```text
$ prisma migration ref policy set staging --change migrate --data-loss forbidden
✔ Updated the policies ref staging declares (migrations/app/refs/staging.json)

change:                   migrate, reconcile (default)  →  migrate  tightens
dataProtection.dataLoss:  data-loss-with-consent (default)  →  data-loss-forbidden  tightens
```

- **These commands change only the file, and never connect to a database.**[^POS-68309] The database takes on the policies [in a run with `--permit-policy-change`](changing-a-database.md#how-the-policies-change).
- **They aren't part of the control API,** because a pipeline only deploys.[^POS-24100]
- **`migration ref policy set` labels each setting that it writes as `tightens`, `loosens` or `unchanged`,** and refuses an invalid value before it touches the file.[^POS-19487]
- **Every ref writer keeps the `hash`, `invariants` and `policies` it does not change,**[^POS-64511] and sorts the invariants, one on each line.[^POS-79730] So two branches that add the same ids write the same file.

[^POS-68309]: **POS-68309.** `migration ref policy` and `migration ref invariant` must change only the file of the ref, and never connect to a database. *Applies to:* All of their subcommands.
[^POS-24100]: **POS-24100.** What `migration ref policy` and `migration ref invariant` do must not be part of the control API. *Applies to:* All of their subcommands.
[^POS-19487]: **POS-19487.** `migration ref policy set` must refuse an invalid value before it changes the file, and label each setting that it writes as `tightens`, `loosens` or `unchanged`. *Applies to:* Every setting. If the ref declared nothing, the new value is compared with the default.
[^POS-79730]: **POS-79730.** Every command that writes a ref must sort its invariants. *Applies to:* Every ref, also one that somebody edited by hand.


### Invariants

**`migration ref invariant add` refuses an id no migration on disk provides.**[^POS-94753] Each deploy to a ref that requires such an id would fail. So a typing error shows where it is made, and an agent that wrote a data transform but hasn't run its `migration.ts` learns what is missing.

[^POS-94753]: **POS-94753.** `migration ref invariant add` must refuse an id that no migration on disk provides, and leave the file as it is. *Applies to:* Every ref of the application. A migration provides an id once its `migration.ts` has been run.


**Advancing a ref adds no invariants.**[^POS-84377] A ref's invariants say what the team requires of an environment. The data changes a database has had are recorded in the database itself, in its contract signature.

[^POS-84377]: **POS-84377.** A command that writes into a ref the contract with which it signed a database must not add invariants to the ref. *Applies to:* `db init`, `db update`, `db migrate` and `db sign`, also with `--advance-ref`.


**No advice suggests deleting an invariant a migration provides,** in an error, an output or the skill.[^POS-39032] A deploy that refuses because no path provides a data invariant protects the data, and an agent that was just refused does whatever the error offers. The exception is a misspelt id, which no migration provides: `MIGRATION.UNKNOWN_INVARIANT` advises to replace it. The skill and the documents may describe `migration ref invariant delete` as reference.[^POS-39032] Its help says that a refused deploy is no reason to delete an id.[^POS-38361]

[^POS-39032]: **POS-39032.** No error, next action, command output or skill may advise to delete an invariant that a migration provides from a ref. *Applies to:* Everything that Prisma 8 tells a user or agent. The skill and documents may describe `migration ref invariant delete` as reference. For a misspelt id, which no migration provides, `MIGRATION.UNKNOWN_INVARIANT` advises to replace it.
[^POS-38361]: **POS-38361.** The help of `migration ref invariant delete` must say that a refused deploy is no reason to delete an id. *Applies to:* This command.


### Designs that were turned down

- **Flags on `migration ref set` for policies or invariants.** An agent that is sent to this command to recover from a refusal would see how to loosen a policy.
- **Add the invariants when a migration is planned.** The id is usually written into `migration.ts` only after `migration plan` has created it.
- **`db migrate --to <ref> --advance-ref <name>` copies the invariants of the ref.** `--advance-ref` records with which contract a database was signed, and says nothing about what the database should have.

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 218: A migration starts only at a contract in the migration graph](../../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)

<!-- recall:end -->
