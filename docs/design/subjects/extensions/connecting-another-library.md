---
type: Subject Page
title: "Library integrations"
description: "The design of a library integration, a package that lets a library such as Better Auth store its data through the application's client: the two rules that every such package follows, with their reasons and their price, and who does what. For example: the integration can add missing models to a Prisma schema, but never changes a table. What such a package is, next to an extension, is explained on Extensions."
x-presents: [POS-78727]
x-belongs-to: /design/subjects/extensions.md
---

# Library integrations

> This page is binding. If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Extensions](../extensions.md). <!-- recall -->

A *library integration* is a package that lets a library store its data through the application's Prisma ORM client.[^TRM-923714] Many libraries keep data in the application's database: one for authentication keeps users and sessions, and one for background jobs keeps the jobs. Such a library doesn't talk to the database itself. The application gives it an object through which it stores its data, and the integration builds this object from the client.[^POS-35911]

[^TRM-923714]: **TRM-923714.** **Library integration** A library integration is a package that lets a library, such as Better Auth, store its data through the client of the application; it is no extension, because it adds nothing to Prisma ORM. *Explained in:* [Glossary](../../glossary.md#library-integration), [Extensions](../extensions.md#often-raw-sql-middleware-or-your-own-function-is-enough)
[^POS-35911]: **POS-35911.** A library integration must send every storage call of the library through the application's ORM client, and no SQL statements of its own beside it. *Scope:* Every library integration. The client checks models and fields against the contract, converts the values, and runs inside the application's transactions. A filter of the ORM client may contain a piece of raw SQL.

An integration is no [extension](../extensions.md), because it adds nothing to Prisma ORM and uses only what is there.[^TRM-923714] The first is `@prisma/orm-better-auth`, for the library Better Auth, which signs users in:

```ts
export const auth = betterAuth({
  database: prismaAdapter(db),
  emailAndPassword: { enabled: true },
});
```

Every integration follows two rules, whoever writes it: it uses only packages that Prisma publishes, and the library's tables are described by models in the application's *contract*, the agreement between the application and its database ([ADR 328](../../../architecture%20docs/adrs/ADR%20328%20-%20A%20library%20integration%20uses%20only%20published%20entrypoints%20and%20its%20models%20live%20in%20the%20application%20contract.md)).[^POS-35368][^POS-15032]

[^POS-35368]: **POS-35368.** A library integration must use, of Prisma ORM, only packages that Prisma publishes, and import none of the private packages in its repository. *Scope:* Every library integration, whoever writes it, also Prisma's own. One that is developed in Prisma ORM's repository may use the shared configuration for the build and for TypeScript there. *Explained in:* [What a published package contains](../packages-and-layering/published-packages.md#what-a-published-package-contains)
[^POS-15032]: **POS-15032.** A library integration must bring no contract, no models and no migrations of its own: the tables of the library are described by models in the application's contract. *Scope:* Every library integration, for two more reasons. The application's own models have relations to those of the library, which a client can follow only within one contract, and the library's tables change in the same migrations as the application's. The decision is to be looked at again for a library whose tables are the same in every application, and which the application never changes and never queries through its own client. *Explained in:* [Glossary](../../glossary.md#library-integration), [Extensions](../extensions.md#often-raw-sql-middleware-or-your-own-function-is-enough)

## An integration uses only published packages of Prisma ORM

An integration builds only on the published packages of the framework and of the database family, such as `@prisma/orm-family-sql` for SQL databases, and on the client that the application passes to it. It imports none of the private packages in Prisma ORM's repository.[^POS-35368] It also doesn't depend on the package for one database, such as `@prisma/orm-postgres`.[^POS-84551]

[^POS-84551]: **POS-84551.** The code of a library integration must not depend on the package for one database, such as `@prisma/orm-postgres`. *Scope:* Every library integration. It uses the client that the application passes to it. Its tests may use such packages.

Anybody can therefore write an integration. If Prisma's own integration needed something private, an author outside Prisma couldn't write theirs. When we build ours under the same rule, we find out what the published packages lack. The package is also not tied to our repository, and can move to that of the library without being rewritten.

The price of this rule is that the types inside such a package are loose, because no published type says "a client whose contract lists these models". Its correctness therefore rests on the check of the contract and on its tests.[^POS-17966] And where the published packages lack something, the integration carries a small substitute, and its developer notes record the gap.[^POS-85461]

[^POS-17966]: **POS-17966.** A library integration must compare the application's contract with the models and fields that the library needs as this application has configured it, and report what doesn't fit. *Scope:* Every library integration, wherever the library gives it an opportunity to run the check. It reports missing models and fields, fields of the wrong type, and fields that are optional or required where the library can't work with that. The tests of the integration have to show that it works, too, because the types inside it are loose.
[^POS-85461]: **POS-85461.** Where the published packages lack something, a library integration must carry a small substitute, and its developer notes must record the gap. *Scope:* Every library integration, instead of using something private.

For the library's own packages, there is no such rule: an integration may have to use a part of the library that the library calls internal, and that can change in any release. It then accepts only a narrow range of the library's versions, and is tested with the lowest of them and the newest one against which it was built.[^POS-82449]

[^POS-82449]: **POS-82449.** A library integration that uses a part of the library which the library calls internal must accept only a narrow range of the library's versions, and be tested with the lowest of them and the newest one against which it was built. *Scope:* Every such integration, because such a part can change in any release. It uses the part only where the library provides it, so that without it only this one function is lost. It accepts further versions only when its tests have passed with them.

An integration works only with the databases on which it has been proven correct.[^POS-19318] It refuses a client for any other one, and the error names the database.

[^POS-19318]: **POS-19318.** A library integration must refuse a client for a database on which it hasn't been proven correct, with an error that names the database. *Scope:* Every library integration.

## The library's models are part of the application's contract

The integration brings no models and no migrations.[^POS-15032] If the library needs users, the application's contract lists a model `User`, and the application's own models can have relations to it:

```prisma
model User {
  id    String @id
  email String @unique
  posts Post[]
}

model Post {
  id       String @id
  title    String
  authorId String
  author   User   @relation(fields: [authorId], references: [id])
}
```

The integration brings no contract of its own[^POS-15032], for four reasons ([ADR 328](../../../architecture%20docs/adrs/ADR%20328%20-%20A%20library%20integration%20uses%20only%20published%20entrypoints%20and%20its%20models%20live%20in%20the%20application%20contract.md)):

- **It works through the application's client, and this client reaches only the application's contract.**[^POS-35911] This reason is enough by itself, because every call of the library goes this way.
- **Which tables the library needs depends on the application.** In Better Auth, for example, each plugin that the application turns on adds tables and columns. So no package could bring a contract that is right for every application.[^ASM-625994]
- **The application's own models have ordinary relations to those of the library.** Here, a query can load a user together with their posts. If `User` were in the contract of a package, the ORM client couldn't follow the relation.
- **The library's tables change in the same migrations as the application's,** and are reviewed in the same way.

[^ASM-625994]: **ASM-625994.** Which tables a library needs can depend on how the application has configured it.

A library whose tables are the same in every application, and which the application never changes and never queries through its own client, would be a reason to look at this decision again.[^POS-15032] Tables that a package brings with a contract of its own may fit this case better, as they do for the tables in which Supabase keeps its users.

## The integration checks the contract, and adds missing models on request

**The integration compares** the contract with the models and fields that the library needs in this application.[^POS-17966] It finds missing models and fields, fields of the wrong type, and fields that are optional or required where the library can't work with that.

**The integration reports** a problem wherever the library gives it an opportunity to run the check. The library then stops, with a message that says what to add or to change, and shows the lines for the Prisma schema.[^POS-48672]

[^POS-48672]: **POS-48672.** If the contract doesn't fit the library, the integration must stop the library with a message that says what to add or change, and shows the lines to add to the Prisma schema. *Scope:* Every library integration, wherever the library gives it an opportunity to run the check. The exception is the command with which the developer asks for the missing models: if the integration can add everything, it does so instead. The lines are in the Prisma Schema Language, also if the contract is written in TypeScript.

**The integration adds what is missing** if the developer asks for it.[^POS-16727] Libraries of this kind usually have a command that generates their tables. Under this command, the integration writes into the Prisma schema. It only adds lines, and leaves every line that the developer has written as it is. If something other than an addition is needed, or if it can't find the right place for all of them, it writes nothing, and says what has to be changed.[^POS-58227] This works only if the models are written in the Prisma Schema Language of Prisma 8. For a contract in TypeScript, or one read from the schema of an earlier version, it writes nothing and shows what to add.[^POS-58227]

[^POS-16727]: **POS-16727.** A library integration may write into the Prisma schema only if the developer asks for it, and then must only add lines and leave every existing line as it is. *Scope:* Every library integration, for a contract that is written in the Prisma Schema Language of Prisma 8. A contract in TypeScript, or one read from the schema of an earlier Prisma version, is never edited.
[^POS-58227]: **POS-58227.** If something other than an addition is needed, or the right place can't be found for all additions, a library integration must write nothing and say what has to be changed. *Scope:* Every library integration that is asked to add models. It also writes nothing if the contract is written in TypeScript or read from the schema of an earlier Prisma version: the developer then adds the equivalent lines by hand.

**The integration never changes the tables of the database.**[^POS-78727] After the models have been added, the developer runs `contract emit`, and then `db update` or a migration. The integration doesn't do this for them, because both belong to the way in which this application changes its database.

[^POS-78727]: **POS-78727.** A library integration must never change the tables of the database, nor run `contract emit`, `db update` or a migration for the developer. *Scope:* Every library integration, because this belongs to the way in which the application changes its database.

The integration compares with the emitted contract, but edits the contract source, the file with the models, so the two differ until the contract is emitted again. If the library's command is run a second time before that, it refuses, and says that the contract has to be emitted first.[^POS-54728]

[^POS-54728]: **POS-54728.** If models were added and the contract hasn't been emitted since, a library integration must refuse to add models again, and say that the contract has to be emitted first. *Scope:* Every library integration, because it compares with the emitted contract but edits the source.

## The application's developers change the library's models and tables

The developers of the application emit the contract with the library's models, and change the database.[^POS-73248] The library decides which models it needs, and the integration and Prisma ORM do the rest:

[^POS-73248]: **POS-73248.** The application must own the library's models and their tables: it emits the contract and changes the database. *Scope:* Every library whose models are in the application's contract.

| Who | What |
| --- | --- |
| The library | decides which models and fields it needs, and stores its data through the integration |
| The integration | turns these calls into calls of the application's client[^POS-35911], compares the contract with what the library needs[^POS-17966], reports what is missing, and adds it if asked |
| The developers of the application | own the contract with the library's models, emit it, and change the database[^POS-73248] |
| Prisma ORM | runs the queries that were planned for this contract, and plans and runs the changes to the database |

An integration names Prisma ORM's packages as *peer dependencies*, so it uses the copies that the application has installed.[^POS-47923] It accepts the [same versions](publishing-an-extension.md) of them as an extension does ([ADR 330](../../../architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package%27s%20version%20and%20an%20API%27s%20name.md)).[^POS-48633][^POS-25242] It needs the tools of Prisma ORM only to find the files of the contract, and loads them only when it is asked to add models.[^POS-88171] So an application that serves requests doesn't load them.

[^POS-47923]: **POS-47923.** A library integration must name the packages of Prisma ORM that it uses as peer dependencies. *Scope:* Every library integration, so that it uses the copies that the application has installed.
[^POS-48633]: **POS-48633.** An extension or a library integration that uses only what is Generally Available must accept all later releases of the same major version of Prisma ORM. *Scope:* Every extension and library integration that Prisma publishes, from the release on that has everything it needs. The exception is a development build, such as `8.4.0-dev.1`, which accepts Prisma ORM's packages only at the exact version of the same build. For those of others, it is a recommendation, because their maintainers decide. *Explained in:* [Publishing an extension](publishing-an-extension.md#an-extension-that-uses-only-generally-available-features-accepts-later-releases), [Prisma ORM's npm packages](../packages-and-layering/npm-packages.md), [Prisma ORM's npm packages: Our extensions accept later releases of the same major version](../packages-and-layering/npm-packages.md#our-extensions-accept-later-releases-of-the-same-major-version)
[^POS-25242]: **POS-25242.** An extension or a library integration that uses a package which isn't Generally Available must accept this package only within one minor version. *Scope:* Every extension and library integration that Prisma publishes, except a development build, such as `8.4.0-dev.1`, which accepts Prisma ORM's packages only at the exact version of the same build. The range names the level, such as `~8.3.0-ea.0`, because `~8.3.0` accepts no version with such a suffix. For packages that are Generally Available, its range stays wide, because it may use an unfinished function of such a package only if the function is on a list that Prisma keeps. Within a major version, names are only added to this list, and those on it keep working. For those of others, all of this is a recommendation, except the list: if they use an unfinished function in a package that is Generally Available, the range for this package should be one such as `~8.3.0`, which still accepts 8.3.1. *Explained in:* [Publishing an extension](publishing-an-extension.md#an-extension-that-uses-only-generally-available-features-accepts-later-releases), [Prisma ORM's npm packages](../packages-and-layering/npm-packages.md#our-extensions-accept-later-releases-of-the-same-major-version), [Extending the runtime](../runtime-and-middleware/extending.md#an-extension-can-prepare-a-connection-before-queries-run-on-it)
[^POS-88171]: **POS-88171.** A library integration must load the tools of Prisma ORM only when it is asked to add models, so that an application that serves requests doesn't load them. *Scope:* Every library integration.
