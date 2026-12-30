---
type: Subject Page
title: "From a source to the files"
description: "How contract.json and contract.d.ts come about: what a source provider has to deliver, the steps of emitting, what is checked, what contract.d.ts contains, when development and CI emit, and how the schema of an earlier Prisma version is read. For example: the emitter returns the texts of the files and writes none itself. What the files say belongs to \"The contents of contract.json\"."
x-presents: [POS-58885]
x-belongs-to: /design/subjects/data-contract.md
---

# From a source to the files

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Data contract](../data-contract.md). <!-- recall -->

The team writes its models in the *source*, a Prisma schema or a file in TypeScript. From it, `contract emit` makes the contract and its types. Until the contract is written to `contract.json`, it exists only in memory, as a value with the same content. On this page, *contract* means this value, too. Emitting takes these steps:

1. It gets the contract from the source.
2. It checks the contract.
3. It brings the contract into one fixed form and computes the hashes.
4. It checks that the contract, as it will be written, still gives these hashes, and writes the two files.[^POS-76552]

[^POS-76552]: **POS-76552.** Before `contract emit` writes the files, it must check that the contract, as it will be written, still gives the computed hashes. *Applies to:* Every contract.

This page explains the steps, for whoever wants to use one of them alone, or to support another language for the source.

## `contract emit` reads the source through a contract provider

A *[contract provider](../../glossary.md#contract-provider)* is a function that the config names. Prisma ORM calls it, and it reads the source and returns either the contract or a list of what is wrong, with the place of each mistake if it is known.[^POS-48943] Everything after this step is the same for every source.[^POS-36483] Prisma ORM brings providers for the Prisma Schema Language, for TypeScript, and [for a schema of Prisma 7](#prisma-8-can-use-a-prisma-7-schema-as-its-contract-source), and a package can bring another[^POS-48943].

[^POS-48943]: **POS-48943.** `contract emit` must read the source through a contract provider that the config names, which returns the contract or a list of what is wrong, with the place of each mistake if it is known. *Applies to:* Every source. A package can bring another provider.
[^POS-36483]: **POS-36483.** Everything after the contract provider must be the same for every source. *Applies to:* Every step of emitting.

A provider reads its files again each time that it is called.[^POS-63719] A development server calls it after each edit, in the same process, and expects what is on the disk now. JavaScript normally runs a file only once and then takes the result from memory. So the provider for TypeScript makes sure that the source, and the files of the project that it imports, are run again.[^POS-63719]

[^POS-63719]: **POS-63719.** A contract provider must read its files again each time that it is called. *Applies to:* Every provider. The one for TypeScript runs the source, and the files of the project that it imports, again.

**All sources of a family use the same rules.** A *[family](../../glossary.md#family)*, such as SQL, has rules about what a contract may contain. If the provider for each language checked these by itself, one would soon refuse what another accepts. So a provider only describes in plain data what the team has written.[^POS-72720] One *builder* for the family checks this description and makes the contract from it.[^POS-72720] If the builder refuses something, the provider says where in the source it stands.[^POS-72720] The provider itself only has the rules about how something is written, such as the arguments of an attribute ([ADR 306](../../../architecture%20docs/adrs/ADR%20306%20-%20One%20plain-data%20definition%20and%20one%20builder%20per%20family.md)).[^POS-72720]

[^POS-72720]: **POS-72720.** One builder for each family must check what a contract may contain, and a contract provider must only describe in plain data what the author has written. *Applies to:* Every family and every source. The provider itself has only the rules about how something is written, and says where in the source a refused description stands.

What a provider returns already has the form of a contract. The later steps check it, leave out what says nothing new and sort it, but don't convert it into something else.[^POS-16500] So all steps work on the same thing ([ADR 182](../../../architecture%20docs/adrs/ADR%20182%20-%20Unified%20contract%20representation.md)).

[^POS-16500]: **POS-16500.** No later step of emitting may convert the contract of the provider into something else. *Applies to:* Every step after the provider. The steps check it, leave out what says nothing new, and sort it.

## Emitting consists of separate steps, which can run alone

Each step has a single task. So a tool, a test or the author of an extension can check a contract, for example, without writing a file.[^POS-82685]

[^POS-82685]: **POS-82685.** A tool, a test or the author of an extension must be able to run one step of emitting without the others. *Applies to:* Every step, for example to check a contract without writing a file.

The *emitter*, the part that makes the two files, neither reads nor writes any.[^POS-58885] It returns their texts, and its caller decides what happens with them: the command line writes them to the disk, and a test compares them.[^POS-58885] This keeps the core deterministic and easy to test.

[^POS-58885]: **POS-58885.** The emitter must neither read nor write files, but return the texts of the two files to its caller. *Applies to:* Every call of the emitter. The command line writes them to the disk.

Emitting only prepares the files, and other parts of Prisma ORM use them. It plans no migration and translates no query.[^POS-34191] It doesn't check whether a database or a connection provides the required capabilities, and it enforces no policy, such as one against data loss.[^POS-34191]

[^POS-34191]: **POS-34191.** Emitting must plan no migration, translate no query, not check whether a database or connection provides the capabilities, and enforce no policy. *Applies to:* Every step of emitting.

## `contract emit` validates the contract without a database

Whether a database satisfies the contract is a later question, for `db verify`.[^POS-54679] Here, Prisma ORM only looks for mistakes in the contract itself. Some checks apply to every contract, for example whether a foreign key leads to a table that exists. Others concern what an extension has brought. Each extension says which arguments its types and blocks take, and Prisma ORM checks the contract against this.[^POS-92113] It also refuses a prefix that belongs to nobody, for example because the extension isn't in the config, and a reference to an entry that isn't there.[^POS-92113] An extension describes its types and blocks as data.[^POS-53174] It also brings functions that turn a block into an entry of the contract, or refuse what can't be valid ([ADR 225](../../../architecture%20docs/adrs/ADR%20225%20-%20Three-layer%20extensibility%20for%20pack-contributed%20entity%20kinds.md)).[^POS-92113]

[^POS-54679]: **POS-54679.** `contract emit` must check the contract itself without a database. *Applies to:* Every contract, for example that a relation leads to a model that exists. Whether a database satisfies the contract is a question for `db verify`. *Why:* [Command line](../command-line.md#the-config-names-the-contract-source-the-database-and-the-extensions), [What a script can rely on](../command-line/what-a-script-can-rely-on.md#in-a-typical-pipeline-only-db-migrate-changes-a-database), [Data contract](../data-contract.md#contract-emit-writes-contractjson-and-its-types-to-contractdts), [Errors](../errors.md#prisma-orm-catches-mistakes-in-the-editor-while-emitting-and-before-a-statement-is-sent)
[^POS-92113]: **POS-92113.** Prisma ORM must check what an extension has brought into the contract against the description that the extension gives. *Applies to:* The arguments of types and blocks, and the options of index types. A name that nothing in the config brings, and a reference to an entry that isn't there, are refused. The functions of an extension that turn a block into an entry of the contract can also refuse what can't be valid. *Why:* [Extensions](../extensions.md#the-contract-can-contain-column-types-and-index-types-from-an-extension)
[^POS-53174]: **POS-53174.** A target or an extension must describe as data what it adds to the Prisma Schema Language. *Applies to:* Every block, attribute and type that it adds: how it is called, and which values it takes. The description can also demand that a block and an attribute go together. For a block or an attribute, it also brings a function that makes entries of the contract from it. *Why:* [Prisma Schema Language](prisma-schema-language.md#targets-and-extensions-can-add-blocks-and-types-but-cant-change-the-grammar), [Extensions](../extensions.md#the-contract-can-contain-column-types-and-index-types-from-an-extension), [Writing an extension](../extensions/writing-an-extension.md#a-new-kind-of-database-object-consists-of-a-class-a-factory-function-and-a-block-for-the-prisma-schema)



The same mistake always gives the same message.[^POS-10519] It says what can be done, and names the line in the Prisma schema or the call in TypeScript.[^POS-35112][^POS-10519] Such places appear in messages only. They never get into `contract.json`, and no hash covers them.[^POS-97115]

[^POS-10519]: **POS-10519.** The same mistake in a contract must always give the same message, which says what can be done. *Applies to:* Every error of `contract emit`.
[^POS-35112]: **POS-35112.** An error of `contract emit` or of the editor must name the place in the source. *Applies to:* Every mistake whose place is known: the line in the Prisma schema, or the call in TypeScript. *Why:* [Data contract](../data-contract.md#contract-emit-writes-contractjson-and-its-types-to-contractdts), [Prisma Schema Language](prisma-schema-language.md#the-editor-reports-the-same-mistakes-as-contract-emit), [Errors](../errors.md#prisma-orm-catches-mistakes-in-the-editor-while-emitting-and-before-a-statement-is-sent), [Writing an error or a warning](../errors/writing-errors.md#warnings-of-the-same-kind-are-collected-and-shown-together)
[^POS-97115]: **POS-97115.** `contract.json` must not say in which language or where its source was written, so that no other part of Prisma ORM has to know it. *Applies to:* Every contract. Neither a path nor a line number gets into it, and support for a further language can be added without a change to the other parts. *Why:* [Data contract: `contract emit` writes `contract.json`, and its types to `contract.d.ts`](../data-contract.md#contract-emit-writes-contractjson-and-its-types-to-contractdts), [Data contract: Emitting is deterministic, so CI can check the committed files](../data-contract.md#emitting-is-deterministic-so-ci-can-check-the-committed-files), [Errors](../errors.md#prisma-orm-catches-mistakes-in-the-editor-while-emitting-and-before-a-statement-is-sent)

## `contract.d.ts` names the models, and TypeScript computes most field types

The file describes the type of the contract, with the exact names of its models, tables and columns. From this, TypeScript computes the types of the fields and columns by general rules that come with Prisma ORM.[^POS-24851] For a source in TypeScript, it applies the same rules, so both kinds of source give the same types.[^POS-74986]

[^POS-24851]: **POS-24851.** `contract.d.ts` must leave to TypeScript whatever TypeScript can compute by the general rules of Prisma ORM, and write out only the rest. *Applies to:* Every `contract.d.ts`. For example, the permitted values of an enum are written out.
[^POS-74986]: **POS-74986.** The types of a contract must follow the same rules whether they come from a TypeScript source or from `contract.d.ts`. *Applies to:* Every contract. *Why:* [Data contract](../data-contract.md#queries-take-their-types-from-the-contract-without-generated-client-code)

What these rules can't compute is written out, such as the permitted values of an enum as `'admin' | 'user'`.[^POS-24851] The types of single values, such as a date, come from the packages for the database and the extensions, and are imported. The import names a package, or a name that is private to the package in which the files lie, such as `#contract-types`.[^POS-68432] It never names a path, because the same types are also written beside each migration, where the path would be wrong ([ADR 324](../../../architecture%20docs/adrs/ADR%20324%20-%20Generated%20files%20import%20from%20the%20module%20the%20facade%20names.md)).[^POS-68432]

[^POS-68432]: **POS-68432.** `contract.d.ts` must import types by the name of a package, or by a name that is private to the package in which the file lies, and never by a path. *Applies to:* Every import in `contract.d.ts`, because the same types are also written beside each migration.

The file also exports a type for each model, with all its fields and relations, so that the team can name a model in its own code: `Models.public_Customer`, or `typeof models.public.Customer`.[^POS-59684] A query usually returns less than the whole model, and has a type of its own ([ADR 250](../../../architecture%20docs/adrs/ADR%20250%20-%20Models%20and%20views%20are%20emitted%20from%20the%20contract.md)).

[^POS-59684]: **POS-59684.** `contract.d.ts` must export a type for each model with all its fields and relations. *Applies to:* Every model, such as `Models.public_Customer`. The result of a query has a type of its own.

The application itself connects the types with `contract.json`, with `contractFromJson<Contract>(contractJson)`.[^POS-80754] If it only imports the JSON, TypeScript sees that the name of a table is a text, but not which one. Prisma ORM could write a third file that makes the call unnecessary, but then every application would need a special setting of the compiler ([ADR 277](../../../architecture%20docs/adrs/ADR%20277%20-%20An%20emitted%20contract%20gets%20its%20type%20from%20contractFromJson%2C%20not%20from%20a%20declaration%20file%20next%20to%20the%20JSON.md)).[^POS-80754]

[^POS-80754]: **POS-80754.** The application must connect the types with `contract.json` itself, with `contractFromJson<Contract>(contractJson)`, and Prisma ORM must not write a third file for this. *Applies to:* Every application that uses the emitted contract, because such a file would need a special setting of the compiler.

## A TypeScript source has to be deterministic and build plain data

The contract that it builds in memory consists of values that JSON can hold.[^POS-84006] Functions, dates and instances of classes are not among them, and neither is anything that depends on the environment, the time or chance.[^POS-13354] Once the contract is built, nobody changes it.[^POS-13354] Otherwise, the same source could give one contract on the machine of its author and another in CI ([ADR 096](../../../architecture%20docs/adrs/ADR%20096%20-%20TS-authored%20contract%20parity%20%26%20purity%20rules.md)).


[^POS-84006]: **POS-84006.** A contract must contain only data and no executable logic. *Applies to:* Every contract. *Why:* [Data contract](../data-contract.md#tools-read-contractjson-and-never-run-the-contract-source), [Migrations](../migrations.md#a-contract-describes-the-schema-that-the-application-needs), [Types and values](../types-and-values.md#default-lets-the-database-supply-a-missing-value-and-oncreate-the-client), [Generated values](../types-and-values/generated-values.md#the-contract-names-the-generator-and-the-client-refuses-to-start-without-it)
[^POS-13354]: **POS-13354.** A contract source in TypeScript may only build plain data, and nothing in it may depend on the time, chance or the environment. *Applies to:* Every such source. Functions, dates and instances of classes are no plain data. Once the contract is built, nobody changes it. *Why:* [Data contract](../data-contract.md#emitting-is-deterministic-so-ci-can-check-the-committed-files)

To emit such a contract, its source has to be run. When CI does this, it treats the code as untrusted input.[^POS-65796] So it runs the source in a sandbox, with fixed versions of the tools ([ADR 100](../../../architecture%20docs/adrs/ADR%20100%20-%20CI%20contract%20emission%20trust%20model.md)):[^POS-65796]

[^POS-65796]: **POS-65796.** CI must treat a contract source in TypeScript as untrusted input, and run it in a sandbox with fixed versions of the tools. *Applies to:* Every contract source in TypeScript.

- The source may import only what belongs to the contract, and the approved packages for it.[^POS-24981] This is also true of a dynamic `import()`.[^POS-24981]
- By default, it can't read or write files, and can't start processes or threads.[^POS-79338] Other side effects are blocked, too, and it never writes outside the folder of the run.[^POS-79338]
- It can't use the network.[^POS-41477] A team can allow this for single modules, but has to do so explicitly, and the decision is audited.[^POS-41477]

[^POS-24981]: **POS-24981.** In the sandbox of CI, a contract source may import only what belongs to the contract and the approved packages for it. *Applies to:* Every contract source in TypeScript, also with a dynamic `import()`.
[^POS-79338]: **POS-79338.** In the sandbox of CI, a contract source must by default not read or write files, start processes or threads, or have other side effects, and must never write outside the folder of the run. *Applies to:* Every contract source in TypeScript.
[^POS-41477]: **POS-41477.** In the sandbox of CI, a contract source must not use the network, unless the team allows it explicitly for single modules. *Applies to:* Every contract source in TypeScript. The decision is audited.

## A build plugin emits during development, and CI runs `contract emit`

The plugin belongs to the build tool, such as Vite. It emits when the development server starts, and whenever the source or the config changes.[^POS-67342] It waits briefly, so that several changes give one run, and shows errors where the build tool shows its own.[^POS-96097][^POS-67342] For a build tool without a plugin, developers run `contract emit` themselves.[^POS-67342] In Prisma 7, everybody had to run `prisma generate` by hand, and whoever forgot it worked with types that no longer matched the models.

[^POS-67342]: **POS-67342.** The plugin for the build tool must emit when the development server starts and whenever the source or the config changes. *Applies to:* Every build tool with a plugin, such as Vite, and only while its development server runs: for a production build, `contract emit` is run separately. It waits briefly, so that several changes give one run. If a TypeScript source imports an installed package or a CommonJS file, a change there needs a restart, and with Vite on Bun a change in any imported file does. Without a plugin, developers run `contract emit` themselves. *Why:* [Supported platforms](../supported-platforms.md#the-emitted-contract-is-the-same-on-every-operating-system-and-nodejs-version)
[^POS-96097]: **POS-96097.** The plugin for the build tool must show the errors of emitting where the build tool shows its own. *Applies to:* Every build tool with a plugin, such as Vite.

The plugin never leaves two files on the disk that come from different versions of the source, because the application imports both.[^POS-20696]

[^POS-20696]: **POS-20696.** The plugin must never leave a `contract.json` and a `contract.d.ts` on the disk that come from different versions of the source. *Applies to:* Every build tool with a plugin.

CI needs a result that doesn't depend on what is on somebody's machine. So the pipeline emits over the committed files, and then checks whether something has changed:[^POS-31151]

[^POS-31151]: **POS-31151.** CI must run `contract emit` again and fail if a committed file changes. *Applies to:* Every project, because somebody may have forgotten to emit or edited the files by hand. Only files that CI has checked in this way can be relied on. *Why:* [What a script can rely on](../command-line/what-a-script-can-rely-on.md#in-a-typical-pipeline-only-db-migrate-changes-a-database), [Data contract](../data-contract.md#emitting-is-deterministic-so-ci-can-check-the-committed-files)

```bash
prisma contract emit
git diff --exit-code
```

Only the committed files that CI has checked in this way can be relied on ([ADR 008](../../../architecture%20docs/adrs/ADR%20008%20-%20Dev%20Auto%20Emit%20CI%20Explicit%20Emit.md)).[^POS-31151]

## Prisma 8 can use a Prisma 7 schema as its contract source

A project on PostgreSQL that still runs Prisma 7 can name its present `schema.prisma` in the config of Prisma 8.[^POS-92082] This is meant for the transition. It is offered as long as Prisma 7 is supported ([Versions and support](../../../oss/versioning.md#supported-versions)).[^POS-92082] When the project stops running Prisma 7, it converts its schema to the language of Prisma 8.[^POS-92082]

[^POS-92082]: **POS-92082.** A project that still runs Prisma 7 must be able to name its `schema.prisma` as the source of its contract for Prisma 8, as long as Prisma 7 is supported. *Applies to:* Projects on PostgreSQL, for the transition only. On MongoDB, the same applies to the schema of a Prisma 6 project. When the project stops running Prisma 7, it converts its schema.

Until then, Prisma 7 goes on changing the database, and Prisma 8 works with it as it is. During this time, the old schema is the only description of the database that is always up to date. So Prisma 8 reads this one, and the project has no second one to keep in step.

Each part of the old schema is either described exactly as it is in the database, or refused with a message that says what to change.[^POS-73440] Nothing is approximated or silently left out, not even an index that is unnecessary.[^POS-73440] A contract that describes the database wrongly would be noticed only later, in production ([ADR 252](../../../architecture%20docs/adrs/ADR%20252%20-%20An%20earlier%20Prisma%20version's%20schema%20is%20a%20contract%20source.md)).

[^POS-73440]: **POS-73440.** Each part of the schema of an earlier Prisma version must be described exactly as it is in the database, or refused with a message that says what to change. *Applies to:* The schema of a Prisma 7 project, or on MongoDB of a Prisma 6 project, as a contract source. Nothing is approximated or left out silently, not even an unnecessary index.
