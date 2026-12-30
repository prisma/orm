---
type: Subject Page
title: "Migrations"
description: "How a change of the contract reaches a database, and why it is designed this way: the principles, the model (contracts, migrations as edges between them, their graph, the signature in the database, contract spaces), how a migration is planned and run, and the rules for its commands. For example: no recovery resets a database. When to use `db update` instead belongs to \"Changing a database\", and what a contract can say to \"Data contract\"."
x-presents: [POS-37063]
x-belongs-to: /design/overview.md
---

# Migrations

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

The migration subsystem turns data contract changes into deterministic, verifiable state transitions in a database. Each migration is an edge from one contract state to another. Safety comes from explicit preconditions and postconditions, idempotent operations, and a verifiable contract signature in the database.[^POS-48552]

[^POS-48552]: **POS-48552.** The safety of a migration must come from the checks before and after its operations, from operations that can be run again, and from the contract signature in the database. *Applies to:* Every target. It does not rest on a history of what was once run, or on trying the migration in another database first.

The *[contract](../glossary.md#contract)* is the application's declaration of what the database must contain, support, and enforce. The *[contract signature](../glossary.md#contract-signature)* is the database's self-record of which contract it currently claims to satisfy.

Prisma 8 has two ways to move a database to a new contract, its *strategies*.[^POS-19603] `migrate` walks the migration graph: it runs, in order, the reviewed migrations committed in `migrations/` that lead from the database's current contract to the target. `db migrate` does this. `reconcile` plans the operations that make the live database satisfy a contract, runs them, and then signs the database. `db update` does this ([Changing a database](migrations/changing-a-database.md)). This page is mostly about the first.

[^POS-19603]: **POS-19603.** Prisma 8 must change a database's schema by one of two strategies only: `migrate` runs the migrations on a path through the migration graph, and `reconcile` plans the operations that make the live schema satisfy a contract, and runs them. *Applies to:* The application's contract space, for every command, control API and deploy, on every target. The contract space of an extension is always changed by the extension's migrations. For the change policy, `db sign` counts as `reconcile`, although it changes no schema. *Why:* [ADR 307](../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md), [ADR 320](../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

A case that no rule mentions is decided from the principles and the model.

## The principles

Each principle stands here in the words in which it was first written down, with only names corrected that have changed since. The paragraph that begins with *Explanation* is not part of it.

**Contract-first.** The contract is the center of gravity. A single canonical `contract.json` defines what exists, what's allowed, and what's expected. The control plane verifies `storageHash` and `profileHash` against the database's contract signature before acting. Contracts carry no executable logic; they are data that gates execution.[^POS-84006]

[^POS-84006]: **POS-84006.** A contract must contain only data and no executable logic. *Applies to:* Every contract.

*Explanation:* The control plane is everything that plans, verifies and applies changes of the contract. The storage hash identifies a contract, and the profile hash covers the capabilities that it requires. The contract is not a schema; when applied, the contract is what *produces* the schema in the live database. The contract *declares* what the schema must look like; the schema *is* what the database actually has.

**Plans are the product.** We don't execute intent directly; we compile it into immutable Plans. Every query plan lowers to one statement for predictability, and every migration is a contract→contract edge with verifiable pre and post conditions.[^POS-58173] Plans are hashable, auditable, and portable across environments.

[^POS-58173]: **POS-58173.** A migration must be a transition from one contract to another, and the nodes of the migration graph are contracts, never states of a database. *Applies to:* Every migration on every target. A migration that only changes data may lead from a contract to the same one. A database has a state, and its signature records which contract this state claims to satisfy.

*Explanation:* For a change of the database with `migrate`, the plan is the migration.

**Constitutional principle:** `ops.json` is the migration contract — the authoritative artifact that gets attested, hash-verified, and replayed by the runner. `migration.ts` is authoring sugar — a TypeScript file that the developer edits and that *emits* `ops.json` when evaluated. No TypeScript runs at apply time.[^POS-52617]

[^POS-52617]: **POS-52617.** What `db migrate` runs against the database must come from `ops.json` alone. *Applies to:* Every migration on every target. `migration.ts` is evaluated only before the run, for the comparison in POS-99938.

*Explanation:* The migration contract is the agreement on what runs, and not to be confused with the contract of the database. A deploy needs no more than the JSON files. If `migration.ts` is there, `db migrate` evaluates it before it applies anything, only to compare what it emits with `ops.json`, and refuses if they differ ([ADR 192](../../architecture%20docs/adrs/ADR%20192%20-%20ops.json%20is%20the%20migration%20contract.md)).[^POS-99938] So what was reviewed is exactly what runs.

[^POS-99938]: **POS-99938.** If `migration.ts` is there, `db migrate` must evaluate it before the run, and refuse if what it emits differs from `ops.json`. *Applies to:* Every migration with this file. A deploy can leave it out, and nothing of it is ever run against the database (POS-52617).

**Self-Verifying Change.** Pre- and post-operation checks make migrations self-verifying.[^POS-49675] Drift is detected before apply, safety is enforced during apply, and audit is written after apply.[^POS-72669]

[^POS-49675]: **POS-49675.** `db migrate` must run the checks of each operation before and after it, and compare the schema with the target contract after the operations. *Applies to:* Every migration on every target. An operation whose checks after it hold already is skipped, and one without such checks never is. The schema is compared once for a contract space, after its last migration, and not for the Prisma contract space, because introspection hides its tables. *Why:* [ADR 364](../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)
[^POS-72669]: **POS-72669.** `db migrate` must compare the signature with the contract at which each migration starts before it applies the migration, halt if they differ, and advance the signature after it. *Applies to:* Every migration on the path, in each contract space, on every target. A contract space without a signature counts as being at the empty contract. After the last migration, the signature advances only once the schema has been compared (POS-43362), except in the Prisma contract space.

*Explanation:* A signature that doesn't name the start of a migration is detected before the migration is applied. A schema that somebody changed by hand is found by the checks of the operations, by the comparison with the contract at the end, or at any time by `db verify`. So Prisma needs no rehearsal in another database.

**One verb for migrating, regardless of environment.** There is **one** operation that walks the migration graph against a live database: `db migrate --to <ref>`. It is the same verb in dev, staging, and production. **What changes between environments is the database URL**, not the verb name and not the verb's behavior.[^POS-78044] The safety semantics belong to the DB URL, not the verb.

[^POS-78044]: **POS-78044.** One command, `db migrate`, must run migrations in every environment, without a variant for development or for deploys, such as `migrate dev` or `migrate deploy`. *Applies to:* Every command of Prisma 8. The database and the contract to reach differ between environments, and not the command.

*Explanation:* The URL says which database it is, and the database itself records which changes it permits, in its *change policy* and its *data protection policy* ([Changing a database](migrations/changing-a-database.md#which-changes-a-database-allows)).[^POS-51379]

[^POS-51379]: **POS-51379.** Each database must itself record its change policy and its data protection policy, so that a command knows them without the repository. *Applies to:* Every target. A ref only declares which policies its database should have. *Why:* [ADR 307](../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md), [ADR 320](../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

**Explicit over implicit.** The safety properties Prisma 7 bundles into `migrate dev` (shadow-DB drift checks, sandbox replay, etc.) are answered by *separate, explicit verification verbs* in our model (`db verify`, `migration check`) — you ask for them by name, you don't get them as a hidden side effect of a god-command.[^POS-70796] What the contracts cannot say, such as that a model was renamed rather than replaced, the user states on the command line.[^POS-58516]

[^POS-70796]: **POS-70796.** A check for drift or for faults in the migration files must be a command of its own that the user asks for by name, and never a hidden side effect of another command. *Applies to:* `db verify` and `migration check`. What `db migrate` checks to run safely, such as the hashes of the migrations, the signature and the schema at the end, is part of the run.
[^POS-58516]: **POS-58516.** If a change between two contracts could mean several things, the user must say which on the command line, and never in the contract. *Applies to:* Every contract source, on every target.

*Explanation:* Emitting, planning and running are separate commands, too, and Prisma doesn't guess what the user meant.

**Feedback before execution.** The system is designed for tight feedback loops between authoring and verification. The planner makes it cheap to produce an edge from an origin contract to a destination contract. When verification fails, errors direct agents toward concrete remedies[^POS-75084] — never "drop database"[^POS-37063] — and the graph model prevents typical catastrophic operations.

[^POS-75084]: **POS-75084.** An error of a migration command must lead its reader to a concrete remedy. *Applies to:* Every command of the subject Migrations. The reader is often an agent, which does what the error offers. If no command can help, for example because the version of the server lacks a capability, the error says what is missing. Resetting or dropping the database is never a remedy.
[^POS-37063]: **POS-37063.** Prisma 8 must have no command that resets or drops a database, and no error, document or skill may recommend one to fix a problem with a migration, a signature or a contract. *Applies to:* Every database, also one whose data is disposable. *Why:* [ADR 307](../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)

*Explanation:* The files are checked offline, long before a deploy. An agent does what an error offers. The graph prevents catastrophes, because a run only follows migrations that lead from where the database is. What these may do to the data, its data protection policy decides.

**Thin core, fat targets.** Keep the core small and stable—contracts, plan model, runtime lifecycle, and policy surfaces—while targets, adapters and extension packs carry dialect logic. The framework never branches on target identity, never carries target-shape fields on framework types, and never implements behaviour the target should implement.[^POS-83604] Because every target consumes the same framework affordances, a developer fluent in one target reads any other target the same way.

[^POS-83604]: **POS-83604.** The common part of migrations must never branch on which database it works with, and the target must bring what is specific to it. *Applies to:* The graph, the signature, the phases of an operation and the commands on one side, and the operations and how they are run on the other.

*Explanation:* The graph, the signature, the phases of an operation and the commands are the same for every database. The target brings the operations, what they mean on its database, and how they are run ([Architecture Overview](../../Architecture%20Overview.md#guiding-principles)).

## The model

### An example

You add a `users` collection to an empty MongoDB database. The planner computes a single migration from the empty contract, `H∅`, to the new one, `H1`, with one operation, `createCollection(users, ...)`:

```mermaid
flowchart LR
  E["Empty"] -- "e1: createCollection(users)" --> H1[H1]
```

On disk, it stands beside the snapshot of the contract to which it leads:

```text
migrations/
  snapshots/
    <H1>/                     # the contract, keyed by its storage hash
      contract.json
      contract.d.ts
  app/
    20260118T1205_add_users/
      migration.ts            # authoring surface: the developer edits this
      migration.json          # manifest: from and to hashes, migrationHash
      ops.json                # the operations that run
```

`db migrate` finds no signature, so it takes the database to be at `H∅`. It runs the operation with its checks before and after, compares the collection with `H1`, and updates the signature to `H1`.

### Git as the analog

Where the model maps cleanly onto Git, we reuse Git's vocabulary rather than invent our own.[^POS-91033]

[^POS-91033]: **POS-91033.** The names of commands follow the words of Git where a concept matches one of Git's, and no command that writes a migration is called `commit`. *Applies to:* Commands of the subject Migrations. A contract is like a commit, a migration like a patch between two commits, a ref like a branch, and the live database like the working tree. Advice may say to commit migration files to Git.

| Git | Prisma |
| --- | --- |
| Commit / tree | **Contract**, with its storage hash as identity |
| Commit hash | Storage hash |
| Parent edge + computed diff | **Migration** (we make the edge explicit and addressable) |
| `git format-patch` output | **Migration package**, the directory on disk (the cleanest Git analog) |
| Ref / branch | **Ref**, named after an environment: `production`, `staging` |
| HEAD's tree | The emitted `contract.json` |
| Working tree | The **live database** |
| `git checkout <ref>` | `db migrate --to <ref>` |
| `git log` | `migration log` (what a database executed) and `migration list` (what is on disk) |
| `git revert` | A new forward migration that leads to an earlier contract |

**Key divergence from Git:** a migration is a *patch*, not a commit. Git has no first-class addressable-patch object; we do. That means the verb for "produce a migration" cannot borrow `commit` from Git — `migration plan` is closer to `format-patch` than to `commit`.[^POS-91033]

### The graph

The *migration graph* is the directed graph (possibly cyclic) of contracts connected by migrations (the edges). **A database has a state; the migration graph has contracts.**[^POS-58173] A state is the literal condition of a database at a point in time: its schema, data, contract signature, ledger — everything. The signature records *which contract* this state currently claims to satisfy.

```mermaid
flowchart LR
  Empty["Empty"] -- e1 --> H1
  H1 -- e2 --> H2
  H1 -- e4 --> H2a
  H2a -- e5 --> H3
  H2 -- e3 --> H3
```

**No node is privileged and no path is the canonical history.**[^POS-92386] Two branches that each add a migration make a fork, as above. A graph may have no root, one or many, several ends, a contract whose migration was deleted, and cycles. None of these stops a command from finding a path, and an environment can start at any contract in the graph, not only the empty one. The path is the shortest one that provides the data changes which the target requires, and a fixed rule breaks ties. There is no "next" migration ([ADR 039](../../architecture%20docs/adrs/ADR%20039%20-%20Migration%20graph%20path%20resolution%20%26%20integrity.md), [ADR 169](../../architecture%20docs/adrs/ADR%20169%20-%20On-disk%20migration%20persistence.md)). What does have to hold is that a new migration starts at a contract in the graph. Otherwise no migration would lead to its start, and it would run only on a database that got there by `db update` or `db sign` ([ADR 218](../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)).[^POS-81724]

[^POS-92386]: **POS-92386.** No contract in the migration graph is privileged and no path is the canonical history, so a command must be able to work on a graph of any shape. *Applies to:* Every command that finds a path. A graph may have forks, cycles, several ends, no root or several, and contracts whose migration was deleted. An environment can start at any contract in the graph. `migration check` reports a migration whose start no migration reaches, except the empty contract.
[^POS-81724]: **POS-81724.** A migration must start at a contract that is in the migration graph, or at the empty contract, and a command that would write another one must refuse. *Applies to:* The application's contract space, in `migration plan` and `migration new`, whether the start comes from `--from` or the `db` ref. In the graph is each contract at which a migration on disk starts or ends, also if later migrations lead on from it. The only exception is `migration plan` on an empty graph, if the start comes from a ref. *Why:* [ADR 218](../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)

**The default hygiene is "squash-first":** suggest squashing when the graph grows or ages; verify that a squashed edge produces the same result; preserve originals as archived for history.[^POS-29917] New environments take this one step, and a database that is already on the way continues along the originals ([ADR 102](../../architecture%20docs/adrs/ADR%20102%20-%20Squash-first%20policy%20%26%20squash%20advisor.md)).

[^POS-29917]: **POS-29917.** Prisma must suggest squashing when the migration graph grows or ages: a range of migrations becomes one that produces the same result. *Applies to:* Every project. It is only a suggestion, and a team can tune it or turn it off. New environments take the squashed migration, and a database that is already on the way continues along the originals, which are kept.

**`Signature` and `Ledger` are both first-class and both distinct.** Signature = where you are (mutable, one row for each contract space, framework-trusted). Ledger = how you got here (append-only). The framework reads only the signature, never the ledger, for routing decisions.[^POS-84180] A signature is a claim, and the schema can have drifted from it. If only the list of capabilities that a contract requires changes, there is nothing to migrate. `db sign` checks that the database provides them, and records the hash of the new list in the signature, without any DDL.[^POS-34207]

[^POS-84180]: **POS-84180.** Commands must find out from the contract signature where a database is, and never from the ledger, which is a log of how it got there. *Applies to:* Finding a path and applying migrations, on every target. The ledger may explain an error, and show in `migration status` which migrations ran. The exception is the Prisma contract space, where a release may read the ledger to recognize an earlier form of the tables.
[^POS-34207]: **POS-34207.** If only the list of capabilities that a contract requires has changed, `db sign` must record the hash of the new list in the signature, without a migration and without any DDL. *Applies to:* Every SQL database, after a check that it provides the capabilities.

**A *[data invariant](../glossary.md#invariant)* is the correctness primitive for data that the contract hash cannot capture:** a named, checkable predicate over data (e.g. "all user phone numbers are normalized to E.164"). Two databases at the same contract can differ in their data. A migration provides the invariant, a ref can require it, and the signature records that this migration ran. `db sign` runs none, so it can't stand in for a data change.[^POS-89728] A path has to provide what the target requires and the signature doesn't record yet ([ADR 208](../../architecture%20docs/adrs/ADR%20208%20-%20Invariant-aware%20migration%20routing.md)).[^POS-30677] So a migration may also lead from a contract to the same one, if it changes data.

[^POS-89728]: **POS-89728.** `db sign` must never record a data invariant. *Applies to:* Every contract space, on every target. An invariant records that a migration ran, and `db sign` runs none. It keeps those that the signature has already, and refuses the space of an extension whose `head` ref requires others.
[^POS-30677]: **POS-30677.** `db migrate` must take a path whose migrations provide every data invariant that the target requires and the signature does not record yet. *Applies to:* Every contract space, on every target. If there is no such path, the command refuses.

### Contract spaces

An application's database is the integration point for many parties: the application itself, and each extension that brings tables of its own. Prisma keeps some for itself, too. Each has a *contract space*: its own contract, its own migrations, and in the database its own signature ([ADR 212](../../architecture%20docs/adrs/ADR%20212%20-%20Contract%20spaces.md)). The same planner, runner and verifier work on all of them.

- **Spaces are disjoint on disk; they integrate only via the live database.** No table belongs to two spaces, and a command that works on one space leaves alone what another one owns.[^POS-95021]
- **Extension spaces alphabetical-by-spaceId first, app-space last** (the implicit dependency direction — application schema may reference extension-provided types).[^POS-71322]
- **The space of an extension is changed only by the migrations that the extension brings,** also when `db init` or `db update` runs them,[^POS-25785] because a contract alone can't express everything that they create, such as functions. These can use operations of the extension's own, under the same rules as all others ([ADR 116](../../architecture%20docs/adrs/ADR%20116%20-%20Extension-aware%20migration%20ops.md)).[^POS-28812] Users plan migrations only for the application, so `migration plan`, `--from`, `--to` and refs concern its space alone. The one exception is `db sign`, which writes refs of extensions, too.[^POS-79266]
- **Apply-time and verify-time paths read only the user's repo** — no descriptor module is imported, which means the system works in CI / production environments where the extension package may not be installed at all.[^POS-37017] The migrations of an extension are copied there.
- **A database's signature rows match the spaces the project has.** If the project drops an extension, the next command that signs removes its signature, and nothing that the extension created. It never removes one that may belong to another version of the project.[^POS-31289]
- **The [Prisma contract space](../glossary.md#prisma-contract-space),** for Prisma's own tables, is changed by the migrations of the installed release ([ADR 339](../../architecture%20docs/adrs/ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md)).

[^POS-95021]: **POS-95021.** Contract spaces must be disjoint: no storage element belongs to two of them, and work on one space must leave alone what another one owns. *Applies to:* The spaces of the application, of extensions and of Prisma itself, in planning, running and verifying, on every target.
[^POS-71322]: **POS-71322.** The contract spaces of extensions must be changed before that of the application. *Applies to:* `db migrate`, `db init` and `db update`, on every target. The schema of the application may refer to what an extension provides.
[^POS-25785]: **POS-25785.** The contract space of an extension must be changed only by the migrations that the extension brings, up to its newest contract. *Applies to:* `db migrate`, `db init` and `db update`. The last two do so also if the change policy permits only `reconcile`, but refuse a migration with an operation of a class that they don't allow: `db init` allows only additive ones, and `db update` none of the class `data`, such as data transforms. An extension that ships no migrations, because Prisma changes nothing that it declares, is only signed. *Why:* [Changing a database](migrations/changing-a-database.md#the-two-strategies)
[^POS-28812]: **POS-28812.** A migration may contain operations that an extension brings, under the same rules as all others. *Applies to:* Every extension. The operations have checks before and after, a class, and are written to `ops.json`.
[^POS-79266]: **POS-79266.** Planning a migration and every argument that names a contract or a ref concern only the contract space of the application. *Applies to:* `migration plan`, `migration new`, `migration ref`, `--from`, `--to` and `--advance-ref`. `db sign` is the exception: it moves the ref in each contract space that it signs. *Why:* [Refs](migrations/refs.md#refs)
[^POS-37017]: **POS-37017.** Running and verifying the migrations of an extension must work from the files in the repository of the user, without the package of the extension. *Applies to:* Every extension with a contract space, in CI and in production.
[^POS-31289]: **POS-31289.** The signatures in a database must match the contract spaces of the project, and only a signature whose contract the project once had may be removed. *Applies to:* Every command that signs, for a space that the project has no more. A signature with an unknown contract may belong to another version of the project, and stays. What the space created in the database stays, too.

## From a change to a migration

```mermaid
flowchart LR
  diff[Contract diff] --> planner[Planner]
  planner --> ts["migration.ts (editable)"]
  planner --> ops["ops.json"]
  ts -->|"node migration.ts, after an edit"| ops
  ops --> apply["db migrate"]
```

**Diffing is a pure function over two on-disk contracts: the planner reads snapshots, never a database.**[^POS-74183] `db init` and `db update` use the same planner, with the live schema in place of the first contract, so there is one answer to what a change of the contract needs.[^POS-96003]

[^POS-74183]: **POS-74183.** `migration plan` and `migration check` must work from files alone, and never connect to a database. *Applies to:* Every target. *Why:* [ADR 218](../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md), [ADR 364](../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)
[^POS-96003]: **POS-96003.** `migration plan`, `db init` and `db update` must use the same planner. *Applies to:* Every target, for the application's contract space. `migration plan` gives it the schema derived from the contract at the start, and the other two the live schema.

**What the contracts cannot say, such as that a model was renamed rather than replaced, the user states on the command line.** A model that is gone may have been renamed or meant to be deleted. This is intent, and it isn't part of the contract, whose hash covers only what the application expects of the database. So the user says it on the command line with a *[statement](../glossary.md#statement-migration)*, such as `--rename Profile:User` or `--delete Legacy`.[^POS-58516] Without one, the command asks in a terminal, and fails where nobody can answer. Only `db update` on a database whose data protection policy permits any loss doesn't ask: it takes what is gone as deleted ([ADR 348](../../architecture%20docs/adrs/ADR%20348%20-%20Migration%20intent%20is%20stated%20on%20the%20command%20line%2C%20not%20in%20the%20contract.md)). What keeps its name in the contract source is the same thing, also if its table or column has another name now, so nobody is asked. For `db update`, this needs [a snapshot of the earlier contract](migrations/refs.md#which-commands-move-a-ref), and without one the change is planned as a drop and a create ([ADR 324](../../architecture%20docs/adrs/ADR%20324%20-%20The%20same%20coordinate%20is%20the%20same%20object.md)).

**Contracts are user declarations the framework artifactizes; migrations are framework-scaffolded programs the user refines and lowers.** So a contract is emitted in one step, and a migration is written in two: `migration plan` scaffolds `migration.ts` with its `ops.json`, and running the file after an edit writes `ops.json` again. `migration new` scaffolds an empty one, for operations that somebody writes by hand.

**A migration always exists or it doesn't — there is no on-disk "draft" state.** Edited migrations must be content-addressed so tools and services can verify exactly what will run.[^POS-48458] The hash covers the operations, the storage hashes of the contracts at both ends, the date, and the data invariants that the migration provides, because these decide which refs it satisfies. If the planner needs a value or a query that only the user can write, it leaves a placeholder in `migration.ts`, and `ops.json` stays empty. Such a migration can't run yet: `db migrate` refuses it, because an unfilled slot should give a precise diagnostic rather than silent nonsense.

[^POS-48458]: **POS-48458.** Every migration on disk must carry the hash of its content, so there is no draft of a migration. *Applies to:* Every migration that a command writes. The hash covers the operations, the storage hashes of both contracts, the data invariants that the migration provides, and its date. If a placeholder is not filled yet, `ops.json` is an empty list, and `db migrate` refuses the migration.

**The snapshots of contracts are author-time conveniences, not structural runtime inputs.**[^POS-62402] They give the code in `migration.ts` typed access to both contracts, also after the project's contract has moved on, and the planner its start. A run needs only the migrations and the contract to which it goes. A change of the contract that doesn't concern storage leaves a migration's identity as it was ([ADR 199](../../architecture%20docs/adrs/ADR%20199%20-%20Storage-only%20migration%20identity.md)).

[^POS-62402]: **POS-62402.** A migration must be defined by `migration.json` and `ops.json` alone, and never by the snapshots of its contracts. *Applies to:* The identity of a migration and its run, on every target. A run also needs the contract to which it goes, which can stand in the snapshot store.

## Running a migration

For each contract space, `db migrate` finds a path from the contract that the signature names to the one that has to be reached: for the application the one that `--to` names, or else the emitted contract, and for an extension its newest. Without a signature, the path starts at the empty contract. That fits only an empty database, so one that has tables is adopted with `db sign` first. Before each migration on the path, the runner compares the signature with the contract at which the migration starts, and halts if they differ. After it, the signature advances.[^POS-72669] After the last one, it does so only once the schema has been compared with the contract that was to be reached.[^POS-43362]

[^POS-43362]: **POS-43362.** The signature must not advance to the contract that was to be reached unless the schema satisfies it. *Applies to:* Every contract space, on every target, in every command that signs. The exception is the Prisma contract space, because introspection hides its tables. For a contract in the middle of a path, the checks of the operations vouch.

- **Before it changes anything but Prisma's own tables,** it hashes each migration again, and refuses one that doesn't match its hash.[^POS-33344]
- **Each operation has three phases: precheck, execute, postcheck.**[^POS-49675] This holds for structure and data alike ([ADR 191](../../architecture%20docs/adrs/ADR%20191%20-%20Generic%20three-phase%20migration%20operation%20envelope.md)). If all postchecks hold already, the operation is in place, and is skipped. So a run can be repeated safely, except that an operation without postchecks runs again. This rests on one rule for whoever writes an operation: before it runs, its postchecks may all hold only when its full effect is in place, or a run would skip work that was never done ([ADR 038](../../architecture%20docs/adrs/ADR%20038%20-%20Operation%20idempotency%20classification%20%26%20enforcement.md)).[^POS-61871]
- **A migration that doesn't produce its promised state cannot advance the signature.**[^POS-43362] The comparison at the end is the one that `db verify` makes, so the two agree on what "matches the contract" means.
- **Two runs at the same time don't go unnoticed.**[^POS-32592] Where the database has locks, a run takes one, so that only one run at a time changes the database. MongoDB has none, so a run writes the signature there only if nobody else has changed it.
- **Every operation has a class that says what it does to the data:**[^POS-19262] `additive` adds structure, `widening` changes structure without losing data, `destructive` can lose rows or values, and `data` runs what its author wrote. To tighten a constraint is `widening`, too, because it fails instead of losing a value that doesn't fit. The planner sets the class, because only it knows both contracts. For an operation written by hand, its author does. The setting `dataLoss` of a database's data protection policy asks for this class.

[^POS-33344]: **POS-33344.** `db migrate` must refuse a migration whose content does not match the hash that it carries. *Applies to:* Every migration on every target, before the run changes anything but Prisma's own tables, which are brought up to date first.
[^POS-61871]: **POS-61871.** Before an operation runs, its postchecks may all hold only if the full effect of the operation is already in place. *Applies to:* Every operation on every target, because the runner skips an operation that has postchecks, if they all hold. Where the full effect cannot be checked, ADR 038 says which weaker check is allowed, and what catches the rest.
[^POS-32592]: **POS-32592.** Two runs that change the same database at the same time must not go unnoticed. *Applies to:* Every target. Where the database has locks, the second run waits or fails. On MongoDB, a run that finds that another one has changed the signature fails.
[^POS-19262]: **POS-19262.** Each operation must carry the class that says what it does to the data: `additive`, `widening`, `destructive` or `data`. *Applies to:* Every operation on every target. `widening` changes structure without losing data, and fails if it can not keep every value. `destructive` can lose rows or values, and `data` runs what its author wrote. Only the classes that the planner sets promise that an operation loses data exactly when it is `destructive`.

**If a run fails halfway,** PostgreSQL and SQLite undo the whole run. MySQL, MariaDB and MongoDB can't: the operations that ran stay, and the signature names the contract at which the failed migration starts.[^POS-72669] The next run starts at this contract, and skips what is in place already.

### The parts, and where they end

- **The planner** compares, and decides which operations are necessary and what each does to the data. It changes only what the contract says Prisma manages ([ADR 224](../../architecture%20docs/adrs/ADR%20224%20-%20Control%20Policy%20%E2%80%94%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md)),[^POS-90784] and refuses what it can't do safely, such as two fields that swap their names.[^POS-33430] What it can fill in safely, it does and reports, such as a temporary value in existing rows for a new required field.[^POS-67696] One plan gives both the operations and the `migration.ts` that would produce them, so the two can't disagree when they are written ([ADR 194](../../architecture%20docs/adrs/ADR%20194%20-%20Plans%20carry%20their%20own%20authoring%20surface.md)).[^POS-83248]
- **The runner** runs a plan, and doesn't decide which operations are in it. It depends on interfaces, and not on the driver of one database ([ADR 198](../../architecture%20docs/adrs/ADR%20198%20-%20Runner%20decoupled%20from%20driver%20via%20visitor%20SPIs.md)).[^POS-11150]
- **The verifier** compares a live schema with a contract, for `db verify` and at the end of a run.
- **The command line** writes the advice. The runner reports only facts, because only the command line knows which command the user gave, and so what they can do next ([ADR 245](../../architecture%20docs/adrs/ADR%20245%20-%20Errors%20are%20structured%20at%20origin%3B%20results%20carry%20one%20ok%20discriminator.md)).[^POS-70648]
- **Loading the migration files and judging them are separate.** A fault in the files doesn't stop them from being loaded, and each command has its own policy for it: `migration check` shows every fault at once, a command that changes a database refuses, and `migration list` shows what there is.[^POS-35993]

[^POS-90784]: **POS-90784.** A plan must change only what the control policy of the contract says that Prisma manages. *Applies to:* Every target, in `migration plan`, `db init` and `db update`. The policy `tolerated` allows to create a missing table, enum or schema, and never to change an existing one.
[^POS-33430]: **POS-33430.** A change that the planner can not make safely must be refused, and never guessed. *Applies to:* Every target, for example if two names are swapped, two enum values would merge, or a table is shared with a model that is not renamed.
[^POS-67696]: **POS-67696.** If a plan gives existing rows a temporary value, it must report the value. *Applies to:* A new required field, on every target. Where its type has no safe value, or the field is unique, a key or an enum, there is none. In `migration plan`, `--backfill` lets the user choose the value.
[^POS-83248]: **POS-83248.** The operations and the `migration.ts` that `migration plan` writes must come from one and the same plan. *Applies to:* Every target.
[^POS-11150]: **POS-11150.** The runner must depend on interfaces, and never on the driver of one database. *Applies to:* Every target. The adapter of a target brings the code that runs its operations.
[^POS-70648]: **POS-70648.** The runner must report what failed as facts, and the command line must write the advice. *Applies to:* Every failure of a run, on every target.
[^POS-35993]: **POS-35993.** Faults in the migration files must be reported by the command that needs to act on them, and must not stop the files from being loaded. *Applies to:* Every command that reads migrations. `migration check` lists all faults, commands that change or verify a database refuse, and commands that only show the files show what is on disk. A file in a format version that this release does not know, or with none, stops every command.

## What every command has to respect

**`migration` is always a noun:** the on-disk artifact (a package, a hash, an edge in the graph). **`migrate` is always a verb:** the single act of advancing a *live database instance* along the graph.[^POS-39113]

[^POS-39113]: **POS-39113.** The word `migration` must be used only as a noun, for the files, and `migrate` only as a verb, for changing a database along the migration graph. *Applies to:* Command names, messages and documentation.

**Namespacing rule: subject, not surface.** The CLI is namespaced by the *subject* of the command, not by whether it touches a DB:[^POS-28142]

[^POS-28142]: **POS-28142.** A command stands in the namespace of what it acts on or reports on: `db` for a live database, `migration` for migrations, their graph and refs, `contract` for contracts. *Applies to:* Every command that acts or reports on one of these. `migration status` and `migration log` read a database, but report on migrations.

| Namespace | Subject | Examples |
| --- | --- | --- |
| `db` | A live database | `db migrate`, `db update`, `db verify`, `db sign`, `db init` |
| `migration` | The migrations, their graph and refs | `migration plan`, `migration new`, `migration check`, `migration status`, `migration log`, `migration ref set` |
| `contract` | Contracts | `contract emit` |

**Safety axis is "what does this mutate?", not "offline or live?"** Four classes:

| Class | What it does | Examples |
| --- | --- | --- |
| Mutating, live | Changes the database | `db migrate`, `db init`, `db update`, `db sign` |
| Read-only, live | Answers questions about a database | `db verify`, `migration status`, `migration log`, `db migrate --dry-run` |
| Mutating, offline | Writes only files | `migration plan`, `migration new`, `contract emit`, `migration ref set` |
| Read-only, offline | Reads only files | `migration list`, `migration graph`, `migration show`, `migration check` |

Users and agents must be able to tell from the command whether it changes anything, and whether it touches a real database. The namespace alone doesn't show it, so the help has to.[^POS-80949] One command fits no class: `contract infer` reads a database and writes a file.

[^POS-80949]: **POS-80949.** The help of a command must make clear whether it changes anything, and whether it connects to a database. *Applies to:* Every command of the subject Migrations.

We reject a **single verb that touches both filesystem and a live DB. Verbs must be one or the other.**[^POS-13582] The one exception is the record of where a command took a database, which offline planning needs: a ref, usually `db`, and the snapshot of its contract. `db sign` writes one for each contract space that it signs.

[^POS-13582]: **POS-13582.** A command must either work on the files of the repository or change a database, and not both. *Applies to:* Every command. A command that changes or signs a database may write a record of it into the repository: a ref and the snapshot of its contract, and `db sign` one of these for each contract space that it signs. `contract infer` reads a database and writes a file, but changes no database.

We explicitly **reject the dev/deploy verb split** that other systems (notably Prisma 7) introduce.[^POS-78044] Other systems have it because their migration verb conflates "walk the graph" with "do the dev-time safety checks." We separate those. Here, to plan and to run are two commands,[^POS-92159] so that a migration can be reviewed in between, `db verify` finds drift, and `migration check` finds faults in the files.[^POS-70796]

[^POS-92159]: **POS-92159.** No command may plan a migration and run it in one step, as `migrate dev` does in Prisma 7. *Applies to:* Every command of Prisma 8. `migration plan` and `migration new` write a migration, and `db migrate` runs it.

**`db migrate` is forward-only.** It never reverses, never rewinds, never resets. Backward motion is **not a migration** — there is no such thing.[^POS-97708] To return to an earlier contract, plan a new migration that leads there, for example with `migration plan --to <directory>^`. The graph then has a cycle.

[^POS-97708]: **POS-97708.** `db migrate` must never run a migration backwards. *Applies to:* Every migration on every target. To go back to an earlier contract, a further migration that leads there is planned and run.

**Off-graph reconciliation is not migration.** `db update` reconciles a live database to a target contract **without walking the migration graph**. It does not produce a migration. The price is that the database can leave the graph, and `db migrate` then refuses it.[^POS-62109] There is no third strategy. [Changing a database](migrations/changing-a-database.md) says when to use which.

[^POS-62109]: **POS-62109.** `db migrate` must refuse, before it runs an operation, if a signature in the database names a contract that is not in the migration graph of its contract space. *Applies to:* Every contract space, on every target, also in a dry run. An extension that ships no migrations is the exception. `migration status` only warns. *Why:* [ADR 218](../../architecture%20docs/adrs/ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)

**Two distinct entry points for bringing a database under contract control:** `db init` lays down structure. It only adds, and fails rather than overwriting the application's signature if this names another contract.[^POS-38172] `db sign` declares that an existing database already satisfies a contract: it verifies this, refuses if it isn't so, and changes no structure except Prisma's own tables.[^POS-69583] `db sign` is a sibling of `db verify` (both verify the live DB against a contract), not a sibling of `db migrate` (no structural mutation). An existing database can be taken over as it is, or step by step ([ADR 122](../../architecture%20docs/adrs/ADR%20122%20-%20Database%20Initialization%20%26%20Adoption.md)).

[^POS-38172]: **POS-38172.** `db init` must run only operations that add to the schema, and fail if the contract needs any other, or if the signature of the application names another contract. *Applies to:* Every run of `db init`, on every target. The contract space of an extension goes on from the contract that its signature names, also only by operations that add to the schema. *Why:* [Changing a database](migrations/changing-a-database.md#the-two-strategies)
[^POS-69583]: **POS-69583.** `db sign` must refuse if the schema does not satisfy the contract, and must never change the schema. *Applies to:* Every target, for each contract space by itself: a space that fails is not signed. Prisma's own tables are brought up to date first.

**Two verification verbs, two distinct names.**[^POS-20073] Calling them both `verify` would force users to read the qualifier every time. `db verify` answers whether a live database satisfies its contract, and `migration check` whether the files are consistent.

[^POS-20073]: **POS-20073.** Each kind of verification must have a command name of its own. *Applies to:* `db verify` for a live database, and `migration check` for the files.

**Primary: agents** acting on behalf of a developer.[^POS-79843] Vocabulary is **technical, precise, unambiguous, machine-checkable**. **Secondary: application developers.** Higher-level, less exhaustive, learnable. The dev-facing surface is a curated *subset and relabelling* of the agent-facing one — not a parallel vocabulary. **Tertiary:** db admins reviewing pending migrations; operators running CD; extension authors owning a contract space.

[^POS-79843]: **POS-79843.** The commands and their messages are written for software agents first and for developers second, so their words must be technical and exact, and their results checkable by a program. *Applies to:* Every command of the subject Migrations.

### Commands that we don't want

- **`migrate dev`** — environment-name-as-verb. Also a god-command that does emission + planning + execution + drift detection in one. Both forbidden.[^POS-78044]
- **`migrate deploy`** — same anti-pattern in the other direction. You don't "deploy" a migration; you `db migrate --to <ref>`.[^POS-78044]
- **`freeze`** — not how anyone talks. Replaced with explicit verbs (`migration plan`, `migration new`).
- **"Baseline"** as a separate concept. A migration from `∅`, the empty database, is just a regular `migration plan` with no prior ref — there is no special "baseline" noun. The word may describe it, but no command or file format treats it differently.[^POS-40103]

[^POS-40103]: **POS-40103.** A migration from the empty contract is an ordinary migration, and no command or file format may treat it as a kind of its own. *Applies to:* Every migration that is called a baseline.

## What Prisma ORM doesn't do

**Prisma 8 has no reset operation.** No error, document or skill recommends resetting or dropping a database to fix a migration, contract signature or contract problem ([ADR 307](../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)).[^POS-37063] `db update` can take a database to any contract that you can name, if the database permits it.

**Prisma ORM does not use a shadow database** ([ADR 364](../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)).[^POS-46342] Other tools verify migrations by replaying them in a temporary database, and look at the result. They have to, because a pile of SQL scripts carries no record of the state it produces. A Prisma migration does: it names the contracts at both its ends, and these are files in the repository.

[^POS-46342]: **POS-46342.** No part of Prisma ORM may create, manage or connect to a shadow database, a temporary second database in which migrations are tried out. *Applies to:* Every command and every target. Users may run `db migrate` against a copy of a database that they have made themselves. *Why:* [ADR 364](../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md), [ADR 365](../../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)

**The CLI and Prisma ORM provide no preflight service,** which evaluates a migration before the deploy. It comes from the user's stack, for example from an extension ([ADR 365](../../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)).[^POS-43763] A dry run is none: it shows only what the deploy would refuse at its start.

[^POS-43763]: **POS-43763.** Neither the command line nor Prisma ORM may provide a preflight service, which evaluates before a deploy whether an operation of a migration would fail. *Applies to:* Every target. `db migrate --dry-run` is no preflight service: of the possible failures, it shows only what the run would refuse before its first operation. *Why:* [ADR 365](../../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)

## In continuous integration

CI answers two questions about a branch that changes the contract:

- **Are the migration artifacts sound?** This is answered offline, from the repository.[^POS-74183] CI first emits the contract again, because the committed copy may not match its source, and `migration check` is the merge blocker.
- **What will deploying them do?** This needs the database on which the deploy runs, because only that database knows at which contract it is and which data changes it has had. `db migrate --dry-run` reads it, and writes nothing.[^POS-66222]

[^POS-66222]: **POS-66222.** `db migrate --dry-run` and `migration status` must read the database that they report on and start where it is, so they have no `--from` and there is no preview of a deploy without the database. *Applies to:* Every contract space, also in CI and for pull requests. `migration graph` shows the migrations without a database, and `migration plan` and `migration new` have a `--from`, because it says where a new migration starts. *Why:* [Declined features](declined-features.md), [Declined features: Declined features](declined-features.md#declined-features), [Changing a database: What a dry run shows](migrations/changing-a-database.md#what-a-dry-run-shows), [Changing a database: Why there is no preview without the database](migrations/changing-a-database.md#why-there-is-no-preview-without-the-database)

After the deploy, `db verify` proves that the database ended up where the artifacts promised. A pipeline has to run it, because an application whose contract differs from the database's signature only logs a warning ([ADR 333](../../architecture%20docs/adrs/ADR%20333%20-%20The%20runtime%27s%20contract%20signature%20check%20only%20warns.md)). Nothing in CI changes any database except the one that the deploy is for.[^POS-51674] [CI Integration](../../architecture%20docs/subsystems/8.%20CI%20Integration.md) shows such a pipeline.

[^POS-51674]: **POS-51674.** Prisma ORM must have no mode for CI that changes any database other than the one that the deploy is for. *Applies to:* Every command and every target.

## Before you change something

- **The commands and what they print** also have to keep to [Command line](command-line.md) and [Errors](errors.md).
- **What a contract says, and what its hashes cover,** belongs to [Data contract](data-contract.md).
- **How it works in detail,** such as what each statement plans on each database, stands in [Migration System](../../architecture%20docs/subsystems/7.%20Migration%20System.md).
- **The terms and commands one by one** stand in [Migration domain](../10-domains/migration/README.md).

<!-- recall:begin -->

## More on this subject

**Subject Page**

- [Changing a database](migrations/changing-a-database.md): The two strategies by which Prisma changes a database: running migrations with `db migrate`, or making the schema satisfy a contract directly with `db update`. When to use which, the policies in which a database records what it permits, and what a dry run shows and doesn't promise. For example: `db update` refuses a database that permits only migrations. Which contract an environment should have belongs to "Refs", and how one migration is applied to "Migrations".
- [Drawing the migration graph](migrations/drawing-the-graph.md): How the graph of migrations is shown: lines, branches, labels. For example: `migration list`, `migration graph` and `migration status` draw the same tree. What the graph is belongs to "Migrations".
- [Refs](migrations/refs.md): What a ref is: a file that names the contract, the data invariants and the policies that an environment should have, or as `db`, the contract with which the development database was last signed. Also how a command names a contract, which commands move a ref, and who edits what it declares. For example: without `--advance-ref`, `db migrate` moves the `db` ref only if its connection comes from the config and not in CI. What the policies mean belongs to "Changing a database", and where a migration may start to ADR 218.

**ADR**

- [ADR 001: Migrations as Edges](../../architecture%20docs/adrs/ADR%20001%20-%20Migrations%20as%20Edges.md)
- [ADR 009: Deterministic Naming Scheme for Constraints](../../architecture%20docs/adrs/ADR%20009%20-%20Deterministic%20Naming%20Scheme.md)
- [ADR 021: Contract signature storage & verification modes](../../architecture%20docs/adrs/ADR%20021%20-%20Contract%20Signature%20Storage.md)
- [ADR 028: Migration structure & operations](../../architecture%20docs/adrs/ADR%20028%20-%20Migration%20Structure%20%26%20Operations.md)
- [ADR 037: Transactional DDL fallback & compensation](../../architecture%20docs/adrs/ADR%20037%20-%20Transactional%20DDL%20Fallback.md)
- [ADR 038: Operation idempotency classification & enforcement](../../architecture%20docs/adrs/ADR%20038%20-%20Operation%20idempotency%20classification%20%26%20enforcement.md)
- [ADR 039: Migration graph path resolution & integrity](../../architecture%20docs/adrs/ADR%20039%20-%20Migration%20graph%20path%20resolution%20%26%20integrity.md)
- [ADR 040: Node task execution environment & sandboxing](../../architecture%20docs/adrs/ADR%20040%20-%20Node%20task%20execution%20environment%20%26%20sandboxing.md)
- [ADR 041: Custom operation loading via local packages + preflight bundles](../../architecture%20docs/adrs/ADR%20041%20-%20Custom%20operation%20loading%20via%20local%20packages%20%2B%20preflight%20bundles.md)
- [ADR 043: Advisory lock domain & key strategy](../../architecture%20docs/adrs/ADR%20043%20-%20Advisory%20lock%20domain%20%26%20key%20strategy.md)
- [ADR 101: Advisors framework](../../architecture%20docs/adrs/ADR%20101%20-%20Advisors%20Framework.md)
- [ADR 102: Squash-first policy & squash advisor](../../architecture%20docs/adrs/ADR%20102%20-%20Squash-first%20policy%20%26%20squash%20advisor.md)
- [ADR 116: Extension-aware migration ops](../../architecture%20docs/adrs/ADR%20116%20-%20Extension-aware%20migration%20ops.md)
- [ADR 122: Database initialization & adoption](../../architecture%20docs/adrs/ADR%20122%20-%20Database%20Initialization%20%26%20Adoption.md)
- [ADR 123: Drift Detection, Recovery & Reconciliation](../../architecture%20docs/adrs/ADR%20123%20-%20Drift%20Detection%2C%20Recovery%20%26%20Reconciliation.md)
- [ADR 169: On-disk migration persistence](../../architecture%20docs/adrs/ADR%20169%20-%20On-disk%20migration%20persistence.md)
- [ADR 176: Data migrations as invariant-guarded transitions](../../architecture%20docs/adrs/ADR%20176%20-%20Data%20migrations%20as%20invariant-guarded%20transitions.md)
- [ADR 187: MongoDB schema representation for migration diffing](../../architecture%20docs/adrs/ADR%20187%20-%20MongoDB%20schema%20representation%20for%20migration%20diffing.md)
- [ADR 188: MongoDB migration operation model: data-driven commands and checks](../../architecture%20docs/adrs/ADR%20188%20-%20MongoDB%20migration%20operation%20model.md)
- [ADR 189: Structural index matching for MongoDB migrations](../../architecture%20docs/adrs/ADR%20189%20-%20Structural%20index%20matching%20for%20MongoDB%20migrations.md)
- [ADR 190: CAS-based concurrency and migration state storage for MongoDB](../../architecture%20docs/adrs/ADR%20190%20-%20CAS-based%20concurrency%20and%20migration%20state%20storage%20for%20MongoDB.md)
- [ADR 191: Generic three-phase migration operation envelope and family-provided serialization](../../architecture%20docs/adrs/ADR%20191%20-%20Generic%20three-phase%20migration%20operation%20envelope.md)
- [ADR 192: ops.json is the migration contract](../../architecture%20docs/adrs/ADR%20192%20-%20ops.json%20is%20the%20migration%20contract.md)
- [ADR 193: Class-flow as the canonical migration authoring strategy](../../architecture%20docs/adrs/ADR%20193%20-%20Class-flow%20as%20the%20canonical%20migration%20authoring%20strategy.md)
- [ADR 194: Plans carry their own authoring surface](../../architecture%20docs/adrs/ADR%20194%20-%20Plans%20carry%20their%20own%20authoring%20surface.md)
- [ADR 195: Planner IR with two renderers (OpFactoryCall pattern)](../../architecture%20docs/adrs/ADR%20195%20-%20Planner%20IR%20with%20two%20renderers.md)
- [ADR 196: In-process emit for class-flow targets](../../architecture%20docs/adrs/ADR%20196%20-%20In-process%20emit%20for%20class-flow%20targets.md)
- [ADR 197: Migration packages snapshot their own contract](../../architecture%20docs/adrs/ADR%20197%20-%20Migration%20packages%20snapshot%20their%20own%20contract.md)
- [ADR 198: Migration runner decoupled from driver via visitor SPIs](../../architecture%20docs/adrs/ADR%20198%20-%20Runner%20decoupled%20from%20driver%20via%20visitor%20SPIs.md)
- [ADR 199: Storage-only migration identity](../../architecture%20docs/adrs/ADR%20199%20-%20Storage-only%20migration%20identity.md)
- [ADR 200: `placeholder(slot)` for unfilled scaffolded migration slots](../../architecture%20docs/adrs/ADR%20200%20-%20Placeholder%20utility%20for%20scaffolded%20migration%20slots.md)
- [ADR 208: Invariant-aware migration routing](../../architecture%20docs/adrs/ADR%20208%20-%20Invariant-aware%20migration%20routing.md)
- [ADR 213: Codec lifecycle hooks](../../architecture%20docs/adrs/ADR%20213%20-%20Codec%20lifecycle%20hooks.md)
- [ADR 224: Control policy: a framework-locked vocabulary with family-owned dispatch](../../architecture%20docs/adrs/ADR%20224%20-%20Control%20Policy%20%E2%80%94%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md)
- [ADR 228: Migration apply ledger is a per-migration journal](../../architecture%20docs/adrs/ADR%20228%20-%20Migration%20apply%20ledger%20is%20a%20per-migration%20journal.md)
- [ADR 232: A migration is authored against its start and end contract snapshots](../../architecture%20docs/adrs/ADR%20232%20-%20A%20migration%20is%20authored%20against%20its%20start%20and%20end%20contract%20snapshots.md)
- [ADR 234: Content-addressed wire names for Postgres-normalized objects](../../architecture%20docs/adrs/ADR%20234%20-%20Content-addressed%20wire%20names%20for%20Postgres-normalized%20objects.md)
- [ADR 235: The schema differ walks two derived schema IRs](../../architecture%20docs/adrs/ADR%20235%20-%20The%20schema%20differ%20walks%20two%20derived%20schema%20IRs.md)
- [ADR 240: Contract snapshots live in a content-addressed store](../../architecture%20docs/adrs/ADR%20240%20-%20Contract%20snapshots%20live%20in%20a%20content-addressed%20store.md)
- [ADR 243: Name-identified indexes and exact-name adoption](../../architecture%20docs/adrs/ADR%20243%20-%20Name-identified%20indexes%20and%20exact-name%20adoption.md)
- [ADR 244: Check constraints are opaque wire-named expressions](../../architecture%20docs/adrs/ADR%20244%20-%20Check%20constraints%20are%20opaque%20wire-named%20expressions.md)
- [ADR 307: No recovery resets or drops a database](../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)
- [ADR 317: MongoDB indexes carry their names](../../architecture%20docs/adrs/ADR%20317%20-%20MongoDB%20indexes%20carry%20their%20names.md)
- [ADR 324: The same coordinate is the same object](../../architecture%20docs/adrs/ADR%20324%20-%20The%20same%20coordinate%20is%20the%20same%20object.md)
- [ADR 338: Names Prisma puts in a database or a query begin with `prisma`](../../architecture%20docs/adrs/ADR%20338%20-%20Names%20Prisma%20puts%20in%20a%20database%20or%20a%20query%20begin%20with%20prisma.md)
- [ADR 339: Each target has a contract space for Prisma's own tables](../../architecture%20docs/adrs/ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md)
- [ADR 344: Storing contracts in the database is a family capability that a project setting controls](../../architecture%20docs/adrs/ADR%20344%20-%20Storing%20contracts%20in%20the%20database%20is%20a%20family%20capability%20that%20a%20project%20setting%20controls.md)
- [ADR 348: Migration intent is stated on the command line, not in the contract](../../architecture%20docs/adrs/ADR%20348%20-%20Migration%20intent%20is%20stated%20on%20the%20command%20line%2C%20not%20in%20the%20contract.md)
- [ADR 364: Prisma ORM does not use a shadow database](../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)
- [ADR 365: The CLI and Prisma ORM provide no preflight service](../../architecture%20docs/adrs/ADR%20365%20-%20The%20CLI%20and%20Prisma%20ORM%20provide%20no%20preflight%20service.md)

**Design Doc**

- [Migration System](../../architecture%20docs/subsystems/7.%20Migration%20System.md): Decides what a command must ask before it loses data or changes access, when a plan is refused, which operations count as destructive, and who may remove a contract signature. Explains how planner, runner and contract spaces work today, what each `--rename`, `--delete`, `--convert` and `--backfill` plans on each database, and how migration files, refs and the commands work.
- [CI Integration](../../architecture%20docs/subsystems/8.%20CI%20Integration.md): Decides that Prisma ORM never uses a shadow database, because each migration records the contracts it starts and ends at, that a preflight service comes from the user's stack, and that CI always emits the contract again and never trusts the committed copy. Explains how a pipeline checks migrations offline with `migration check`, previews a deploy with `db migrate --dry-run`, and checks the database afterwards with `db verify`.
- [Migration domain](../10-domains/migration/README.md): The terms of the migration system one by one, what each command does, which questions the commands answer, and why each word was chosen, such as `set` for a ref. How a database is initialized or signed. For example: "schema" always means the live database. `migrate` is now `db migrate`, and `ref` is `migration ref`. `contract show` and `contract diff` don't exist.

**Pages of other subjects that concern this one**

- [ADR 161: Explicit foreign key constraint and index configuration](../../architecture%20docs/adrs/ADR%20161%20-%20Explicit%20foreign%20key%20constraint%20and%20index%20configuration.md) (Data contract): A foreign key and the index that backs it are two entities in the contract. If one is absent, it simply isn't there, and no flag says so. The foreign key names the index, primary key or unique constraint that serves it. A relation gets an index of its own unless it says `index: false`, and an index that duplicates another is left out. `constraint: false` stores no foreign key.
- [ADR 210: Index-type registry](../../architecture%20docs/adrs/ADR%20210%20-%20Index-type%20registry.md) (Data contract): The database target and the extensions of a contract register which types of index it can name, each with a validator for its options. An unknown type or a wrong option is refused when the contract is built, and not when it is loaded. An extension can only register an access method of the database, such as `bm25`, and brings no code that writes SQL. A changed index is dropped and created again.
- [ADR 212: Contract spaces](../../architecture%20docs/adrs/ADR%20212%20-%20Contract%20spaces.md) (Extensions): An extension that installs tables or other objects ships its own contract and migrations, a *contract space*. Prisma plans, applies and verifies it like the application's, but before it. The project's repository holds a copy of its files, so applying and verifying don't need the package. Each space has its own signature in the database. Removing an extension drops nothing that it created.
- [ADR 254: Data types and casts](../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md) (Types and values): Each value has a data type, such as `pg/int8`. It alone defines the type's name in the database, its parameters, and the one form of a value in the contract. A codec only converts this value for the application and the database. A written value needs the column's type, or a cast that this type declares, and is never rounded. Dates, JSON and bytes have a tag, but MongoDB's calendar date is text.
- [ADR 264: A model names its storage verbatim, and a rename is an operation](../../architecture%20docs/adrs/ADR%20264%20-%20A%20model%20names%20its%20storage%20verbatim%2C%20and%20a%20rename%20is%20an%20operation.md) (Data contract): A model names its table or MongoDB collection exactly as the model is written, and another name is always stated with `@@map`. Changing a storage name renames the storage. If a model keeps its name and only `@@map` changes, the planner does this by itself (ADR 324). A renamed model is stated with `--rename`. The planner never infers a rename from two tables that look alike.
- [ADR 267: A table may hold columns its model does not map](../../architecture%20docs/adrs/ADR%20267%20-%20A%20table%20may%20hold%20columns%20its%20model%20does%20not%20map.md) (Data contract): A table can have columns that no field maps, and a table can have no model at all. Migrations create and check them like any others, but the ORM never returns, writes or accepts them, not even from untyped code. `@ignore` and `@@ignore` in a Prisma 7 schema are read this way. A junction table that a relation goes through is a model.
- [ADR 273: A column of a type no data type claims is a raw column](../../architecture%20docs/adrs/ADR%20273%20-%20A%20column%20of%20a%20type%20no%20data%20type%20claims%20is%20a%20raw%20column.md) (Types and values): A column of a database type that Prisma doesn't model, such as `ltree`, is declared ``Raw(sql`ltree`)``. Its values pass through unchanged, typed `unknown`, and the ORM offers no filters or ordering on it. Migrations write the text as given, and `db verify` compares it with the type that the catalog prints. Prisma 7's `Unsupported("...")` is read as a raw column without a field.
- [ADR 286: Prisma 8 does not fully manage native Postgres enums](../../architecture%20docs/adrs/ADR%20286%20-%20Prisma%208%20does%20not%20fully%20manage%20native%20Postgres%20enums.md) (Types and values): On PostgreSQL, an `enum` in the contract is stored in a column with a `CHECK` constraint, and not as a native enum type. Native enums that something else manages, such as Supabase's, are supported, and `migration plan` only appends new values to them. Use an `enum` in the contract instead, or write the migration by hand to rename, remove or reorder the values of a native enum.
- [ADR 309: Value objects are storage entities, and a discriminator column names a value set](../../architecture%20docs/adrs/ADR%20309%20-%20Value%20objects%20are%20storage%20entities%2C%20and%20a%20discriminator%20column%20names%20a%20value%20set.md) (Data contract): Value objects stand in the storage part of the contract, and on SQL the values that tell variants apart do, too. So a renamed key changes the storage hash, and migrations notice it. PostgreSQL and MongoDB enforce both, and PostgreSQL also a variant's required fields in a shared table. SQLite and MySQL enforce none of this, so such a migration there has no operations.
- [ADR 312: A Postgres extension is a contract entity, and db sign refuses a space with unmet invariants](../../architecture%20docs/adrs/ADR%20312%20-%20A%20Postgres%20extension%20is%20a%20contract%20entity%2C%20and%20db%20sign%20refuses%20a%20space%20with%20unmet%20invariants.md) (Data contract): The application declares each PostgreSQL extension that it needs in its contract, such as `extension vector {}`, in the schema that it chooses. Prisma creates and verifies it, and records no version. A Prisma extension that declares one is refused. `db sign` refuses an extension's contract space if a migration that the space requires hasn't run. `contract emit` writes the files of these spaces.
- [ADR 321: An extension in the unbound namespace is found through the search_path, never in Prisma's schema](../../architecture%20docs/adrs/ADR%20321%20-%20An%20extension%20in%20the%20unbound%20namespace%20is%20found%20through%20the%20search_path%2C%20never%20in%20Prisma%27s%20schema.md) (Data contract): A PostgreSQL extension that a contract declares in `namespace unbound` may be in any schema on the connection's search path. Prisma creates it without naming a schema and never moves it. If it is in a schema reserved for Prisma's own tables, `prisma` or `prisma_contract`, verification fails and advises declaring it in a named schema. Without a namespace, a declaration means `public`.
- [ADR 324: Generated files import from the module the facade names](../../architecture%20docs/adrs/ADR%20324%20-%20Generated%20files%20import%20from%20the%20module%20the%20facade%20names.md) (Data contract): The config names the module from which `contract.d.ts` imports its types, and the one for migration files. The facade's `defineConfig` sets both, also in a facade from another author. If a name is missing, the command stops and writes nothing. Nothing is read from `package.json` or a list of packages. Each target, adapter and extension states an importable module for its types.
- [ADR 331: Stored files carry a format version, and a reader refuses one it does not know](../../architecture%20docs/adrs/ADR%20331%20-%20Stored%20files%20carry%20a%20format%20version%2C%20and%20a%20reader%20refuses%20one%20it%20does%20not%20know.md) (Versions and support): Contracts, snapshots, migrations and refs carry a `formatVersion`. Every Prisma 8 release from `8.0.0` on reads what earlier ones wrote. A release refuses a newer version and unknown fields, except in named open places, so even a new optional field needs a new version, except in what only a family or target below GA writes. It writes the oldest version that holds the data. Operations that pre-releases wrote stay readable in all of Prisma 8.
- [ADR 332: A hash covers what a contract means, by rules that do not change within a major](../../architecture%20docs/adrs/ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md) (Data contract): Each hash covers one section of the contract: the storage hash `storage`, the profile hash `requiredCapabilities`, the execution hash `execution`. Target, family and format version are in none. The rules for computing them don't change within a major version, also for families and targets built elsewhere. A mistake in them waits for the next major version.
- [ADR 333: The runtime's contract signature check only warns](../../architecture%20docs/adrs/ADR%20333%20-%20The%20runtime%27s%20contract%20signature%20check%20only%20warns.md) (Runtime and middleware): When a client first uses the database, it compares the contract with the database's contract signature. A missing, different or unreadable signature never stops the application: it logs one warning, and the query runs. Only a connection error fails the call, and the next call checks again. There is no strict mode. To stop a deploy, run `prisma db verify` in it.
- [ADR 335: A contract lists the capabilities it requires](../../architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md) (Data contract): The author of a SQL contract lists every capability it requires, from lists such as `postgres17` and `postgresDriver`. Nothing is added, and there is no default. `db sign` and the migration commands refuse a database that lacks one. The client checks only its connection, and warns. A feature whose capability isn't listed is unavailable. A published list doesn't change within a major version.

**Pages that aren't binding**

- [ActiveRecord (Ruby on Rails)](../../architecture%20docs/research/migrations/active-record.md): How do migrations work in Rails Active Record? Its concepts, terms and commands: files ordered by timestamp, the table `schema_migrations`, the schema dump, and what this makes easy or hard.
- [Atlas](../../architecture%20docs/research/migrations/atlas.md): How does Atlas manage database schemas? Its concepts, terms and commands: desired and current state, declarative and versioned migrations, the dev database, the integrity file `atlas.sum`, and what this makes easy or hard.
- [Established Conventions in Migration Systems](../../architecture%20docs/research/migrations/established-conventions.md): What do Rails, Liquibase, Django, Sqitch, Atlas and Prisma 5/6 call the parts of a migration system, where do they differ, and which of these terms and commands suit Prisma 8? A verdict for each concept, with reasons, from before the migration commands were settled.
- [`prisma db init` and `prisma db update`](../../commands/SUMMARY.md): What `db init` and `db update` do, how they differ, which flags they share, and how `db update` reacts if the database already matches the contract, lacks something or conflicts with it. Also how to call both from code. It lacks that both move the `db` ref, and the flags for this.
- [Migration user journeys](../../reference/migration-user-journeys.md): Which commands does a user run, in which order, to start a project, change the contract, plan and review a migration, deploy it, promote a data change, adopt an existing database, or go back to an earlier contract? Each with the user's question and the tests that cover it.

<!-- recall:end -->
