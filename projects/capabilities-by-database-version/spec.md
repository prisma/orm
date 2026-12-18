# Spec: capabilities by database version

The reasoning, the scenarios and the prior art behind this spec are in [design-notes.md](design-notes.md) and [2026-11-25-capability-prior-art.md](2026-11-25-capability-prior-art.md). This file states what the project delivers. The design is our best effort and strong guidance, not a fixed specification: the purpose in section 1 is fixed, and the mechanisms are open to challenge with evidence.

## 1. Purpose

An application states in its contract which capabilities it requires, and three things are then true:

1. **The requirements describe the user's real environment.** The author writes the list of capabilities the contract requires, from the set a database version provides and the set a connection provides. A feature that needs PostgreSQL 17 is available to a project that requires 17's set and absent, at type-check, from a project that requires 16's.
2. **A signed database provides them.** Signing checks the database against the contract's requirements before it writes the signature. Signing succeeds only if the database's version provides every database capability the contract requires. The signature is then the database's promise to satisfy the contract, and it is the only check of the database the client makes.
3. **The assembled stack provides the rest.** The adapter and driver given to the client are checked against the contract's connection capabilities at compile time and when the client's runtime is created, on first use.

Capabilities are dependencies, and the words follow dependency managers: a database version or a connection **provides** a capability, and a contract **requires** it.

Most of this is already what the subsystem docs describe ([Data Contract](../../docs/architecture%20docs/subsystems/1.%20Data%20Contract.md), [Adapters & Targets](../../docs/architecture%20docs/subsystems/5.%20Adapters%20%26%20Targets.md), [Runtime & Middleware Framework](../../docs/architecture%20docs/subsystems/4.%20Runtime%20%26%20Middleware%20Framework.md)). The code does not do it. Writing the list from a version's set is the new part.

## 2. Why before GA

The change is not an addition. Contracts gain or lose capability flags, so profile hashes change and signed databases are signed again. The runtime stops turning on capabilities the contract does not list. The contract's source gains a required list. After `8.0` each of these would need a major version.

It also blocks other GA work: the stored-format work on contract hashes, and the decision on the facade's exported names.

## 3. What a capability flag is

A capability flag is a yes-or-no fact about the environment that a query client reads to decide what it offers or how it writes a query. Adding operations or data types is not a capability; that goes through the operation registry and the codecs.

Each flag is declared by the component that knows the fact:

| Fact | Declared by | Example |
| --- | --- | --- |
| What the database provides, by version | Target | `MERGE … RETURNING` from PostgreSQL 17 |
| What the connection provides | Driver | Interactive transactions |

A connection capability is a fact about the whole path to the database, not only the driver, so the author includes the list for their connection path. For every path Prisma supports today, including a pooler in transaction mode, which gives a client one server connection for the whole of a transaction, that is the driver's exported set. A pooler in statement mode, which disallows transactions of more than one statement, is a path that provides no interactive transactions; Prisma supplies no list for it. No target has a capability that is a fact about its adapter.

This replaces the recorded position that capabilities are reported by the adapter and not defined by the target.

## 4. Requirements

### 4.1 The contract

- The author writes one list, `requiredCapabilities`, and everything the contract requires is in it. From `8.0` nothing is implied and there is no default. A list that is written must not be empty, and each entry must be a capability key, `db.` or `conn.` followed by a flag.
- **A project on the last release candidate keeps its contract source until `8.0`:** a missing list gets the list `init` writes, and emit warns with the line to add. Its stored files, `contract.json` and the migration snapshots, are rewritten once by the `contract-hash-inputs` upgrade script, which release candidate users run anyway for the new hash rules; a stored file the script has not rewritten is refused with a message that links the error reference, which says how to run it. A test takes a project's files as the release candidate left them and proves both. This covers projects whose config goes through the PostgreSQL package's `defineConfig`; a config assembled by hand with the framework's `defineConfig` follows the upgrade instructions.
- The target holds a table of which database version provides which capability, and exports each version's set. The driver exports the set its connection provides. The author composes the list from them: `requiredCapabilities: [...postgres17, ...postgresDriver]`. A capability is removed by leaving it out.
- The contract stores capability keys. It never stores a database version.
- The destination is the contract's own source. A contract written in TypeScript states the list in `defineContract`. A contract written in the Prisma schema language states it in the config's contract entry, beside the file path, until the schema language has syntax for it; that entry is a stopgap. The interpreter receives one capability list.
- Syntax in the Prisma schema language is designed before the project closes, and preferably built. When it exists, the config option keeps working until the next major version.
- The flags that extensions declare and nothing reads (`pgvector.cosine`, `postgis.geometry`, `paradedb/bm25`) are removed.
- Before `8.0`, in the pull request after the one that builds the list: the stored field is renamed `requiredCapabilities`, and each key is prefixed by its expected provider, `db.` or `conn.`.

### 4.2 `orm init`

- It writes the whole list, from the newest version's set and the driver's, so a new project's requirements are visible in its own file.

### 4.3 Signing

- The verification shared by `db verify`, `db sign` and the signing in `db migrate` checks that the connected database's version provides every database capability (`db.`) the contract requires. It signs only if it does. A capability no known version provides is not provided, and is refused like any other. The connection capabilities (`conn.`) are the client's to check.
- The adapter reads the database's version. Settings that change behaviour are not capabilities: MySQL's driver sets the `sql_mode` it needs on every connection it opens, and refuses a statement while the server reports a mode it does not support.
- A failure states the cause in the user's terms, with both remedies. The failure reaches the CLI as data, and the CLI gives no drift advice for it, nor for other differences in the same run while it stands, because `db update`, `db init` and `db migrate` are refused too:

  > Your contract requires database capabilities first available in PostgreSQL 17 (db.mergeReturning), but this database runs PostgreSQL 15.4. Either upgrade the database, or remove them from your contract's required capabilities.

- A database older than the first row of the target's table fails the same check. The separate minimum server version constants go away or become that first row.

### 4.4 The client

- The client takes no version and no capability list. It offers what the contract requires. It stops merging the capabilities of its stack over the contract's.
- A stack that does not provide what the contract requires fails to type-check where the client is created.
- When the client's runtime is created, on first use, it compares the requirements in `contract.json` with what the stack's components declare, and reports a mismatch the way it reports a signature that does not match, under the same setting:

  > Your contract requires `conn.interactiveTransactions`, which this client's connection does not provide. Remove it from your contract's required capabilities, or connect with a driver that provides it.

- A feature whose capability the contract does not require is unavailable: refused at run time, and a type error where the type system can see the need. Every such refusal has one form:

  > `transaction()` is unavailable: your contract declares no dependency on `conn.interactiveTransactions`. To enable it, add `conn.interactiveTransactions` to your contract's required capabilities.
- The client does not read the database's capabilities at connect time. It compares the signature, as today.

### 4.5 Targets

- PostgreSQL is built first and is the only target GA waits for. Its table covers versions 15 to 18.
- MySQL, MariaDB, SQLite and MongoDB follow the same design, checked against each target's code. They are at Early Access.

### 4.6 Records

- The subsystem docs, the rule on capability ownership, and the decision records on the profile hash and on adapter capabilities are updated in place to describe the result.
- The upgrade instructions and the upgrade skill say what a project changes: write the list, emit, and sign again.

## 5. Scenarios

The thirteen scenarios in [design-notes.md](design-notes.md) are the acceptance cases. The project is done when each is handled as the design says, shown by a test or by manual QA against a real database.

### 5.1 Proof that a contract without its version is enough

The contract stores capability keys and not the version its author stated. That holds only if every message a user gets about a database that is too old can still be written in versions. The project is not done until this is shown, for each place a user can meet the problem:

- signing and the commands that change a database;
- starting the application against a database that was never checked, or was checked for another contract;
- a contract whose capabilities the installed PostgreSQL package's table does not know, such as one emitted by a newer release.

For each, the evidence is the real message, produced by a test or by manual QA, and a judgement of whether a user can act on it without knowing what a capability is.

If any of these can only say which capabilities are missing, the contract must store the stated version. That changes the structure of `contract.json`, so it must be decided and built before `8.0`, not after.

**Settled on 2026-11-26: the message needs no stated version.** It says only what the table shows: "Your contract requires database capabilities first available in PostgreSQL 17 (…), but this database runs PostgreSQL 15.4." Signing checks every database capability the contract requires, and a capability no known version provides fails it: "Your contract requires unrecognized database capabilities (db.someNewThing). They are not provided by any known PostgreSQL version. Remove them from your contract's required capabilities." The client checks the connection capabilities against its adapter and driver, at compile time and when its runtime is created, on first use. The refusal reaches the CLI as data, rendered by the framework ([slice-refusal-as-data.md](slice-refusal-as-data.md)). The remaining evidence is the message at client start against a database that was never checked, or was checked for another contract.

## 6. Out of scope

- How an extension's operation depends on the installed version of a database extension. That belongs to the extension system.
- A profile for a managed service that differs from the version it reports. Signing still catches the difference. Accepting a profile object beside a version value can be added later.
- Detecting the database's capabilities at connect time.

## 7. Known risks

- **The framework domain.** The signing check sits in verification that lives in the framework's tooling. If the check needs a new or changed framework interface, that is raised with the operator before it is built.
- **How the tooling builds the capability list it gives a contract source** has not been read. It decides how much changes outside the facade and the SQL family, and is confirmed first.
- **Hash changes.** Every fixture, example and signed test database changes when the flags move.
