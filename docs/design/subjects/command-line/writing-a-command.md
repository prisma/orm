---
type: Subject Page
title: "Writing a command"
description: "The rules for whoever adds a command to Prisma ORM or changes one: names and flags, questions and consent, the report for people, data for programs, exit codes, the config and the packages that it names, interruption, and commands that are removed. For example: a new question needs a flag in the same change. What a user can expect from the output belongs to \"What a script can rely on\"."
x-presents: [POS-34459]
x-belongs-to: /design/subjects/command-line.md
---

# Writing a command

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Command line](../command-line.md). <!-- recall -->

A new command of Prisma ORM has to do its whole work with nobody there, because agents and scripts run it as well as people[^POS-70429] ([Command line](../command-line.md)). And it has to behave and look like the other commands.[^POS-430502] Most rules on this page follow from these two duties.

[^POS-70429]: **POS-70429.** Every command must work completely without a person, and serve one who is there all the same. *Scope:* Every command of Prisma ORM. Developers, scripts and agents use the same commands. *Explained in:* [Command line](../command-line.md), [Command line: Command line](../command-line.md#command-line)
[^POS-430502]: **POS-430502.** A new command must behave and look like the other commands of Prisma ORM. *Scope:* Every command that is added or changed: its name and flags, its questions, its report and its data.

You define a command as an object that declares what the command needs and gives, with a function that does the work.[^POS-853380] This is `migration list`, shortened:

[^POS-853380]: **POS-853380.** Whoever adds a command must define it as an object that declares what the command needs and gives, with a function that does the work. *Scope:* Every command of Prisma ORM, with `defineOrmCommand`.

```ts
export const migrationListCommand = defineOrmCommand({
  help: {
    summary: 'List on-disk migrations per contract space',
    examples: ['migration list', 'migration list --space app'],
  },
  outputSchema: outputSchemaSpecifier('migration list'), // the published form of the result
  args: {
    flags: {
      space: flag.string({ brief: 'Narrow output to a single contract space', placeholder: 'id' }),
    },
  },
  needs: { config: ormConfigSection },
  handler: async (args, ctx) => {
    const listed = await readMigrations(ctx.config, args.flags.space);
    if (!listed.ok) return notOk(normalizeError(listed.failure));
    return ok(
      ctx.present(
        { data: listed.value, diagnostics: [] },
        {
          json: () => listed.value, // the result for --json
          stdout: () => dataLinesOf(listed.value), // the data lines
          human: () => reportOf(listed.value), // the report
          next: () => [], // the next steps
        },
      ),
    );
  },
});
```

`readMigrations`, `dataLinesOf` and `reportOf` stand for code that is left out here. The command prints nothing itself. It returns its result in these forms, and the shared part of all commands writes the ones that are asked for.[^POS-472313] Findings and warnings go into `diagnostics`.[^POS-38347] When your command is finished, add it under its name to `createOrmCommands` in `packages/1-framework/3-tooling/cli/src/orm/family.ts`, the set of all commands.[^POS-396899]

[^POS-472313]: **POS-472313.** A command must print nothing itself, but return its result in the forms that the shared part of all commands writes. *Scope:* Every command. The forms are the JSON document, the data lines, the report and the next steps, and the shared part writes those that are asked for.
[^POS-38347]: **POS-38347.** In JSON, findings and warnings must stand in the list `diagnostics`, each with a code. *Scope:* Every command with `--json`. A command whose job is a check reports there what it has found, and other commands their warnings and notes, such as `migration status`. If a command fails, the single mistakes can stand there beside the `error`: those in the source for `contract emit`, and the differences for `db sign` if it leaves a contract space unsigned. *Explained in:* [Glossary](../../glossary.md#finding), [Command line](../command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem), [What a script can rely on](what-a-script-can-rely-on.md#with---json-every-command-prints-one-document-of-the-same-form), [Errors](../errors.md#db-verify-reports-a-finding-if-the-database-doesnt-satisfy-the-contract), [Writing an error or a warning](../errors/writing-errors.md#a-check-returns-the-problems-that-it-finds-and-doesnt-throw-them)
[^POS-396899]: **POS-396899.** Whoever adds a command must add it under its name to `createOrmCommands`, the set of all commands. *Scope:* Every command. The set is in `packages/1-framework/3-tooling/cli/src/orm/family.ts`.

## All commands ask their questions through one shared prompt

The shared prompt decides whether somebody can answer, and what happens if not. Don't let your command find out by itself whether it runs in a terminal. So all commands behave alike here.[^POS-76087]

[^POS-76087]: **POS-76087.** A command must ask only through the part that all commands share, and must not find out by itself whether it runs in a terminal. *Scope:* Every command. The shared part decides whether somebody can answer, and what happens if not.

Add a question and its flag in the same change. If the answer has a sensible default, declare it in the question, and `--yes` accepts it.[^POS-34459][^POS-89215] If the command fails because an input is missing, the error lists the missing flags in `meta.missingFlags`.[^POS-34231]

[^POS-34459]: **POS-34459.** Every question of a command must also have a flag that answers it, added in the same change. *Scope:* Every command, because a script and an agent can't answer a question. *Explained in:* [Command line](../command-line.md#every-question-that-a-command-asks-has-a-flag)
[^POS-89215]: **POS-89215.** `--yes` must accept the default of each question that has one, and answer no other question. *Scope:* Every command. If a question without a default is still open, the command fails with `--yes`, even in a terminal. A question about consent has no default. When `orm init` asks whether to keep a Prisma 7 schema, `--yes` counts as "no". *Explained in:* [Command line](../command-line.md#every-question-that-a-command-asks-has-a-flag), [What a script can rely on](what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)
[^POS-34231]: **POS-34231.** If an input is missing and nobody can answer, `meta` of the error must name it: flags in `missingFlags`, questions about a loss or a change of access in `unanswered`, and the name for `--confirm` in `consentToken`. *Scope:* Every command that stops because it can't ask. *Explained in:* [Command line: `--yes` never consents to a loss of data](../command-line.md#--yes-never-consents-to-a-loss-of-data), [Command line: With `--json`, a command prints one document with a published schema](../command-line.md#with---json-a-command-prints-one-document-with-a-published-schema), [What a script can rely on](what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)

Many commands need no questions at all, such as `contract emit`, `db verify`, `db migrate` and `migration check`.

## A command normally asks before it loses data or removes row-level security

Consent always names exactly what is lost or replaced, in the question or in the flag[^POS-56725] [^POS-60019], and is never a general "yes"[^POS-71024] ([Command line](../command-line.md#--yes-never-consents-to-a-loss-of-data) explains why). There are three cases in which a command doesn't ask:

[^POS-56725]: **POS-56725.** Consent to a loss of data must be consent to exactly this loss, which the question or the flag names. *Scope:* `db update` and `migration plan`. With the name of a namespace that the contract no longer has, `--delete` covers all its models, but not a table there that no contract describes. A program that calls the control client can accept every loss in advance. *Explained in:* [Principles](../../principles.md#database-tools-must-be-safe-to-delegate-to-an-agent), [Command line](../command-line.md#--yes-never-consents-to-a-loss-of-data), [What a script can rely on](what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags), [Planning a migration: `--rename` and `--delete` answer the questions of `migration plan` beforehand](../migrations/planning.md#--rename-and---delete-answer-the-questions-of-migration-plan-beforehand), [Planning a migration: `--convert` and `--backfill` leave a place for your own code](../migrations/planning.md#--convert-and---backfill-leave-a-place-for-your-own-code)
[^POS-60019]: **POS-60019.** A question about consent must say what would be lost or replaced, and a command that can't say it must fail and not ask. *Scope:* Every such question: item by item, or in clear words, such as "this will overwrite all generated files". *Explained in:* [Command line](../command-line.md#--yes-never-consents-to-a-loss-of-data)
[^POS-71024]: **POS-71024.** No command may have a flag that consents to whatever may be at stake, such as a `--force`. *Scope:* Every command. `db sign` has a flag `--force`, but it consents to no loss. The control client can be told in advance to accept every loss. *Explained in:* [Command line](../command-line.md#--yes-never-consents-to-a-loss-of-data), [Planning a migration](../migrations/planning.md#--rename-and---delete-answer-the-questions-of-migration-plan-beforehand)

- **The loss is in a migration.** `db migrate` runs it without a question[^POS-69727], because the place to approve it is the review of the migration.
- **The removal of row-level security goes into a migration.** `migration plan` asks about a loss of data[^POS-70927], but not about this removal, because the migration can be reviewed before it runs.[^POS-77925]
- **The policy of the database has decided.** `db update` asks only under the level `with-consent`[^POS-10944], which is the default. Under `permitted` it doesn't ask[^POS-18522], and under `forbidden` it refuses[^POS-79931] ([The change policy and the data protection policy](../migrations/policies.md)).

[^POS-69727]: **POS-69727.** Under the levels `with-consent` and `permitted`, `db migrate` runs a migration with operations that the setting covers, without a question. *Scope:* The settings `dataLoss` and `accessWidening`, on every target, also for a loss that somebody wrote into the migration by hand, and for a change of access, about which `migration plan` doesn't ask. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-70927]: **POS-70927.** `migration plan` must have the user's consent to each operation that loses data before it writes a migration. *Scope:* The application's contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete`. The command doesn't ask about operations that `accessWidening` covers, because the migration can be reviewed before it runs. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)
[^POS-77925]: **POS-77925.** `migration plan` must not take `--allow`, because the migration that it writes can be reviewed before it runs. *Scope:* `migration plan`. `db update` takes the flag. *Explained in:* [What a script can rely on](what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags), [The change policy and the data protection policy](../migrations/policies.md#by-default-db-migrate-drops-a-table-without-asking)
[^POS-10944]: **POS-10944.** Under the level `with-consent`, `db update` must have the user's consent to each operation that the setting covers before it runs anything. *Scope:* The settings `dataLoss` and `accessWidening`, in every contract space, on every target. Consent is an answer at the prompt, or a flag such as `--delete` or `--allow`. If no flag gives it and nobody can answer the prompt, the command fails. *Explained in:* [ADR 307](../../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)
[^POS-18522]: **POS-18522.** `migration plan` and `db update` must ask about each thing that would be lost and for which no flag has answered. *Scope:* Every run of `migration plan`, and of `db update` on a database with the level `with-consent` for `dataLoss`, which is the default. There is a question for each model or variant, each field, also of a value object, each enum value, and each thing in the database that no model describes. The models of a namespace that the contract no longer has can be answered together. Under the level `permitted`, `db update` doesn't ask, and under `forbidden` it refuses. A dry run asks nothing, and only lists the questions. *Explained in:* [Command line](../command-line.md#--yes-never-consents-to-a-loss-of-data), [What a script can rely on](what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)
[^POS-79931]: **POS-79931.** Under the level `forbidden`, `db update` must refuse an operation that the setting covers, even with `--delete` or `--allow`, and `db migrate` must refuse a run that contains a migration with one. *Scope:* The settings `dataLoss` and `accessWidening`, in every contract space, on every target. The error is `MIGRATION.DATA_PROTECTION_FORBIDS`. The level of the database counts, or with `--permit-policy-change` the one that the ref declares, if it declares one. A migration that copies the data elsewhere before it drops the original is refused, too: only `--rename`, or `--convert` in `migration plan`, avoids the loss. Raw SQL and a data transform count as a loss only if their recorded class is `destructive`, and never for `accessWidening`. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

A command whose plan can lose several things asks about each of them, even if it is only one this time.[^POS-18522] A command that can replace only one thing asks for its name[^POS-26728]:

[^POS-26728]: **POS-26728.** A command with a single thing at stake must have the user type its name, or take the name with `--confirm`. *Scope:* Such as `orm init`, if files of the project would be replaced, and `contract infer`, unless the file is unchanged since `orm init`. Where the plan of a command may lose several things, as in `migration plan` and `db update`, each has a question and a flag of its own. `db sign` replaces a signature without asking, because it checks the schema first (POS-56644). `contract print --output`, and `orm init` for `.env.example`, only warn. *Explained in:* [Command line](../command-line.md#--yes-never-consents-to-a-loss-of-data), [What a script can rely on](what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)

- **Several.** The plan of the command may lose several fields or models, or remove row-level security from several models. The command asks about each before it writes or runs anything.[^POS-18522][^POS-10944][^POS-70927] It allows the answers that fit: `--delete` accepts the loss, `--rename` or `--convert` keeps the data[^POS-709113], and `--allow` accepts the removal of row-level security.[^POS-21214] Each flag names what it is about.[^POS-56725] In a terminal, the question has named it already, so the user only types the answer.
- **Only one.** The user types its name, or passes it with `--confirm`.[^POS-26728] If the command could ask, this flag counts only together with `--no-interactive` or `--yes`.[^POS-97730]

[^POS-709113]: **POS-709113.** A team can keep the data of a field or a model whose name it has changed by answering `rename` or passing `--rename` with the old and the new name. *Scope:* `db update` and `migration plan`, as in `--rename User.nickname:User.handle`. If the contract no longer has a namespace, `--rename` with its name covers its models. On MySQL and MariaDB, both commands refuse it. *Explained in:* [Command line](../command-line.md#--yes-never-consents-to-a-loss-of-data), [What a script can rely on](what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)
[^POS-21214]: **POS-21214.** Each `--allow` must consent to a single operation that the setting `accessWidening` covers, on the model that it names. *Scope:* `db update`, the only command that takes this flag. If two such operations concern one model, the flag is needed twice. *Explained in:* [Command line](../command-line.md#--yes-never-consents-to-a-loss-of-data), [What a script can rely on](what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags), [The change policy and the data protection policy](../migrations/policies.md#by-default-db-migrate-drops-a-table-without-asking)
[^POS-97730]: **POS-97730.** `--confirm` must count only if the command can't ask, or together with `--yes`. *Scope:* Every command with a single thing at stake. Otherwise it asks all the same, so a script that is started from a terminal passes `--no-interactive` or `--yes` with it. *Explained in:* [Command line](../command-line.md#--yes-never-consents-to-a-loss-of-data), [What a script can rely on](what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)

An answer can also name a whole namespace in the first case, if the contract no longer has it: `--delete` or `--rename` with its name covers its models.[^POS-18522][^POS-709113] The names there are those of the contract, because the user has written these. If the command doesn't know the contract from before the change, or no model describes the data, it uses the names in the database.[^POS-35674]

[^POS-35674]: **POS-35674.** Questions about a loss, and the flags that answer them, must use the names of the contract and not those of the database. *Scope:* `db update` and `migration plan`. If the command doesn't know the contract from before the change, or no model describes the data, it uses the names in the database. *Explained in:* [Glossary](../../glossary.md#statement-migration), [Command line](../command-line.md#--yes-never-consents-to-a-loss-of-data)

No flag consents to every loss at once, such as a `--force`.[^POS-71024] `db sign` has a flag of this name, but it consents to no loss. It signs a database although its [change policy](../migrations/policies.md) permits only migrations, and still checks the schema first.[^POS-74780]

[^POS-74780]: **POS-74780.** `db sign --force` signs a database whose change policy permits only migrations, and must override nothing else: it still checks that the database matches the contract, and changes no schema and no policy. *Scope:* Every target. *Explained in:* [ADR 320](../../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md)

A question about consent has to meet three conditions:

- **It says what will be lost,** item by item, or in clear words, such as "this will overwrite all generated files". A command that can't say this reports an error instead of asking.[^POS-60019]
- **A name that the user types belongs to exactly this thing,** as far as the call allows. When `orm init` is run in a project again, this is the name of the folder. The name of the product or the kind of database doesn't, because the same answer would then permit a loss in every project.[^POS-66637]
- **One `--confirm` answers one question.** A command that asks twice needs two.[^POS-82959]

[^POS-66637]: **POS-66637.** A name that the user types to consent must belong to exactly the thing that is at stake, as far as the call allows. *Scope:* Every command with a single thing at stake. The name of the project's folder does, for a new `orm init`. The name of the product or the kind of database doesn't, because the same answer would then permit a loss in every project. If the command can't find such a name, it fails and doesn't ask. *Explained in:* [Command line](../command-line.md#--yes-never-consents-to-a-loss-of-data)
[^POS-82959]: **POS-82959.** One `--confirm` must answer only one question. *Scope:* Every command that takes this flag.

**Overwriting or removing the generated files of a project needs consent as well,** as when `orm init` is run again, and so does replacing the contract source, as in `contract infer`.[^POS-70798] In these cases, the commands don't ask:

[^POS-70798]: **POS-70798.** A command must have the user's consent before it replaces or removes the contract source of a project or a file that `orm init` has generated. *Scope:* Every command, with these exceptions: `contract infer` replaces a contract source that is unchanged since `orm init` (POS-11215), `contract print --output` replaces the file that the user has named, unless it is the contract source, the config or an emitted file, which it refuses (POS-39393), and `orm init` replaces an existing `.env.example`. The last two warn (POS-90983). `contract emit` writes `contract.json`, `contract.d.ts` and the files of the extensions under `migrations/` without asking, and `contract format` changes the layout of the Prisma schema in its files, because they are made for this. Migrations, refs and snapshots, which other commands write, aren't meant.

- `contract infer` replaces the contract source that `orm init` has written, if it is unchanged.[^POS-11215]
- `contract print --output` replaces the file that the user has named, and `orm init` replaces an existing `.env.example`. Both warn of it.[^POS-90983] `contract print` refuses if the file is the contract source, the config or an emitted file.[^POS-39393]

[^POS-11215]: **POS-11215.** Before `contract infer` replaces a contract source, the user must type the path of the file, or a script must pass it with `--confirm`. *Scope:* Every file at the place to which the command writes, unless it is still unchanged as `orm init` has written it. *Explained in:* [What a script can rely on](what-a-script-can-rely-on.md#if-nobody-can-answer-a-command-stops-and-lists-the-missing-flags)
[^POS-90983]: **POS-90983.** `contract print --output` must warn if it replaces a file, and `orm init` if it replaces `.env.example`. *Scope:* These two commands. They don't ask.
[^POS-39393]: **POS-39393.** `contract print --output` must refuse to write to the contract source, the config or an emitted file. *Scope:* `contract print`. The same applies to a place in a folder of source files, and to a new file that the pattern for the contract source in the config would match.

**`db sign` replaces the signature of a database without asking.** This exception is on purpose.[^POS-56644] It has checked before that the schema satisfies the contract, so the new signature can only say what is true of the database, and the report names the old one.

[^POS-56644]: **POS-56644.** `db sign` may replace the contract signature of a database without asking, and its report must name the old one. *Scope:* `db sign`, because it has checked before that the schema satisfies the contract. If the change policy of the database permits only migrations, it refuses unless `--force` is passed. This is an exception to the rule that something is replaced only with the user's consent. *Explained in:* [Verifying and signing a database](../migrations/verifying.md#db-sign-signs-a-database-only-if-it-satisfies-the-contract)

## A command contains no code for a particular database

What differs between databases belongs in a family or a target. A command imports nothing from a family, a target or the runtime, because the commands belong to the *framework*, which contains nothing that is particular to one database.[^POS-19607] The config names the family and the target, and the command calls what they offer. A package for a database normally has separate entry points for the commands, `/control`, and for the application, `/runtime`. Only `orm init` runs before there is a config, and calls the package that the user has named.[^POS-11368][^POS-35739] [Databases](../databases.md) explains what a family and a target are, [Adding a database](../databases/adding-a-database.md) which part of a target has which task, and [Adding a family of databases](../databases/adding-a-family.md) what a family offers the commands ([ADR 150](../../../architecture%20docs/adrs/ADR%20150%20-%20Family-Agnostic%20CLI%20and%20Pack%20Entry%20Points.md)).

[^POS-19607]: **POS-19607.** The framework must know no database and no query language. *Scope:* All code of the framework, in `packages/1-framework`, which serves every database. Only two lists there name databases or their packages: the one from which `orm init` offers a choice, and the one with the version of each package in a release. The parser for the Prisma Schema Language is there, too, because all families share it (POS-65754). *Explained in:* [Glossary](../../glossary.md#framework-component), [Principles](../../principles.md#thin-core-fat-targets-what-can-be-built-outside-the-core-isnt-built-into-it), [Databases](../databases.md#the-sql-databases-share-one-family-and-mongodb-has-its-own), [Extensions](../extensions.md#extensions), [Packages and layering](../packages-and-layering.md#the-framework-and-the-families-define-interfaces-and-targets-implement-them), [Where the code of Prisma ORM is](../packages-and-layering/where-the-code-stands.md#the-framework-has-four-layers-foundation-core-authoring-and-tooling)
[^POS-11368]: **POS-11368.** The commands must contain no code for a family or a database, and call what the packages in the config bring. *Scope:* Every command. So their code imports nothing from a family, a target or the runtime. `orm init`, which runs before there is a config, calls the facade that the user has named. Only two lists name databases or their packages: the one from which `orm init` offers a choice, and the one with the version of each package in a release. *Explained in:* [Command line: Command line](../command-line.md#command-line), [Command line: The commands contain no code for a particular database](../command-line.md#the-commands-contain-no-code-for-a-particular-database), [Packages and layering](../packages-and-layering.md#new-code-goes-into-the-core-only-if-it-cant-be-built-outside), [Where the code of Prisma ORM is](../packages-and-layering/where-the-code-stands.md#the-framework-has-four-layers-foundation-core-authoring-and-tooling)
[^POS-35739]: **POS-35739.** Each part of a target must have two descriptors in entry points of their own: `/control` for the commands and `/runtime` for queries. *Scope:* Target descriptors, adapters and drivers. *Explained in:* [Glossary](../../glossary.md#plane), [Databases](../databases.md#a-target-consists-of-a-descriptor-an-adapter-and-a-driver), [Adding a database](../databases/adding-a-database.md#you-publish-target-and-facade-as-one-npm-package-or-two), [Packages and layering](../packages-and-layering.md#the-commands-and-the-client-never-import-each-others-code), [Where the code of Prisma ORM is](../packages-and-layering/where-the-code-stands.md#each-part-of-a-target-has-control-and-runtime-entry-points)

**Something that not every family can do is an optional ability,** such as drawing a schema as a tree. A [family](../databases/adding-a-family.md) normally declares it by implementing it.[^POS-22999] The command asks through the [control client](../command-line.md#a-typescript-program-can-call-the-functions-behind-the-commands) whether the ability is there, and never which family it is.[^POS-20470] If it is missing, the error names the ability, because another family can get it at any time. One such ability, storing contracts in the database, depends on the target as well ([ADR 344](../../../architecture%20docs/adrs/ADR%20344%20-%20Storing%20contracts%20in%20the%20database%20is%20a%20family%20capability%20that%20a%20project%20setting%20controls.md), [ADR 207](../../../architecture%20docs/adrs/ADR%20207%20-%20Family-instance%20capability%20views%20for%20the%20framework%20CLI.md)).

[^POS-22999]: **POS-22999.** What makes sense only for some families must be an optional interface, and the commands must ask whether it is there, and never which family they have. *Scope:* Every command, for example `contract infer`. If the interface is missing, the error names what is missing, and not the family. *Explained in:* [Command line](../command-line.md#the-commands-contain-no-code-for-a-particular-database), [Adding a family of databases](../databases/adding-a-family.md#your-family-implements-the-interfaces-that-the-framework-defines)
[^POS-20470]: **POS-20470.** A command must ask through the control client whether a family has an optional ability, and not look for it itself. *Scope:* Every optional ability of a family. The one exception is storing contracts in the database: it depends on the target as well, and some operations look for it without the client.

**A command names the missing extension** if the contract uses one that the config doesn't have.[^POS-13123]

[^POS-13123]: **POS-13123.** If the contract uses an extension that the config doesn't name, the command must say so, and name the extension. *Scope:* Every command that works with a contract and the config.

**If two commands need the same, write a function that both use.** `db verify` compares a database with its contract, and reports to the user what it has found. `db migrate` makes the same comparison at its end.[^POS-49675] In the interface of the family, there is one function for both that only returns the differences, a *primitive*. The function that also reports, an *action*, does what the user has asked for with `db verify`. If `db migrate` called it, one request of the user would be reported as two, for example in a log. So an action is made up of primitives, and never calls another action ([Adding a family of databases](../databases/adding-a-family.md), [ADR 204](../../../architecture%20docs/adrs/ADR%20204%20-%20Domain%20actions%20vs%20composable%20primitives%20in%20the%20control%20plane.md)).[^POS-92381][^POS-40798]

[^POS-49675]: **POS-49675.** `db migrate` must run the checks of each operation before and after it, and compare the schema with the last `to`-contract after the operations. *Scope:* Every migration on every target. An operation whose postchecks all pass beforehand is skipped, and one without a postcheck never is. The schema is compared once for a contract space, after its last migration, and not for the Prisma contract space, because introspection hides its tables. *Explained in:* [ADR 364](../../../architecture%20docs/adrs/ADR%20364%20-%20Prisma%20ORM%20does%20not%20use%20a%20shadow%20database.md)
[^POS-92381]: **POS-92381.** What two commands need must be a function that both use, and not a call of the one by the other. *Scope:* Every command, with one exception: `orm init` emits the contract by running `contract emit` with the project's own `prisma`. A command is one thing that a user wants done, with its own report and its own entry in logs, so a command that called another would look like two. *Explained in:* [The planner and the runner](../migrations/planner-and-runner.md#db-migrate-and-db-verify-compare-a-schema-with-the-same-function)
[^POS-40798]: **POS-40798.** In the interface of a family, an action must use primitives, and never another action. *Scope:* Actions stand for what a user wants, such as verifying a database, and report on it. Primitives only return data. If the action of `db migrate` called that of `db verify`, one request of the user would be reported as two. *Explained in:* [Adding a family of databases](../databases/adding-a-family.md#each-command-gives-the-user-only-one-report)

## Each command defines its output for a pipe and for `--json`

A program that calls your command must never have to read the report.[^POS-72695] So you define two further outputs, of which a run gives one:

[^POS-72695]: **POS-72695.** A script must never have to read the report for people, and should not do so. *Scope:* Every command. What a script needs is in the data lines or the JSON document, and in the exit code. *Explained in:* [What a script can rely on](what-a-script-can-rely-on.md#what-a-script-can-rely-on)

- **Its data lines,** or, if it has none, the reason why. The definition of the command has to state one of the two, under `stdout`.[^POS-22376]
- **Its result for `--json`,** as a type from which the published schema is written.[^POS-79007] The tests compare the real output with it.[^POS-77370] If the result contains something that another command has already, it takes over the name.[^POS-19539]

[^POS-22376]: **POS-22376.** The definition of a command must state its data lines, or the reason why it has none. *Scope:* Every command.
[^POS-79007]: **POS-79007.** The definition of a command must have a type for its result with `--json`, from which the published schema is written. *Scope:* Every command.
[^POS-77370]: **POS-77370.** The tests of a command must compare its real JSON with the published schema. *Scope:* Every command. *Explained in:* [What a script can rely on](what-a-script-can-rely-on.md#with---json-every-command-prints-one-document-of-the-same-form)
[^POS-19539]: **POS-19539.** The same thing must have the same name in the results of all commands. *Scope:* Every `result` in JSON. A contract space is `spaceId`, a migration has `dirName`, `from` and `to`, and a path is named as a path. *Explained in:* [Command line](../command-line.md#with---json-a-command-prints-one-document-with-a-published-schema), [What a script can rely on](what-a-script-can-rely-on.md#with---json-every-command-prints-one-document-of-the-same-form)

Data never goes to standard error, and nothing else to standard output.[^POS-11276] Decoration there would end up in every pipe and file that receives the output. [What a script can rely on](what-a-script-can-rely-on.md) has the rules for the content.

[^POS-11276]: **POS-11276.** A command must write its report for people to standard error, and its data to standard output. *Scope:* Every command. The data are the data lines, or the whole document that a command such as `contract print` prints in their place, or with `--json` the JSON document. If both outputs go to the same terminal, the data lines are left out. Help and the version are data, too, if the user has requested them. Nothing else goes to standard output, and data never goes to standard error. *Explained in:* [Command line](../command-line.md#reports-go-to-standard-error-and-data-to-standard-output)

## A command has its own exit code only if scripts need it

A command may claim a number from `4` to `99` for what it was asked to look for.[^POS-85044] The numbers up to `3` mean the same in all commands, and no command gives them another meaning.[^POS-38231] You declare your number in the definition, under `exitCodes`, and explain it in the help or in the README.[^POS-47716]

[^POS-85044]: **POS-85044.** An exit code from `4` to `99` must mean that the command has done its work and has found a problem that it was to look for. *Scope:* Every command whose job is a check, such as `db verify` and `migration check`. `db sign`, which changes a database and checks it on the way, has no such code. *Explained in:* [Command line](../command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem), [What a script can rely on](what-a-script-can-rely-on.md#exit-code-2-means-failure-and-4-to-99-a-found-problem), [Errors](../errors.md#db-verify-reports-a-finding-if-the-database-doesnt-satisfy-the-contract)
[^POS-38231]: **POS-38231.** Exit codes up to `3` must mean the same in all commands. *Scope:* Every command.
[^POS-47716]: **POS-47716.** A command must declare its exit codes from `4` to `99` in its definition, and explain them in its help or in the README. *Scope:* Every command that has one. *Explained in:* [Command line](../command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem)

- **A command that couldn't do its work exits with `2`,** whatever the reason, apart from a bug (`1`) and a question that the user has declined or cancelled (`3`). A number of its own is only useful if somebody would react to it in another way.[^POS-69851]
- **The number stands for a kind of outcome,** such as "the check has found differences", and not for a single cause. Causes have codes.[^POS-68679]
- **Findings are returned as data, and never thrown as an error.**[^POS-17716] A command that has found something hasn't failed.
- **From `100` on, the numbers belong to the operating system.**[^POS-45566]

[^POS-69851]: **POS-69851.** A command should claim an exit code of its own only for an outcome on which a script would act differently. *Scope:* Exit codes from `4` to `99`, which stand for something that the command was asked to look for and has found. Such a finding never gives `2`. A command that couldn't do its work exits with `2`, a bug in Prisma ORM gives `1`, a question that the user declines or cancels `3`, and a signal `130` or `143`.
[^POS-68679]: **POS-68679.** An exit code from `4` to `99` should stand for a kind of outcome, such as "the check has found differences", and not for a single cause. *Scope:* Every command that has one. Causes have codes.
[^POS-17716]: **POS-17716.** What a command was asked to look for and has found must be reported as a finding, a part of its result, and never as an error. *Scope:* Every command whose job is a check, such as `db verify` and `migration check`. If the command couldn't do its work, for example because it can't reach the database, this is an error. `db sign` is no such command, although it checks the database first: if it leaves a contract space unsigned, it fails with an error. *Explained in:* [Glossary: Finding](../../glossary.md#finding), [Glossary: `db verify`](../../glossary.md#db-verify), [Command line](../command-line.md#the-exit-code-tells-a-failed-command-from-one-that-found-a-problem), [What a script can rely on](what-a-script-can-rely-on.md), [Errors: An error that Prisma ORM finds itself has a code](../errors.md#an-error-that-prisma-orm-finds-itself-has-a-code), [Errors: `db verify` reports a finding if the database doesn't satisfy the contract](../errors.md#db-verify-reports-a-finding-if-the-database-doesnt-satisfy-the-contract), [Writing an error or a warning](../errors/writing-errors.md#a-check-returns-the-problems-that-it-finds-and-doesnt-throw-them)
[^POS-45566]: **POS-45566.** No command may claim an exit code from `100` on, because these belong to the operating system. *Scope:* Every command.

A kind of outcome that appears in many commands can get a number that all share. This breaks the scripts that rely on the old number. For commands that are Generally Available, it is therefore possible only in a new major version, and the release notes have to announce it.[^POS-64520]

[^POS-64520]: **POS-64520.** If an exit code from `4` to `99` gets a meaning that all commands share, every command that used the number for something else must get another one, and the release notes must announce it. *Scope:* Every command. If this changes an exit code of a command that is Generally Available, because it used the number for something else or had another number for the same outcome, it is possible only in a new major version, because scripts rely on the old number.

## Command names begin with the subject, and flags mean the same everywhere

In the name of a command, the subject comes first, and then what is done or shown: `contract emit`, `db sign`, `migration graph`.[^POS-85757] The parts are separated by spaces.[^POS-75732] The first word is short, `db` and not `database`.[^POS-99452] If a subject has something of its own to work on, there is a further word, as in `migration ref set`.

[^POS-85757]: **POS-85757.** The name of a command must begin with its subject, followed by what is done or shown. *Scope:* Every command, such as `contract emit`, `db sign` and `migration graph`. If a subject has something of its own to work on, there is a further word, as in `migration ref set`. Setting up a project belongs to none of these subjects, and is `orm init`. *Explained in:* [Command line](../command-line.md#a-commands-name-begins-with-its-subject-as-in-prisma-contract-emit)
[^POS-75732]: **POS-75732.** The words of a command's name must be separated by spaces, and never by a colon. *Scope:* Every command. *Explained in:* [Command line](../command-line.md#a-commands-name-begins-with-its-subject-as-in-prisma-contract-emit)
[^POS-99452]: **POS-99452.** The first word of a command's name should be short, such as `db` and not `database`. *Scope:* Every group of commands.

- A long flag is written in small letters with hyphens, such as `--dry-run`.[^POS-65589] A flag that switches something on can be switched off with `--no-`, as in `--no-interactive`.[^POS-13456]
- Only flags that are used all the time have a short form: `-v` for `--verbose`, `-q` for `--quiet`, `-y` for `--yes`, `-h` for `--help`, and `-V`.[^POS-17821]
- A number is given without a unit. For a duration, the unit is in the name of the flag, as in `--timeout-ms`.[^POS-55193]
- These flags have the same meaning in all commands: `--json`, `--quiet`, `--verbose`, `--trace`, `--interactive`, `--yes`, `--color` and `--config`, and `--db` in those that connect to a database.[^POS-53389]
- A flag counts more than an environment variable that means the same.[^POS-51774]

[^POS-65589]: **POS-65589.** A long flag must be written in small letters with hyphens. *Scope:* Every flag, such as `--dry-run`.
[^POS-13456]: **POS-13456.** A flag that switches something on must be switched off with `--no-` before its name. *Scope:* Every flag without a value that has an opposite, such as `--interactive` and `--no-interactive`.
[^POS-17821]: **POS-17821.** Only `-v`, `-q`, `-y`, `-h` and `-V` may exist as short forms, because only flags that are used all the time have one. *Scope:* Every command.
[^POS-55193]: **POS-55193.** A number in a flag must be given without a unit, and for a duration, the name of the flag must contain the unit. *Scope:* Every flag that takes a number, such as `--timeout-ms`.
[^POS-53389]: **POS-53389.** `--json`, `--quiet`, `--verbose`, `--trace`, `--interactive`, `--yes`, `--color` and `--config` must have the same meaning in all commands. *Scope:* Every command. The same applies to `--db` in those that connect to a database.
[^POS-51774]: **POS-51774.** A flag must count more than an environment variable that means the same. *Scope:* Every command, for example `--config` more than `PRISMA_CONFIG`.

The help of a command says what the command does, names its flags with their short forms and defaults, and shows one or two examples that can be copied.[^POS-99506] If somebody mistypes a command, the error suggests those that are written nearly the same.[^POS-37215]

[^POS-99506]: **POS-99506.** The help of a command must say what the command does, name its flags with their short forms and defaults, and show one or two examples that can be copied. *Scope:* Every command.
[^POS-37215]: **POS-37215.** If somebody mistypes a command, the error must suggest those that are written nearly the same. *Scope:* Every command that doesn't exist, if there is one with a similar name.

## A removed command gives an error that names its replacement

A command or a flag that is Generally Available isn't removed within a major version. If another one replaces it, both work until the next major version, and the old one is marked as deprecated ([Versioning](../../../oss/versioning.md#what-stays-compatible)).[^POS-79270] After it has been removed, somebody who types it, or a script that still has it, gets more than "unknown command": the error names the new form.[^POS-81037] It exits with `2`, and doesn't run the new command.[^POS-30558] It is a hint, and not a second name for the same command.

[^POS-79270]: **POS-79270.** A command or a flag must not be removed within a major version, and one that is replaced must go on working until the next major version, marked as deprecated. *Scope:* Commands and flags that are Generally Available. What was replaced before Prisma 8 was released, such as `migration apply`, only gives an error. *Explained in:* [Command line](../command-line.md#a-commands-name-begins-with-its-subject-as-in-prisma-contract-emit)
[^POS-81037]: **POS-81037.** If a command or a flag that was removed has a replacement, the error for the old form must name the new one. *Scope:* Every command and flag, so that a user or a script gets more than "unknown command". *Explained in:* [Command line](../command-line.md#a-commands-name-begins-with-its-subject-as-in-prisma-contract-emit)
[^POS-30558]: **POS-30558.** The error for a removed command must exit with `2` and not run the new command. *Scope:* Every removed command and flag that has a replacement, because the error is a hint, and not a second name for the same command. *Explained in:* [Command line](../command-line.md#a-commands-name-begins-with-its-subject-as-in-prisma-contract-emit)

`migration apply`, for example, was replaced by `db migrate --to <contract>` before Prisma 8 was released, and its error says so.[^POS-81037]

## A report is short and looks the same in all commands

A report goes to standard error, and is written for somebody who wants to go on with their work:[^POS-11276]

- **It is friendly and short, and looks like all others.** Symbols such as `✔`, `✖` and `⚠` are used, and no emojis.[^POS-38928] Each color has a fixed meaning: green for success, red for an error, yellow for a warning.[^POS-90775] Only `orm init` has a banner.[^POS-17449]
- **Colors and progress indicators, such as spinners, are left out where they can't be shown,** which means outside a terminal and in CI.[^POS-83663] With `--json` or `--quiet`, there is no progress either. The user can switch colors off with `NO_COLOR`, and force them with `--color`.
- **Progress is shown for work that may take long,** such as connecting to a database, and only after a tenth of a second.[^POS-56730] Otherwise it would flicker during fast work. Afterwards, the report says how long it took.
- **It has levels.** Normally it says the most important things. `--quiet` is for errors only, `--verbose` adds times and the config that was found, and `--trace` internals such as stack traces.[^POS-50336]
- **Paths normally start from the current folder,** because they are easier to read.[^POS-55797]
- **It has no secrets.** The address of a database is never shown with its password. Parameters appear as placeholders, and only `--trace` shows samples, from which secrets are removed.[^POS-97948]

[^POS-38928]: **POS-38928.** A report must be friendly, polished and short, with symbols such as `✔` and no emojis. *Scope:* The report of every command.
[^POS-90775]: **POS-90775.** Each color in a report must have a fixed meaning: green for success, red for an error, and yellow for a warning. *Scope:* The report of every command.
[^POS-17449]: **POS-17449.** Only `orm init` may show a banner. *Scope:* Every command. *Explained in:* [Command line](../command-line.md#reports-go-to-standard-error-and-data-to-standard-output)
[^POS-83663]: **POS-83663.** A command must leave out colors and progress indicators outside a terminal and in CI. *Scope:* The report of every command. The user can force colors with `--color`, and switch them off with `NO_COLOR`. With `--json` or `--quiet`, there is no progress in a terminal either. *Explained in:* [Command line](../command-line.md#reports-go-to-standard-error-and-data-to-standard-output)
[^POS-56730]: **POS-56730.** A command must show progress only for work that may take long, and only after a tenth of a second. *Scope:* The report of every command, for example while it connects to a database. Otherwise the indicator would flicker during fast work. Afterwards, the report says how long the work took.
[^POS-50336]: **POS-50336.** `--quiet` must limit the report to errors, `--verbose` add times and the config that was found, and `--trace` internals such as stack traces. *Scope:* The report of every command. The JSON document doesn't change with `--quiet` and `--verbose`.
[^POS-55797]: **POS-55797.** Paths in the output of a command must start from the folder in which it was run. *Scope:* The data lines, and normally the report. In the report, the steps of `contract print`, the notice on telemetry and the file that `prisma telemetry status` names are exceptions. *Explained in:* [Command line](../command-line.md#reports-go-to-standard-error-and-data-to-standard-output), [What a script can rely on](what-a-script-can-rely-on.md#without---json-most-commands-print-tab-separated-lines-for-programs)
[^POS-97948]: **POS-97948.** A command must never show a password or another secret. *Scope:* Every output of a command. The address of a database is shown without its password. Parameters appear as placeholders, and only `--trace` shows samples, from which secrets are removed. *Explained in:* [Command line](../command-line.md#reports-go-to-standard-error-and-data-to-standard-output), [Errors](../errors.md#meta-can-contain-a-stored-value-but-no-secrets)

A command that plans changes shows first what they are about: the target, how many operations there are, and which tables they concern. Then follows a line for each operation.[^POS-40180] The SQL is shown only if the user asks for it, with `--show-sql` or `--verbose`.[^POS-33615]

[^POS-40180]: **POS-40180.** A command that plans changes must first show the target, the number of operations and the tables that they concern, and then a line for each operation. *Scope:* The report of every such command, such as `migration plan` and `db update`.
[^POS-33615]: **POS-33615.** A command that plans changes must show the SQL only if the user asks for it, with `--show-sql` or `--verbose`. *Scope:* The report of every such command.

## An interrupted command closes its connections before it ends

A command has three seconds to close its connections after the user has pressed Ctrl+C or the system has asked it to end. Running work is stopped at once.[^POS-92107] If the user presses Ctrl+C a second time, it ends at once.[^POS-67072]

[^POS-92107]: **POS-92107.** If the user presses Ctrl+C or the system asks a command to end, it must stop its work, and has three seconds to close its connections. *Scope:* Every command.
[^POS-67072]: **POS-67072.** If the user presses Ctrl+C a second time, the command must end at once. *Scope:* Every command that is being interrupted.

## The commands don't depend on the name of the `prisma` tool

The commands of Prisma ORM are a set that a program includes as a whole. `prisma` does so, which is developed in another repository. Another program can do the same, but only with the whole set. Prisma ORM publishes no program of its own.[^POS-93628][^POS-37876] So the code of a command says neither where the command is in the program nor how the program is called.[^POS-15383] If an error names a command to run, the name of the program is filled in when the error is shown.[^POS-45951]

[^POS-93628]: **POS-93628.** Prisma ORM must not publish a program of its own, but only the set of its commands. *Scope:* Every published package. `prisma` is developed in another repository, and runs the commands. *Explained in:* [What a published package contains](../packages-and-layering/published-packages.md#all-published-packages-are-in-the-prisma-scope)
[^POS-37876]: **POS-37876.** A program that includes the commands of Prisma ORM must include all of them. *Scope:* `prisma`, which is developed in another repository and contains several of Prisma's tools, and every other program that includes them. *Explained in:* [Command line](../command-line.md#a-commands-name-begins-with-its-subject-as-in-prisma-contract-emit)
[^POS-15383]: **POS-15383.** The code of a command must say neither where the command stands in the program nor how the program is called. *Scope:* Every command, because several programs can include it.
[^POS-45951]: **POS-45951.** The code that writes an error must not name the program in a command that it suggests: the name must be filled in when the error is shown. *Scope:* Every error and finding of the commands. The code writes `{bin}` in this place, and no reader ever sees it. *Explained in:* [Writing an error or a warning](../errors/writing-errors.md#writing-an-error-or-a-warning)

`prisma` refuses the commands of Prisma ORM if it has a copy of the packages of its own beside the application's, also if both have the same version. The error names both copies, and says how to get to a single one. [Prisma ORM's npm packages](../packages-and-layering/npm-packages.md#the-prisma-command-stops-if-it-finds-a-second-copy) has the reasons, and says that `prisma` brings these packages in one exact version.[^POS-31848][^POS-92231]

[^POS-31848]: **POS-31848.** `prisma` must require the packages with the commands of Prisma ORM in one exact version. *Scope:* Every release of `prisma`.
[^POS-92231]: **POS-92231.** `prisma` must refuse the commands of Prisma ORM if it has a copy of their packages beside the application's, and its error must name both copies and say how to get to a single one. *Scope:* Every project, also if both copies have the same version, because Prisma ORM doesn't recognize the values in a config that another copy has made. *Explained in:* [Setting up a project](setting-up-a-project.md#orm-init-installs-the-database-package-before-it-writes-your-files), [Prisma ORM's npm packages](../packages-and-layering/npm-packages.md#the-prisma-command-stops-if-it-finds-a-second-copy)

