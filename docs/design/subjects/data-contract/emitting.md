---
type: Subject Page
title: "Emitting the contract"
description: "How contract.json and contract.d.ts come about: what a contract provider has to deliver, the steps of emitting, what is checked, what contract.d.ts contains, when development and CI emit, and how a project with a database gets its contract source. For example: the emitter returns the texts of the files and writes none itself. What the files say belongs to \"The contents of contract.json\"."
x-presents: [POS-58885]
x-belongs-to: /design/subjects/data-contract.md
---

# Emitting the contract

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Data contract](../data-contract.md). <!-- recall -->

The command `contract emit` reads your models from the *contract source*, the file or files with your models, in the Prisma Schema Language or in TypeScript, and writes the contract, `contract.json`, and its types, `contract.d.ts`. What comes out depends only on the contract source and the config, and on the version of Prisma ORM.[^POS-17300] So everybody who emits gets the same two files, to the byte.[^POS-17300] CI can emit them again and compare them[^POS-31151], and nobody has to trust a file that somebody else has made. How the steps are built, what a contract source may do, and what CI checks all serve this.

[^POS-17300]: **POS-17300.** `contract emit` must give the same `contract.json` and `contract.d.ts` for the same source and config, to the byte, on every machine. *Scope:* Every contract, with the same version of Prisma ORM, whatever the operating system and the version of Node.js. *Explained in:* [Data contract](../data-contract.md#if-the-storage-hash-stays-the-same-no-table-has-to-change)
[^POS-31151]: **POS-31151.** CI must run `contract emit` again and fail if a committed file changes. *Scope:* Every project, because somebody may have forgotten to emit or edited the files by hand. Only files that CI has checked in this way can be relied on. A pipeline does it on every pull request, for example with `prisma contract emit && git diff --exit-code`. *Explained in:* [What a script can rely on](../command-line/what-a-script-can-rely-on.md#in-a-typical-pipeline-only-db-migrate-changes-a-database), [Data contract](../data-contract.md#if-the-storage-hash-stays-the-same-no-table-has-to-change), [The contents of contract.json](contract-json.md#migration-plan-can-still-read-contracts-that-break-a-newer-rule), [Checking a migration before the deploy](../migrations/previewing.md#checking-a-migration-before-the-deploy)

Emitting takes four steps. Until the last one, the contract exists only in memory, as a value with the same content as the file, and on this page, *contract* means this value, too:

1. It gets the contract from the contract source.
2. It checks the contract.
3. It brings the contract into one fixed form and computes the hashes.
4. It checks that the contract, as it will be written, still gives these hashes, and writes the two files.[^POS-76552]

[^POS-76552]: **POS-76552.** Before `contract emit` writes the files, it must check that the contract, as it will be written, still gives the computed hashes. *Scope:* Every contract.

Nothing is lost when a contract is written and read back, so the same hashes have to come out in the last check.[^POS-21192]

[^POS-21192]: **POS-21192.** A contract that is read back must be the same as the one that was written, and give the same hashes. *Scope:* Every contract, so that Prisma ORM can compute a hash again and compare it with the stored one. *Explained in:* [Glossary](../../glossary.md#contract-ir), [The contents of contract.json](contract-json.md#migration-plan-can-still-read-contracts-that-break-a-newer-rule), [Adding a database](../databases/adding-a-database.md#your-target-extends-a-similar-one-or-brings-every-part-itself)

This page explains the steps, for whoever wants to use one of them alone, or to support another language for the contract source. If you have a database already and ask where a contract source for it comes from, begin with [the last section](#you-can-start-from-an-existing-database-or-an-earlier-prisma-schema).

## A contract provider reads your models for `contract emit`

A *[contract provider](../../glossary.md#contract-provider)* is a function that reads your contract source, and returns either the contract or a list of what is wrong, with the place of each mistake if it is known. The config names it, and `contract emit` calls it.[^POS-48943] Everything after this step is the same for every contract source.[^POS-36483] A project has only one contract source, which can be several files.[^POS-43377] The same models in the other language can be generated from it, but only for reference.[^POS-43377] Prisma ORM brings providers for the Prisma Schema Language, for TypeScript[^POS-11757], and [for the schema of an earlier Prisma version](#you-can-start-from-an-existing-database-or-an-earlier-prisma-schema), and a package can bring another[^POS-48943].

[^POS-48943]: **POS-48943.** `contract emit` must read the source through a contract provider that the config names, which returns the contract or a list of what is wrong, with the place of each mistake if it is known. *Scope:* Every source. A package can bring another provider.
[^POS-36483]: **POS-36483.** Everything after the contract provider must be the same for every source. *Scope:* Every step of emitting. *Explained in:* [Data contract](../data-contract.md#contract-emit-makes-the-contract-from-your-models)
[^POS-43377]: **POS-43377.** A project must have only one source for its contract, which the config names. *Scope:* Every project. The source can be several files. The other form can be generated from it, but only for reference. *Explained in:* [Glossary](../../glossary.md#contract-source), [Data contract](../data-contract.md#contract-emit-makes-the-contract-from-your-models)
[^POS-11757]: **POS-11757.** A team must be able to write its models in the Prisma Schema Language or in TypeScript. *Scope:* Every contract. *Explained in:* [Glossary: Contract](../../glossary.md#contract), [Glossary: Contract source](../../glossary.md#contract-source), [Data contract](../data-contract.md#contract-emit-makes-the-contract-from-your-models), [Prisma Schema Language](prisma-schema-language.md#prisma-schema-language)

A provider reads its files again each time that it is called.[^POS-63719] A development server calls it after each edit, in the same process, and expects what is on the disk now. JavaScript normally runs a file only once and then takes the result from memory. So the provider for TypeScript makes sure that the contract source, and the files of the project that it imports, are run again.[^POS-63719]

[^POS-63719]: **POS-63719.** A contract provider must read its files again each time that it is called. *Scope:* Every provider. The one for TypeScript runs the source, and the files of the project that it imports, again.

**All sources of a family use the same rules.** A *[family](../../glossary.md#family)*, such as SQL, has rules about what a contract may contain. If the provider for each language checked these by itself, one would soon refuse what another accepts. So a provider only describes in plain data what you have written.[^POS-72720] One *builder* for the family checks this description and makes the contract from it.[^POS-72720] If the builder refuses something, the provider says where in the contract source it stands.[^POS-72720] The provider itself only has the rules about how something is written, such as the arguments of an attribute ([ADR 306](../../../architecture%20docs/adrs/ADR%20306%20-%20One%20plain-data%20definition%20and%20one%20builder%20per%20family.md)).[^POS-72720]

[^POS-72720]: **POS-72720.** One builder for each family must check what a contract may contain, and a contract provider must only describe in plain data what the author has written. *Scope:* Every family and every source. If each provider checked this itself, one would refuse what another accepts, and the same models would get two hashes. The provider itself has only the rules about how something is written, and says where in the source a refused description stands. *Explained in:* [Adding a family of databases](../databases/adding-a-family.md#one-builder-makes-the-contract-whatever-language-the-models-are-in)

What a provider returns already has the form of a contract. The later steps check it, leave out what says nothing new and sort it, but don't convert it into something else.[^POS-16500] So all steps work on the same thing ([ADR 182](../../../architecture%20docs/adrs/ADR%20182%20-%20Unified%20contract%20representation.md)).

[^POS-16500]: **POS-16500.** No later step of emitting may convert the contract of the provider into something else. *Scope:* Every step after the provider. The steps check it, leave out what says nothing new, and sort it.

## Each step of emitting can run on its own

Reading the contract source, checking the contract, computing the hashes and writing the files are separate steps. So a tool, a test or the author of an extension can check a contract, for example, without writing a file.[^POS-82685]

[^POS-82685]: **POS-82685.** A tool, a test or the author of an extension must be able to run one step of emitting without the others. *Scope:* Every step, for example to check a contract without writing a file.

The *emitter*, the part that makes the two files, neither reads nor writes any.[^POS-58885] It returns their texts, and its caller decides what happens with them: the command line writes them to the disk, and a test compares them.[^POS-58885] This keeps the core deterministic and easy to test.

[^POS-58885]: **POS-58885.** The emitter must neither read nor write files, but return the texts of the two files to its caller. *Scope:* Every call of the emitter. The command line writes them to the disk. *Explained in:* [Glossary](../../glossary.md#emission)

Emitting only prepares the files, and other parts of Prisma ORM use them. It plans no migration and translates no query.[^POS-34191] It doesn't check whether a database or a connection provides the required capabilities, and it enforces no policy, such as one against data loss.[^POS-34191]

[^POS-34191]: **POS-34191.** Emitting must plan no migration, translate no query, not check whether a database or connection provides the capabilities, and enforce no policy. *Scope:* Every step of emitting.

## `contract emit` validates the contract without a database

`contract emit` looks only for mistakes in the contract itself. Whether a database satisfies it is a later question, for `db verify`.[^POS-54679] Some checks apply to every contract, for example whether a foreign key leads to a table that exists. Others concern what an extension has brought. Each extension says which arguments its types and blocks take, and Prisma ORM checks the contract against this.[^POS-92113] It also refuses a prefix that belongs to nobody, for example because the extension isn't in the config, and a reference to an entry that isn't there.[^POS-92113] An extension describes its types and blocks as data.[^POS-53174] It also brings functions that turn a block into an entry of the contract, or refuse what can't be valid ([ADR 225](../../../architecture%20docs/adrs/ADR%20225%20-%20Three-layer%20extensibility%20for%20pack-contributed%20entity%20kinds.md)).[^POS-92113]

[^POS-54679]: **POS-54679.** `contract emit` must check the contract itself without a database. *Scope:* Every contract, for example that a relation leads to a model that exists. Whether a database satisfies the contract is a question for `db verify`. *Explained in:* [Command line](../command-line.md#the-config-names-your-models-your-database-and-your-extensions), [What a script can rely on](../command-line/what-a-script-can-rely-on.md#in-a-typical-pipeline-only-db-migrate-changes-a-database), [Data contract](../data-contract.md#contract-emit-makes-the-contract-from-your-models), [Errors](../errors.md#prisma-orm-reports-a-mistake-as-early-as-it-can)
[^POS-92113]: **POS-92113.** Prisma ORM must check what an extension has brought into the contract against the description that the extension gives. *Scope:* The arguments of types and blocks, and the options of index types. A name that nothing in the config brings, and a reference to an entry that isn't there, are refused. The functions of an extension that turn a block into an entry of the contract can also refuse what can't be valid. *Explained in:* [Extensions](../extensions.md#contractjson-lists-an-extensions-types-and-indexes-as-data)
[^POS-53174]: **POS-53174.** A target or an extension must describe as data what it adds to the Prisma Schema Language. *Scope:* Every block, attribute and type that it adds: how it is called, and which values it takes. The description can also demand that a block and an attribute go together. For a block or an attribute, it also brings a function that makes entries of the contract from it. *Explained in:* [Prisma Schema Language: Prisma Schema Language](prisma-schema-language.md#prisma-schema-language), [Prisma Schema Language: Targets and extensions can add blocks and types, but no new grammar](prisma-schema-language.md#targets-and-extensions-can-add-blocks-and-types-but-no-new-grammar), [Writing an extension](../extensions/writing-an-extension.md#an-extension-can-add-new-kinds-of-database-objects-to-the-contract)

If the contract has a mistake, `contract emit` writes no file.[^POS-16031] The same mistake always gives the same message.[^POS-10519] It says what can be done, and names the line in the Prisma schema or the call in TypeScript.[^POS-35112][^POS-10519] Such places appear in messages only. They never get into `contract.json`, and no hash covers them.[^POS-97115]

[^POS-16031]: **POS-16031.** `contract emit` must write no file if the contract has a mistake. *Scope:* Every contract.
[^POS-10519]: **POS-10519.** The same mistake in a contract must always give the same message, which says what can be done. *Scope:* Every error of `contract emit`.
[^POS-35112]: **POS-35112.** An error of `contract emit` or of the editor must name the place in the source. *Scope:* Every mistake whose place is known: the line in the Prisma schema, or the call in TypeScript. *Explained in:* [Prisma Schema Language](prisma-schema-language.md#the-editor-reports-the-same-mistakes-as-contract-emit), [The fields of an error](../errors/fields.md#only-code-and-message-are-always-there)
[^POS-97115]: **POS-97115.** `contract.json` must not say in which language or where its source was written, so that no other part of Prisma ORM has to know it. *Scope:* Every contract. Neither a path nor a line number gets into it, and support for a further language can be added without a change to the other parts. *Explained in:* [Glossary](../../glossary.md#contract-ir), [Data contract](../data-contract.md#the-contract-is-data-and-contains-no-code), [The fields of an error](../errors/fields.md#only-code-and-message-are-always-there)

## TypeScript computes the types of most fields from `contract.d.ts`

`contract.d.ts` describes the type of the contract, with the exact names of its models, tables and columns. From this, TypeScript computes the types of the fields and columns by general rules that come with Prisma ORM.[^POS-24851] For a contract source in TypeScript, it applies the same rules, so both kinds of contract source give the same types.[^POS-74986]

[^POS-24851]: **POS-24851.** `contract.d.ts` must leave to TypeScript whatever TypeScript can compute by the general rules of Prisma ORM, and write out only the rest. *Scope:* Every `contract.d.ts`. For example, the permitted values of an enum are written out.
[^POS-74986]: **POS-74986.** The types of a contract must follow the same rules whether they come from a TypeScript source or from `contract.d.ts`. *Scope:* Every contract.

What these rules can't compute is written out, such as the permitted values of an enum as `'admin' | 'user'`.[^POS-24851] The types of single values, such as a date, come from the packages for the database and the extensions, and are imported. The import names a package, or a name that is private to the package in which the files lie, such as `#contract-types`.[^POS-68432] It never names a path, because the same types are also written beside each migration, where the path would be wrong ([ADR 324](../../../architecture%20docs/adrs/ADR%20324%20-%20Generated%20files%20import%20from%20the%20module%20the%20facade%20names.md)).[^POS-68432]

[^POS-68432]: **POS-68432.** `contract.d.ts` must import types by the name of a package, or by a name that is private to the package in which the file lies, and never by a path. *Scope:* Every import in `contract.d.ts`, because the same types are also written beside each migration.

The file also exports a type for each model, with all its fields and relations, so that you can name a model in your own code: `Models.public_Customer`, or `typeof models.public.Customer`.[^POS-59684] A query usually returns less than the whole model, and has a type of its own ([ADR 250](../../../architecture%20docs/adrs/ADR%20250%20-%20Models%20and%20views%20are%20emitted%20from%20the%20contract.md)).

[^POS-59684]: **POS-59684.** `contract.d.ts` must export a type for each model with all its fields and relations. *Scope:* Every model, such as `Models.public_Customer`. The result of a query has a type of its own.

Your application itself connects the types with `contract.json`, with `contractFromJson<Contract>(contractJson)`.[^POS-80754] If it only imports the JSON, TypeScript sees that the name of a table is a text, but not which one. Prisma ORM could write a third file that makes the call unnecessary, but then every application would need a special setting of the compiler ([ADR 277](../../../architecture%20docs/adrs/ADR%20277%20-%20An%20emitted%20contract%20gets%20its%20type%20from%20contractFromJson%2C%20not%20from%20a%20declaration%20file%20next%20to%20the%20JSON.md)).[^POS-80754]

[^POS-80754]: **POS-80754.** The application must connect the types with `contract.json` itself, with `contractFromJson<Contract>(contractJson)`, and Prisma ORM must not write a third file for this. *Scope:* Every application that uses the emitted contract, because such a file would need a special setting of the compiler.

## A contract source in TypeScript must always give the same contract

A TypeScript contract source builds the contract from values that JSON can hold.[^POS-84006] Functions, dates and instances of classes are not among them, and neither is anything that depends on the environment, the time or chance.[^POS-13354] Once the contract is built, nobody changes it.[^POS-13354] Otherwise, the same contract source could give one contract on the machine of its author and another in CI ([ADR 096](../../../architecture%20docs/adrs/ADR%20096%20-%20TS-authored%20contract%20parity%20%26%20purity%20rules.md)).

[^POS-84006]: **POS-84006.** A contract must contain only data and no executable logic. *Scope:* Every contract. *Explained in:* [Principles](../../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it), [Data contract: The contract is data, and contains no code](../data-contract.md#the-contract-is-data-and-contains-no-code), [Data contract: The client reads the contract at run time, without generated code](../data-contract.md#the-client-reads-the-contract-at-run-time-without-generated-code), [Migrations](../migrations.md#a-contract-lists-what-the-database-must-have), [Types and values](../types-and-values.md#default-lets-the-database-supply-a-missing-value-and-oncreate-the-client), [Generated values](../types-and-values/generated-values.md#the-client-doesnt-start-if-a-generator-is-missing)
[^POS-13354]: **POS-13354.** A contract source in TypeScript may only build plain data, and nothing in it may depend on the time, chance or the environment. *Scope:* Every such source. Functions, dates and instances of classes are no plain data. Once the contract is built, nobody changes it. *Explained in:* [Principles](../../principles.md#contract-first-a-contract-binds-application-and-database-and-prisma-orm-enforces-it)

CI must treat a TypeScript contract source as untrusted input, because the code has to be run to emit the contract.[^POS-65796] So if you set up CI, you have to run the contract source in a sandbox, with fixed versions of the tools ([ADR 100](../../../architecture%20docs/adrs/ADR%20100%20-%20CI%20contract%20emission%20trust%20model.md)):[^POS-65796]

[^POS-65796]: **POS-65796.** CI must treat a contract source in TypeScript as untrusted input, and run it in a sandbox with fixed versions of the tools. *Scope:* Every contract source in TypeScript.

- The contract source may import only what belongs to the contract, and the approved packages for it.[^POS-24981] This is also true of a dynamic `import()`.[^POS-24981]
- By default, it can't read or write files, and can't start processes or threads.[^POS-79338] Other side effects are blocked, too, and it never writes outside the folder of the run.[^POS-79338]
- It can't use the network.[^POS-41477] You can allow this for single modules, but have to do so explicitly, and the decision is audited.[^POS-41477]

[^POS-24981]: **POS-24981.** In the sandbox of CI, a contract source may import only what belongs to the contract and the approved packages for it. *Scope:* Every contract source in TypeScript, also with a dynamic `import()`.
[^POS-79338]: **POS-79338.** In the sandbox of CI, a contract source must by default not read or write files, start processes or threads, or have other side effects, and must never write outside the folder of the run. *Scope:* Every contract source in TypeScript.
[^POS-41477]: **POS-41477.** In the sandbox of CI, a contract source must not use the network, unless the team allows it explicitly for single modules. *Scope:* Every contract source in TypeScript. The decision is audited.

## A build plugin emits during development, and CI runs `contract emit`

The plugin for a build tool, such as Vite, emits when the development server starts, and whenever the contract source or the config changes.[^POS-67342] If a TypeScript contract source imports an installed package, a change in the package needs a restart.[^POS-67342] Emitting is fast enough to run on every save.[^POS-89427] The plugin waits briefly, so that several changes give one run, and shows errors where the build tool shows its own.[^POS-96097][^POS-67342] For a build tool without a plugin, you run `contract emit` yourself.[^POS-67342] In Prisma 7, everybody had to run `prisma generate` by hand, and whoever forgot it worked with types that no longer matched the models.

[^POS-67342]: **POS-67342.** The plugin for the build tool must emit when the development server starts and whenever the source or the config changes. *Scope:* Every build tool with a plugin, such as Vite, and only while its development server runs: for a production build, `contract emit` is run separately. It waits briefly, so that several changes give one run. If a TypeScript source imports an installed package or a CommonJS file, a change there needs a restart, and with Vite on Bun a change in any imported file does. Without a plugin, developers run `contract emit` themselves.
[^POS-89427]: **POS-89427.** Emitting must be fast enough to run on every save. *Scope:* Every contract.
[^POS-96097]: **POS-96097.** The plugin for the build tool must show the errors of emitting where the build tool shows its own. *Scope:* Every build tool with a plugin, such as Vite.

The plugin never leaves two files on the disk that come from different versions of the contract source, because the application imports both.[^POS-20696]

[^POS-20696]: **POS-20696.** The plugin must never leave a `contract.json` and a `contract.d.ts` on the disk that come from different versions of the source. *Scope:* Every build tool with a plugin.

In CI, you emit over the committed files, and then check whether something has changed.[^POS-31151] For a contract source in TypeScript, this has to run in the [sandbox](#a-contract-source-in-typescript-must-always-give-the-same-contract), which these commands don't set up:[^POS-104078]

[^POS-104078]: **POS-104078.** Whoever sets up CI for a contract source in TypeScript has to set up the sandbox for it, because the commands of Prisma ORM don't. *Scope:* Every project whose contract source is in TypeScript. `contract emit` runs the source with the rights of whoever starts it.

```bash
prisma contract emit
git diff --exit-code
```

You commit both files.[^POS-10124] `contract.json` has no passwords and no data of your application in it.[^POS-20160]

[^POS-10124]: **POS-10124.** `contract.json` and `contract.d.ts` must be committed. *Scope:* Every project. *Explained in:* [Data contract](../data-contract.md#contract-emit-makes-the-contract-from-your-models)
[^POS-20160]: **POS-20160.** Neither `contract.json` nor the contract signature nor the ledger may hold data of the application, and `contract.json` must hold no passwords. *Scope:* Every contract and every database. The ledger does hold the operations that ran, with the values that their author wrote into them. *Explained in:* [Data contract](../data-contract.md#the-contract-is-data-and-contains-no-code), [Running a migration](../migrations/running.md#the-ledger-never-decides-which-migrations-run)

Only committed files that CI has checked in this way can be relied on, because somebody may have forgotten to emit, or edited the files by hand ([ADR 008](../../../architecture%20docs/adrs/ADR%20008%20-%20Dev%20Auto%20Emit%20CI%20Explicit%20Emit.md)).[^POS-31151]

## You can start from an existing database or an earlier Prisma schema

On PostgreSQL, you can start from the database or from a Prisma 7 schema, and on MongoDB from a Prisma 6 schema.[^POS-92082] On the other databases, neither is possible.[^POS-892661]

[^POS-92082]: **POS-92082.** A project that still runs Prisma 7 must be able to name its `schema.prisma` as the source of its contract for Prisma 8, as long as Prisma 7 is supported. *Scope:* Projects on PostgreSQL, for the transition only. On MongoDB, the same applies to the schema of a Prisma 6 project. When the project stops running Prisma 7, it converts its schema. *Explained in:* [Glossary](../../glossary.md#contract-provider), [Purpose](../../purpose.md#who-it-is-for), [Setting up a project](../command-line/setting-up-a-project.md#orm-init-can-keep-your-prisma-7-schema), [Verifying and signing a database](../migrations/verifying.md#db-sign-signs-a-database-that-has-tables-already)
[^POS-892661]: **POS-892661.** Only PostgreSQL has `contract infer`, the command that writes a contract source from a database. *Scope:* With MySQL, MariaDB, SQLite and MongoDB, the command fails and says that it isn't supported.

**From the database.** On PostgreSQL, `contract infer` reads the schema of a database and writes a contract source from it, a Prisma schema. With the other databases, the command fails and says that it isn't supported.[^POS-892661] Writing the contract source is all it does. You look through the result, emit the contract from it, and sign the database with `db sign`. If your project has migrations already, you plan and run one instead.[^POS-262134] From then on, the Prisma schema is the contract source like any other.

[^POS-262134]: **POS-262134.** After `contract infer`, the team has to look through the contract source, emit the contract, and sign the database with `db sign`, or plan and run a migration if the project has migrations already. *Scope:* PostgreSQL. The command only writes the contract source. From then on, this source is changed like any other.

`contract infer` writes a Prisma schema that looks as if somebody had written it. It has a *[convenience type](../../glossary.md#convenience-type)* wherever one fits, such as `DateTime` for a `timestamptz(3)` column, with only the arguments that differ from the defaults.[^POS-70939] If none fits, it has the explicit type.[^POS-70939] If neither the target nor an extension has a type to write for a column, the command names all such columns and writes nothing.[^POS-70939] Wherever the name of a model differs from the name of its table, the Prisma schema has `@@map`.[^POS-17776]

[^POS-70939]: **POS-70939.** `contract infer` and `contract print` must write a convenience type wherever one fits, and only the arguments that differ from the defaults. *Scope:* Every column for whose type the target or an extension of the config has a name in the source. If no convenience type fits, they write the explicit type. If `contract infer` finds columns whose type nobody knows, or for which there is no name to write, such as `tsquery`, it fails, names all such columns and writes no schema.
[^POS-17776]: **POS-17776.** If a contract is made from an existing database, `@@map` must be written wherever the name of a model differs from that of its table. *Scope:* `contract infer`. *Explained in:* [The contents of contract.json](contract-json.md#a-table-is-named-after-its-model-unless-you-map-it)

Not everything can be read from a database. The check constraints of enums and value objects are written as `@@check`, and not as an `enum` or a value object.[^POS-83162] If the usual type can't read a default in the database at all, such as `infinity` in a `timestamptz` column, the command takes the first other choice with the same column type that can read it.[^POS-52744] If the usual type is only too coarse for the default, because the default has digits below a millisecond, the type stays, and the default is written as raw SQL with the tag `sql`.[^POS-52744] It looks only at the default, and not at the rows ([ADR 279](../../../architecture%20docs/adrs/ADR%20279%20-%20Convenience%20types%20choose%20an%20explicit%20type%20from%20their%20arguments.md)). And a database knows nothing of the names that relations had in a Prisma 7 schema, or of values that the client made. A project that still runs Prisma 7 therefore has a better contract source.[^POS-333784]

[^POS-83162]: **POS-83162.** `contract infer` must write the check constraint of an enum or a value object as `@@check`, and not make an `enum` or a value object of it. *Scope:* Databases on PostgreSQL.
[^POS-52744]: **POS-52744.** If the usual type can't read the default of a column at all, `contract infer` must take the first other choice with the same column type that can. *Scope:* Every column with a default, such as `infinity` in a `timestamptz` column, which becomes `DateTime(as: string, …)`. It looks only at the default, and not at the rows. If the usual type is only too coarse for the default, because the default has digits below a millisecond, the type stays, and the default is written with the tag `sql`.
[^POS-333784]: **POS-333784.** A project that still runs Prisma 7 should take its Prisma 7 schema as the contract source, and not the one that `contract infer` writes from the database. *Scope:* Projects on PostgreSQL. A database doesn't know the names that relations had in the schema, or which values the client made.

**From the Prisma 7 schema.** A project on PostgreSQL that still runs Prisma 7 can name its present `schema.prisma` in the config of Prisma 8.[^POS-92082] This is meant for the transition. It is offered as long as Prisma 7 is supported ([Versions and support](../../../oss/versioning.md#supported-versions)).[^POS-92082] When the project stops running Prisma 7, it converts its schema to the language of Prisma 8.[^POS-92082] On MongoDB, all of this is true of the schema of a project that still runs Prisma 6.[^POS-92082]

Until then, Prisma 7, or Prisma 6 on MongoDB, goes on changing the database, and Prisma 8 works with it as it is.[^POS-946061] During this time, the schema of the earlier Prisma version is the only description of the database that is always up to date.[^ASM-594194] So Prisma 8 reads this one, and the project has no second one to keep in step.[^POS-92082]

[^POS-946061]: **POS-946061.** As long as a project still runs an earlier Prisma version, this version changes the database, and Prisma 8 works with the database as it is. *Scope:* Projects on PostgreSQL that run Prisma 7, and on MongoDB that run Prisma 6, beside Prisma 8.
[^ASM-594194]: **ASM-594194.** As long as a project still runs an earlier Prisma version, the schema of this version is the only description of the database that is always up to date.

Each part of the schema of the earlier Prisma version is either described exactly as it is in the database, or refused with a message that says what to change.[^POS-73440] Nothing is approximated or silently left out, not even an index that is unnecessary.[^POS-73440] A contract that describes the database wrongly would be noticed only later, in production ([ADR 252](../../../architecture%20docs/adrs/ADR%20252%20-%20An%20earlier%20Prisma%20version's%20schema%20is%20a%20contract%20source.md)).

[^POS-73440]: **POS-73440.** Each part of the schema of an earlier Prisma version must be described exactly as it is in the database, or refused with a message that says what to change. *Scope:* The schema of a Prisma 7 project, or on MongoDB of a Prisma 6 project, as a contract source. Nothing is approximated or left out silently, not even an unnecessary index.

