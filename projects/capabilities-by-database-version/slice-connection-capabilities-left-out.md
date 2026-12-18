# Slice 6: tell a user whose contract leaves out their connection's capabilities

Replaced by [slice-remove-connection-capability-warnings.md](slice-remove-connection-capability-warnings.md), which removes the two warnings this slice built. This file records what was built in prisma/orm#31471.

## The problem

A contract lists the capabilities it requires. A `db.` key is provided by the database's version and a `conn.` key by the connection (the adapter and the driver). A user who writes only the database's list, such as `capabilities { +postgres17 }`, gets a contract in which features that need the connection, such as `transaction()`, are unavailable, although their driver may provide them. Today nothing tells them so until they call the feature and are refused.

## Two warnings, each going by what it knows

The config's driver is the one that migrates; an application may run on any driver. So neither check assumes the other's knowledge.

### At emit: the contract requires no connection capability

When a contract source loads and the contract's `requiredCapabilities` has no `conn.` key, the commands that load the source report a warning (a `ContractSourceDiagnostic` with severity `warning`, as `CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED` is reported today). It is in the form of the unavailable-feature messages: it names the problem and its fix, and never says the contract "requires no" something.

> Features that need the connection, such as `transaction()`, are unavailable: your contract declares no dependency on any connection capability. To enable them, add `+postgresDriver` to the `capabilities` block in your schema. If your application connects with another driver, include that driver's list instead.

The fix is written where the author writes the list:

- a Prisma 8 schema: the block member (`+postgresDriver`, `+mysqlDriver`, `+mariadbDriver`, `+sqliteDriver`);
- `defineContract` and `prisma7Schema`: the spread in `requiredCapabilities` (`...postgresDriver`), with its import.

Each facade supplies its own driver list name, as it supplies `capabilityMixins` and `defaultRequiredCapabilityLists`. The wrapper that reports it is shared in the SQL family, so the four databases word it the same way. A source that is refused reports nothing.

### When the client starts: the connection provides capabilities the contract does not require

The client knows its real adapter and driver. When they provide `conn.` keys the contract does not require, it warns through `log` (the console when no `log` is given, prisma/orm#31244), beside the existing `CONTRACT.CAPABILITIES_NOT_PROVIDED` warning, and is turned off with it by `verifyContractSignature: false`. It names each key and says what to add:

> This client's connection provides `conn.interactiveTransactions`, which your contract declares no dependency on, so the features that need it are unavailable. To enable them, add it to your contract's required capabilities.

## Not in this slice

- A way to say an omission is deliberate (slice 7). Until then both warnings fire for such a user at every emit and every start.
- Removing the release candidate stopgap. It is item 31 of `planning/rollout-8.0.md` (branch `planning/prisma-8-ga`, owner buckbeak-90), which points at the plan's section "Before 8.0: remove the release candidate stopgap". This slice's PR changes that plan row to "On the 8.0 release checklist". Close-out must move that section somewhere durable (the rollout item itself, or the docs) before deleting the project folder, and update the rollout item's pointer.

## Done when

- Emitting a PostgreSQL, MySQL, MariaDB and SQLite Prisma schema whose block lists only the database's mixin warns with that database's driver block member; a `defineContract` source warns with the spread and import; a contract with any `conn.` key warns nothing.
- A client whose driver provides a `conn.` key its contract does not require warns once at start naming it; one whose contract requires all of them warns nothing; `verifyContractSignature: false` silences it.
- Tests for each, written first and failing before the change. Docs: the error reference entries for both codes, ADR 335's account of the warnings, and the Prisma 8 skill's capability reference.
