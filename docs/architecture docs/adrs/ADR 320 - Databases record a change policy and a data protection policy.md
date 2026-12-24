# ADR 320 — Databases record a change policy and a data protection policy

**Amended by** [ADR 332](ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md): `prisma db sign --force` signs a database whose change policy does not permit `reconcile`. It overrides only that refusal, changes no policy, and is offered by no error or advice.

**Status:** Accepted
**Date:** 2026-10-30
**Amended by:** [ADR 334 — A person changes the policies a ref declares, by hand or with `migration ref policy`](ADR%20334%20-%20A%20person%20changes%20the%20policies%20a%20ref%20declares%20by%20hand%20or%20with%20migration%20ref%20policy.md)

## Example

A team wants its production database to change only through reviewed migrations. It says so in production's ref file:

```json
// migrations/app/refs/production.json
{
  "formatVersion": 1,
  "hash": "4b1c…e09a",
  "invariants": [],
  "policies": { "change": ["migrate"] }
}
```

The database does not yet record that rule, so a deploy to the ref stops before it changes anything:

```text
$ prisma db migrate --to production --db $PROD
✘ [MIGRATION.POLICY_MISMATCH] The ref's policies differ from the database's
  why: production declares change: migrate; the database has change: migrate, reconcile.
→ Nothing runs while production declares policies that differ from the database's. Report the difference to whoever owns the database.
```

Whoever owns production applies the rule with explicit consent, and from then on the database itself refuses `db update`:

```text
$ prisma db migrate --to production --permit-policy-change --db $PROD
✔ Policies updated: change: migrate

$ prisma db update --db $PROD
✘ [MIGRATION.CHANGE_POLICY_FORBIDS] This database's change policy permits only migrations
  why: The database records change: migrate, so db update may not move it.
→ Author a migration with prisma migration plan, then apply it with prisma db migrate --db <url>.
```

## Decision

Every database records two policies about itself, and every command that changes a database obeys them:

- a **change policy**: whether the database may be moved by walking the migration graph, by reconciling it directly to a contract, or by both;
- a **data protection policy**: whether a change may lose data, and whether it may widen who can read or write rows.

The database records them in a table of its own (on MongoDB, a collection). A ref declares the policies its database should have. A command given a ref refuses to run when the two disagree, and changes the database's policies only when told it may.

## The two policies

Prisma 8 has two ways to move a database to a new contract:

- **`migrate`** walks the migration graph: it runs, in order, the reviewed migrations committed in `migrations/` that lead from the database's current contract to the target. `db migrate` and a Composer deploy do this.
- **`reconcile`** plans the operations that make the live database satisfy a contract, runs them, and then signs the database, which records that contract as the one the database is at. `db update` does this, and so does `db init`, which runs only the operations that add to the schema. `db sign` is the signing step on its own.

The **change policy** is the set of these strategies the database permits. Production usually permits only `migrate`: every change to it is a migration someone reviewed, and its migration history is kept. A development or staging database usually permits both.

The **data protection policy** has two settings, each with three levels:

| Setting | Levels |
|---|---|
| `dataLoss` | `data-loss-forbidden`, `data-loss-with-consent`, `data-loss-permitted` |
| `accessWidening` | `access-widening-forbidden`, `access-widening-with-consent`, `access-widening-permitted` |

An operation loses data when it drops a table or column, or changes a column's type in a way that loses values; these are the operations whose class is `destructive`. An operation widens access when it changes who can read or write a model's rows, such as dropping a row-level-security policy. Each target decides which operations widen access from their structure, never from their label. A recorded migration's operations are read back from `ops.json`, so the target recognises them there: on Postgres, disabling row-level security and dropping a policy, each recognised by the object it acts on and the operation id its factory builds. The form of those ids is therefore part of the recorded format: changing it would stop migrations recorded earlier from being recognised. A dropped policy is not an access change when a policy the same migration creates, under the same name or generated-name prefix, is still there when the migration ends. Creating a policy and renaming a policy to its old name followed by `.rename` have the same id and target, so the target reads the operation's recorded class too, `additive` for the create and `widening` for the rename; those classes are part of the recorded format as well. Disabling row-level security and dropping a policy are recognised without their class, because releases up to 8.0.0-rc.16 recorded them as `destructive`. The setting is called `accessWidening`, but under `forbidden` it refuses every such operation, including a dropped policy, which may narrow access or widen it: nothing can tell which from the operation alone. What a raw SQL operation or a data transform does is not read. Such an operation loses data only if its recorded class is `destructive`, and it is never counted as changing access.

The two policies are separate because they answer separate questions, and every combination occurs:

| | Data must be kept | Data is disposable |
|---|---|---|
| **`migrate` only** | Production | A staging database refilled from fixtures |
| **`migrate` and `reconcile`** | A shared development database | A local or test database |

A database that records no policy takes the defaults: `change: ["migrate", "reconcile"]`, and `with-consent` for both data settings. `db update` then asks before it loses data, and `db migrate` runs a lossy migration, whose planned losses the user consented to when planning (a loss written by hand never was; see Consequences). A database without policies therefore behaves exactly as one that never had them.

## Where the policies live

**The database records the policies in force.** They are the database's policies, so they govern every contract space a command moves. They are stored in the same shape as a ref's `policies`:

| Target | Where the policies are stored |
| --- | --- |
| PostgreSQL | The one row of `prisma.config`, in its `policies` column ([ADR 021](ADR%20021%20-%20Contract%20Signature%20Storage.md)) |
| SQLite, MySQL, MariaDB | The one row of `prisma_config`, in its `policies` column |
| MongoDB | The one document of the collection `prisma_config`, in its `policies` field |

The signature, the record each database keeps of the contract each space is at, is a row per space, so it is the wrong place for something that describes the whole database; every target keeps the policies in its config table or collection, as the table above shows. An extension space's signature never carries the policies. A setting the database does not record takes its default.

**A ref declares the policies its database should have.** A ref is a named pointer at a contract, kept in the repository at `migrations/<space>/refs/<name>.json`. Every key in `policies` is optional, and a ref declares nothing about a key it leaves out. Only a person editing the file changes it; every command that rewrites a ref keeps the fields it does not change.

Both copies exist for different readers. A command connected to a database must know the database's rules without a checkout of the repository, just as the signature records the contract hash so the database can describe itself ([ADR 021](ADR%20021%20-%20Contract%20Signature%20Storage.md)). A plan made offline against a ref must know the rules of the database that ref describes. The ref is the desired state and the signature the actual state, the same split the migration model uses for contracts.

**Nothing is written to the migration ledger.** The ledger records applied migrations ([ADR 228](ADR%20228%20-%20Migration%20apply%20ledger%20is%20a%20per-migration%20journal.md)), and a policy change is not one. The ref file's history in version control records what was declared and when.

## How a database's policies change

A command given a ref (`db migrate --to <ref>`, `db update --to <ref>`, a Composer deploy with a target ref) compares each setting the ref declares with the database's before it runs anything:

- **They agree:** the command runs under the database's policies.
- **They differ:** the command fails with `MIGRATION.POLICY_MISMATCH`.
- **They differ and the command was given `--permit-policy-change`** (control API: `permitPolicyChange`): the run is checked against the ref's policies, runs, and writes them into the database when it succeeds. If the policies are the only difference, it writes the policies and nothing else.

A command given no ref, or a ref that declares nothing, never changes a policy. A ref that declares nothing is accepted with `--permit-policy-change` and changes nothing. Given `--permit-policy-change` without a ref, the command fails with `CLI.INVALID_ARGUMENTS` before it connects, because there is nothing it could write.

The consent is explicit because a command that enforced a policy and also rewrote it from whatever ref it was handed would override the policy it enforces: an agent with an edited ref, or a branch deploying to a shared database, would loosen it without anyone deciding to. The consent is a flag on the deploy, not a separate command, because a CI/CD pipeline can only deploy what is committed: a reviewed change to the ref and the migration it allows ship in the same deploy.

A Composer deploy never gives that consent: Composer leaves every policy change to a person. It hands the ORM the ref, policies included, so a deploy to a ref whose policies differ from the database's fails with `MIGRATION.POLICY_MISMATCH`, runs no migration and changes no policy. A ref that stops declaring a setting is not a difference: the setting is no longer compared, and the database keeps the value it records. Whoever administers the database then runs `db migrate --to <ref> --permit-policy-change` against it, from the commit being deployed, because that run also applies every migration pending up to the ref; the next deploy proceeds. That run is checked against the ref's new policies, so a pending migration they forbid refuses it and nothing is recorded until that migration is replaced; and a ref whose change policy lacks `migrate` is applied with `db update --to <ref> --permit-policy-change` instead, after which Composer cannot deploy that database at all, since every Composer deploy runs `db migrate`.

No error or advice offers the flag unless the user gave it in the command being repeated. Advice that repeats the user's command, or names the command the ref's policy permits, repeats the flag the user gave, and never adds it. An agent that has run out of ideas acts on whatever an error offers it, and an error that offered `--permit-policy-change` would have that agent loosen production's policy to get its deploy through. The flag is documented in the command's help and in the `prisma-8` skill.

The policies are written when the run succeeds, so a failed deploy never leaves a database with a loosened policy and none of the change that needed it. On Postgres, SQLite and MySQL the write is part of the run's transaction. MongoDB has no transaction around a run, so it writes the policies after the last migration and the application space's contract signature. When it then finds that another command moved that signature, it fails with `MIGRATION.CONCURRENT_CHANGE`, and the policies it wrote stay.

Another process may change the policies while a command runs. The runner therefore compares the policies the command checked with those the database records before it applies the first space, while it holds its lock, as it already does for the contract hash. MongoDB has no lock: it compares them before the first space, writes new policies only while its config still records the checked ones, with a compare-and-swap on the config document, and after each write reads the other record again: a run that wrote a signature reads the policies, and a run that wrote policies reads the application signature ([ADR 190](ADR%20190%20-%20CAS-based%20concurrency%20and%20migration%20state%20storage%20for%20MongoDB.md)). A change another process made after the check is never overridden. When the two cross, at least one command fails with `MIGRATION.CONCURRENT_CHANGE`; the records already written stand, since the operations have run, so on MongoDB a concurrent change is reported rather than prevented.

## What each command enforces

| Command | Change policy | Data protection |
|---|---|---|
| `db migrate`, a Composer deploy | Needs `migrate` | Under `forbidden`, refuses a run containing a migration that loses data or widens access. Under `with-consent` and `permitted`, runs it. |
| `db update` | Needs `reconcile` | Under `forbidden`, refuses the change even with `--delete` or `--allow`. Under `with-consent`, asks. Under `permitted`, does not ask. |
| `db init` | Needs `reconcile` | Not checked: it runs only additive operations, which lose no data and, as defined above, do not change access. If a created policy is ever counted as widening access, this row must change. |
| `db sign` | Needs `reconcile` | Not applicable: it changes no schema |
| `migration plan --to <ref>` | Not applicable | Refuses to write a plan the ref's declared settings forbid |

A refusal by the change policy is `MIGRATION.CHANGE_POLICY_FORBIDS`; one by the data protection policy is `MIGRATION.DATA_PROTECTION_FORBIDS`. `db sign` is governed because it rewrites the contract signature to whatever contract the database satisfies, which is the move that takes a database off its migration graph. `db init` is governed because it is a reconcile: it changes the schema without a migration and signs the database with the new contract. A database that records no policies takes the defaults, so adopting an existing database with `db sign` and creating one with `db init` are not refused. On PostgreSQL the policies are in `prisma.config`, and on SQLite, MySQL, MariaDB and MongoDB in `prisma_config`, which is read whatever the signatures hold: deleting the application space's signature does not loosen the database's policies, and `db init` or `db sign` on such a database still needs `reconcile`.

When a database's signature names a contract that is not in the migration graph, the error and the `migration status` warning advise only one of the two ways to move it ([ADR 307](ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)): `db update`, or authoring migrations that bring the database back onto the graph. The change policy the database records decides which, when it names one way. A record that names both may only be the default, because recording any setting of a ref's policies fills in the others, so then the one the command's ref declares decides, `db update` where it permits `reconcile`. When neither says, the advice follows what changed the database last, by its ledger: `db update` after a `db update` or `db init`, and migrations after a migration or when the ledger is empty or cannot be read. This is advice, not a refusal: `db update` still runs on such a database. The rule serves one case badly: production with no declared policy, after a single `db update` by hand, is offered the preview of another. Advising migrations whenever the ledger names any migration was not chosen, because a development database that ever ran `db migrate` would always get the longer way. When the database applied a migration this checkout lacks, getting that migration back, usually by merging the branch that has it, comes first whatever the policy.

## Consequences

- A ref file may carry `policies`, and every command that writes a ref keeps the fields it did not change ([ADR 218](ADR%20218%20-%20Refs%20with%20paired%20contract%20snapshots%20and%20universal%20graph-node%20invariant.md)).
- The framework owns the policies' stored form: its key, its parser, the comparison and the defaults. Targets write the value the framework gives them.
- Commands read the policies through one read of the database's configuration (`readDatabaseConfig` on the family instance), which returns one record for the whole database; each target fills it from where it stores the policies. No command takes the policies from a signature read, and on PostgreSQL a signature read does not touch `prisma.config`, so a command that does not use the policies, such as `db verify`, needs no access to it. A later per-database setting is another field of that record.
- Policies that cannot be parsed fail with `CONTRACT.DATABASE_POLICIES_CORRUPT`, and a `prisma.config` table the role may not read fails with `CONTRACT.DATABASE_POLICIES_READ_FAILED`; both name where the policies are recorded.
- MongoDB's guarded write of the policies is built from the framework's key and value lists, so it accepts exactly the stored values the framework would read as the checked policies.
- [ADR 287](ADR%20287%20-%20Prisma%208%20has%20no%20db%20push%20to%20production.md)'s rule that production changes only through migrations becomes something a database states about itself and the tools enforce.
- A refusal happens before the first operation on the user's schema runs. The command has by then brought Prisma's own tables up to date, which is the one thing a refused command may change; the policies are read from those tables, so that step comes first ([ADR 339](ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md)). A refusal cannot be answered: under `forbidden`, `--delete` and `--allow` do not permit the change. Only a statement that says the change loses nothing changes the outcome: `--rename`, and in `migration plan` `--convert`. A migration that copies the data elsewhere and then drops the original still drops it, and is still refused; dropping data from such a database takes a change to its policy first.
- Under `data-loss-with-consent` a migration that loses data runs. For the losses a migration `migration plan` wrote, the user consented when planning, since `migration plan` writes one only after the user consents, with `--delete` or at its prompt; that consent is only as good as the review the migration then had. A loss written by hand, in a migration from `migration new` or added to a planned migration's `migration.ts`, was never consented to, and one written and applied from a local checkout was never reviewed. Only `data-loss-forbidden` stops either.
- The policies stop mistakes, not deliberate workarounds. Anyone who can write the tables that record them, or who passes `--permit-policy-change` with an edited ref, can change them.
- Control policy ([ADR 224](ADR%20224%20-%20Control%20Policy%20—%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md)) is a different concept: it says whether Prisma may write a given database object.
- The names leave room for other kinds of change control later, such as which operation classes may run, or which running application versions must stay compatible during a change.

## Alternatives considered

- **Better error and documentation text only.** Rejected. A rule that exists only as prose is one an agent short of ideas will walk past. An agent that believed `db update` was only for local databases proposed resetting a shared development database whose data mattered; the text it read was wrong, and nothing in the tools contradicted it.
- **A single "protected" flag.** Rejected. It cannot describe a database whose data must be kept but which may be reconciled, such as a shared development database.
- **The contract signature names its ref, and the ref holds the rules**, as Rails records an environment name. Rejected: the database could not be read without the repository.
- **A deploy always applies its ref's policies.** Rejected: the command would override the policy it enforces.
- **A deploy that runs despite a mismatch and reports it as pending.** Rejected: the ref would stop describing its database, and plans made against it could be refused when applied.
- **Writing the new policies before the migrations run.** Rejected: on MongoDB a failed deploy would leave a loosened policy behind.
- **A ledger row for every policy change.** Rejected: the ledger holds applied migrations, its row shape has no upgrade path, and the ref file's history already records what was declared.
- **A separate `db policy set` command.** Rejected: a pipeline can only deploy, and a second way to change a policy is a second way around review.
- **The policies in the application space's signature, under `meta`**, as first built. Replaced on every target before `8.0.0`, and the signature no longer has a `meta`: a record that belongs to one space was the wrong place for the database's policies, and the tables could not be split after `8.0.0` ([ADR 339](ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md)).
