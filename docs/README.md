# The documents of Prisma ORM

These documents describe the design of Prisma ORM: what it is for, how its parts work together, and why it is built this way. Read them to learn how something works, to extend it, to look for a fault, or to judge a change, also in a case that no rule mentions.

**Begin with the [Overview](design/overview.md), and then open the page of your subject in the [contents](#contents) below.** The page explains the design, with its principles, and what has been decided. It leads to the design docs of its subsystems, to the decision records (ADRs), which give the reasons for single choices, and to guides. Read the design first, because a single decision is easily misread without it.

The first line of each page says whether it is binding. All work on Prisma ORM has to keep to the binding pages. The others explain how to do something, or how the code works.

| You want to | Open |
| --- | --- |
| Propose a feature, or judge a request for one | [Declined features](design/subjects/declined-features.md), and then [direction fit](oss/pr-triage.md#step-5--direction-fit) |
| Set up the repository, and run the tests | [Getting started](onboarding/Getting-Started.md) |
| Look up an error code | [Error reference](reference/error-reference.md) |
| See what a release has changed | [Release notes](releases/README.md) |
| Report a vulnerability | [Security policy](../SECURITY.md) |
| Learn how migrations work, for example, or judge a change to them | [Migrations](design/subjects/migrations.md), and likewise the page of any other subject |
| Record or change a decision | [Governance](design/policies/governance.md#where-a-decision-is-written-down) |
| Change a page in this folder | [How to search for decisions and record them](onboarding/Knowledge-Base.md) |

<!-- recall:begin -->

## Contents

**Purpose**

- [Purpose](design/purpose.md): What Prisma 8 is for: a small core around the data contract, in which everything else is an extension. For whom it is: developers, software agents, teams that come from Prisma 7, and authors of extensions. What it optimises for and what not, such as CommonJS, and what nobody should assume, such as that a missing feature is unwanted.
  - [Vision](design/00-purpose/vision.md): Where Prisma ORM is going, in two parts. The values are what every design has to weigh: for example, nothing in the core that an extension can provide, code that is explicit and never magical, and one interface that is familiar across databases. The durable themes are where the maintainers invest: databases in their order, the contract, queries, migrations, extensions, agents, tools and the way from Prisma 7.

**Principles**

- [Principles](design/principles.md): What every design in every part of Prisma ORM has to weigh, and can achieve more or less. For example: the core stays small, and the code for one database stands outside it. A rule that a design either keeps or breaks belongs to the page of its subject.

**Glossary**

- [Glossary](design/glossary.md): What each term of Prisma 8 means, and which name documents, commands, error messages and public APIs use for it: the contract, models, queries, the parts of a stack, capabilities, and how a database moves between contracts. It also has rules that belong to a subject, such as how a command names a contract.

**Subject Page**

- [Overview](design/overview.md): The main concepts of Prisma ORM, and how its parts work together. For example: every part works from the data contract. A rule for only one part belongs to the subject of that part, and what every design has to weigh belongs to Principles.
  - [Command line](design/subjects/command-line.md): What all commands have in common: input, output, questions to the user, exit codes. Also `init`. For example: no command approves a build script for the user. A rule on the commands for one subject belongs to that subject.
  - [Data contract](design/subjects/data-contract.md): What a contract says, and how it is written, emitted, stored in files and compared: models, relations, value objects, namespaces, the TypeScript builders, hashes, the capabilities that a contract requires. For example: a contract lists each capability that it requires, and there is no default. Single types of values belong to "Types and values", and how a database gets to match a contract belongs to "Migrations".
  - [Databases](design/subjects/databases.md): What Prisma needs from the code for one database: target, adapter, driver, how they are described and put together, and what the code for all databases may ask of them. For example: the adapter writes the SQL, and query code doesn't. How a database differs in one respect belongs to the subject of this respect, and which versions are supported belongs to "Supported platforms".
  - [Declined features](design/subjects/declined-features.md): What Prisma ORM will not offer, why, and what to use instead. For example: there is no preview of a deploy without the database, and a dry run with a read-only role takes its place. Read it before you propose a feature, or judge a request for one.
  - [Errors](design/subjects/errors.md): What an error contains, its codes, what its text may advise, and how the code reports failures and bugs. For example: an error must have a code. Which errors one part reports, and when, belongs to that part.
  - [Extensions](design/subjects/extensions.md): What a Prisma extension may contribute and rely on, also in its contract (contract spaces). Integrations with other libraries and services, such as Supabase. For example: the contract of an extension can't refer to models of the application. The names of its packages belong to "Packages and layering".
  - [Migrations](design/subjects/migrations.md): How a change of the contract reaches a database, and why it is designed this way: the principles, the model (contracts, migrations as edges between them, their graph, the signature in the database, contract spaces), how a migration is planned and run, and the rules for its commands. For example: no recovery resets a database. When to use `db update` instead belongs to "Changing a database", and what a contract can say to "Data contract".
  - [Packages and layering](design/subjects/packages-and-layering.md): Which packages there are, also for extensions: what they are called, contain, declare and export, and what they may import. For example: packages contain ES modules only. At which level a package is released belongs to "Versions and support".
  - [Queries](design/subjects/queries.md): What a query can express and what it means, in each lane, which is one way to write it: the query builder, the ORM client, raw SQL. The plan that results. For example: separate lookups are never combined into one. What happens once a query is sent belongs to "Runtime and middleware".
  - [Runtime and middleware](design/subjects/runtime-and-middleware.md): Everything from the moment that a client is created: its options, connections, sending a plan, prepared statements, transactions, middleware, what is logged. For example: a client without a logger writes to the console. What a query means belongs to "Queries".
  - [Supported platforms](design/subjects/supported-platforms.md): On which runtimes, databases and versions of TypeScript Prisma 8 runs, with the oldest supported version, and what an application's `tsconfig.json` has to set. For example, PostgreSQL 15 is the oldest supported version, and Deno isn't supported. The oldest versions of MySQL, MariaDB and SQLite are in ADR 222. How such a minimum may change belongs to "Versions and support", and so does how mature the package for a database is. That packages contain ES modules only belongs to "Packages and layering".
  - [Types and values](design/subjects/types-and-values.md): Which scalar types there are, what they are called, how a value is converted between database and application (codecs), and how values are generated and defaulted. For example: a scalar type is named after what the database stores.

**Policy**

- [Governance](design/policies/governance.md): Who decides on changes to Prisma ORM, and what a contribution has to meet before it is merged. For example, one team of maintainers owns the whole repository, and one of them has to approve each pull request. Decisions on the architecture are recorded, and each commit is signed off under the Developer Certificate of Origin, without a Contributor License Agreement. How a version is published belongs to "Releases", and what may break to "Versions and support".
- [Releases](design/policies/releases.md): How a version is published, by whom, and how the way there is protected: rights of the CI workflows, provenance, licenses and dependencies of what is published, release notes. For example: only a workflow on the main branch publishes. What a version number says belongs to "Versions and support".
  - [Supply chain](design/policies/releases/supply-chain.md): How the way from the source to a published package is protected. For example, each package declares the license Apache-2.0 and is published with a provenance attestation, no workflow may use `pull_request_target`, and new versions of dependencies wait some days before we take them, except for security updates. Who publishes, and in which steps, belongs to "Releases". How a contribution from outside is judged belongs to "Governance".
- [Versions and support](oss/versioning.md): What a version number and a maturity level say, what stays compatible, how long a version is supported, and which version ranges applications and extensions use. For example, an application built on what is Generally Available upgrades to any later 8.x release without changes, with five exceptions. How a version is published belongs to "Releases". Which versions of databases and runtimes are supported today belongs to "Supported platforms".

<!-- recall:end -->
