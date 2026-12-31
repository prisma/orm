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

- [Principles](design/principles.md): The ideas on which Prisma ORM is built, each with its reason and, for some, its price: it works from a contract and from plans, tells users what it does and what is wrong, lets them work with models across databases, and is extended by packages. For example: every part works from one contract, and a warning advises only what its reader can do. How the parts work together is on Overview.

**Glossary**

- [Glossary](design/glossary.md): What each term of Prisma 8 means, and which name documents, commands, error messages and public APIs use for it: the contract, models, queries, the parts of a stack, capabilities, and how a database moves between contracts. It also has rules that belong to a subject, such as how a command names a contract.

**Subject Page**

- [Overview](design/overview.md): What Prisma ORM consists of and how its parts work together, from a model to the result of a query: the contract, migrations, plans, the runtime, the core and what is built around it, the two planes, and what every part has to serve. For example: every query becomes a plan before it runs. The ideas behind all this, with their reasons, are on Principles.
  - [Command line](design/subjects/command-line.md): How the commands of Prisma ORM are designed, for a person, a script and an agent alike: their names, setting up a project, the config, questions and consent, output, JSON and exit codes. Also how a program does the same work without a command, what the commands leave to others, and what they report to Prisma. For example: `--yes` never agrees to a loss of data. Which command to use for a migration belongs to "Migrations", and the form of an error to "Errors".
  - [Data contract](design/subjects/data-contract.md): What the agreement between an application and its database says, how it is written, emitted, identified and verified, and why it is designed this way: models, relations and how they are stored, value objects, namespaces, required capabilities, hashes. For example: whatever would need a migration changes the storage hash. The structure of the file, the steps of emitting and the Prisma Schema Language stand on the pages below. Single types of values belong to "Types and values", and how a database comes to satisfy a contract belongs to "Migrations".
  - [Databases](design/subjects/databases.md): How Prisma ORM works with databases that differ: what a database target consists of, what a family is, how a query finds out what a database can do, who writes the statement and who sends it, and what somebody has to write to add a database. For example: the adapter writes the SQL, and no shared code asks which database it is working with. How a database differs in one respect, such as its migrations, belongs to the subject of this respect, and which versions are supported belongs to "Supported platforms".
  - [Declined features](design/subjects/declined-features.md): What Prisma ORM will not offer, why, and what to use instead. For example: there is no preview of a deploy without the database, and a dry run with a read-only role takes its place. Read it before you propose a feature, or judge a request for one.
  - [Errors](design/subjects/errors.md): What an error of Prisma ORM tells a person, a program or an agent: the kinds of errors, their fields and codes, what stays the same between versions, what it may advise, when a mistake is found, how the errors of SQL databases arrive, what is a bug, a finding or only a warning, and which data is safe to pass on. For example: no error advises the user to reset a database. Which errors one part has belongs to the page on that part, and how a command prints them to "Command line".
  - [Extensions](design/subjects/extensions.md): What an extension can add to Prisma ORM: types in the contract, functions in queries, operations and tables in migrations, and conversion of values in the running application. Also how an application adds one, what an extension can't replace, and how packages for Supabase and for libraries such as Better Auth work. For example: a function of an extension is used like a built-in one, but can't replace one. How an extension's tables are kept apart belongs to "Contract spaces", and how somebody writes the support for another database to "Databases".
  - [Migrations](design/subjects/migrations.md): How changes to a database are planned, reviewed and run with Prisma ORM, and why it is designed this way. For example: a migration that doesn't do what it promises can't change the signature. What a planner may decide, how a run behaves in detail and how the commands are named stand on the pages below.
  - [Packages and layering](design/subjects/packages-and-layering.md): How the code of Prisma ORM is divided into internal packages, which of them may import from which and why, how a check compares the imports with these rules, and which packages are published on npm, for whom, with which names and versions. For example: the code for commands and the code that runs queries never import from each other. What target, adapter and driver do belongs to "Databases", and how somebody writes an extension to "Extensions".
  - [Queries](design/subjects/queries.md): The three ways to write a query with Prisma ORM, which are the ORM client, the query builder and raw SQL, what each can express, and the plan that results. For example: a query in the builder or in raw SQL is always one statement, while a call of the ORM client can run several. How a plan is run belongs to "Runtime and middleware".
  - [Runtime and middleware](design/subjects/runtime-and-middleware.md): How Prisma ORM runs a query inside the application, from the creation of the client to the result: the check of the contract signature, the steps that each plan goes through, reading rows, middleware, transactions, prepared statements, broken connections and closing. For example: a contract signature that differs only gives a warning, and never stops the application. What a query means belongs to "Queries", and what the adapter and the driver do to "Databases".
  - [Supported platforms](design/subjects/supported-platforms.md): On which JavaScript platforms Prisma ORM runs and what makes this possible, what it does where platforms differ, in which module format it is published, and how we decide which versions of runtimes, databases and TypeScript are supported. For example: CommonJS isn't supported, and a new feature of a database doesn't raise the oldest supported version. How the serverless client is used belongs to "Runtime and middleware", and how long a release of Prisma ORM is supported to "Versions and support".
  - [Types and values](design/subjects/types-and-values.md): Which type a field can have, how the database stores a value, and as what the application reads it, for numbers, dates, enums, structured data and generated values. For example: a decimal is stored as a numeric column and read as a BigNumber, and a calendar date is read as text. The list of all types is in the reference "Scalar types". What a model or a value object is belongs to "Data contract".

**Policy**

- [Governance](design/policies/governance.md): Who decides on changes to Prisma ORM, and what a contribution has to meet before it is merged. For example, one team of maintainers owns the whole repository, and one of them has to approve each pull request. Decisions on the architecture are recorded in ADRs, which are corrected in place when a decision changes, and each commit is signed off under the Developer Certificate of Origin, without a Contributor License Agreement. How a version is published belongs to "Releases", and what may break to "Versions and support".
- [Releases](design/policies/releases.md): How a version is published, by whom, and how the way there is protected: rights of the CI workflows, provenance, licenses and dependencies of what is published, release notes. For example: only a workflow on the main branch publishes. What a version number says belongs to "Versions and support".
  - [Supply chain](design/policies/releases/supply-chain.md): How the way from the source to a published package is protected. For example, each package declares the license Apache-2.0 and is published with a provenance attestation, no workflow may use `pull_request_target`, and new versions of dependencies wait some days before we take them, except for security updates. Who publishes, and in which steps, belongs to "Releases". How a contribution from outside is judged belongs to "Governance".
- [Versions and support](oss/versioning.md): What a version number and a maturity level say, what stays compatible, how long a version is supported, and which version ranges applications and extensions use. For example, an application built on what is Generally Available upgrades to any later 8.x release without changes, with five exceptions. How a version is published belongs to "Releases". How we decide which versions of databases and runtimes are supported belongs to "Supported platforms".

<!-- recall:end -->
