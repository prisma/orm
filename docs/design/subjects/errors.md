---
type: Subject Page
title: "Errors"
description: "What an error contains, its codes, what its text may advise, and how the code reports failures and bugs. For example: an error must have a code. Which errors one part reports, and when, belongs to that part."
x-belongs-to: /design/overview.md
---

# Errors

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

Every error for users has a code such as `MIGRATION.HASH_MISMATCH` ([ADR 239](../../architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md)). Whoever handles a result looks at `ok`, and at this code if it is an error ([ADR 245](../../architecture%20docs/adrs/ADR%20245%20-%20Errors%20are%20structured%20at%20origin%3B%20results%20carry%20one%20ok%20discriminator.md)).

- **The code that detects a failure builds the whole error,** with its cause and what to do next ([ADR 245](../../architecture%20docs/adrs/ADR%20245%20-%20Errors%20are%20structured%20at%20origin%3B%20results%20carry%20one%20ok%20discriminator.md)).
- **No error advises resetting or dropping a database** ([ADR 307](../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md)), or changing the policies of a database or a ref ([ADR 334](../../architecture%20docs/adrs/ADR%20334%20-%20A%20person%20changes%20the%20policies%20a%20ref%20declares%20by%20hand%20or%20with%20migration%20ref%20policy.md)).
- **There are no numbered codes such as `P2002`** ([ADR 305](../../architecture%20docs/adrs/ADR%20305%20-%20Prisma%208%20has%20no%20P2002-style%20error%20codes.md)).

The [error reference](../../reference/error-reference.md) lists the published codes. It isn't binding.

<!-- recall:begin -->

## More on this subject

**ADR**

- [ADR 239: Errors are structural envelopes with dotted namespace codes](../../architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md): Every error for users has a code such as `MIGRATION.HASH_MISMATCH`, from a closed list of namespaces, and is recognized by its fields and not its class. It advises by typed `nextActions`, not prose. Problems that a command was asked to find are results with an exit code from 4 to 99, not errors. Bugs throw `InvariantError` and exit 1. A published code is removed only with a record.
- [ADR 245: Errors are structured at origin; results carry one ok discriminator](../../architecture%20docs/adrs/ADR%20245%20-%20Errors%20are%20structured%20at%20origin%3B%20results%20carry%20one%20ok%20discriminator.md): The code that detects a failure builds the whole error, with its own code, cause and next actions. No default or catch-all code exists: an error that nobody named is a bug. Consumers branch on `code` only. Every operation returns a `Result` with `ok`, and no other field says whether it succeeded. A check may say what it found in `outcome`. Special errors extend the one base class.
- [ADR 305: Prisma 8 has no `P2002`-style error codes](../../architecture%20docs/adrs/ADR%20305%20-%20Prisma%208%20has%20no%20P2002-style%20error%20codes.md): Prisma 8 doesn't have the numbered error codes of Prisma 7, such as `P2002`, and never will. Use the `code` of the error instead, which is a name with a dot, as ADR 239 describes. Code that handles errors of Prisma 7 by number has to be rewritten.

**Undivided Page**

- [Error Handling: Failures, Operational Errors, and Bugs](../../Error%20Handling.md): Decides how code tells expected failures, faults of external systems and bugs apart, and what it does with each: a structured error, a `Result` at the edge of the system, or an `InvariantError`. A plain `throw new Error` is banned. Also explains the `Result` type, and where commands, planning and execution build their errors.

**Pages of other subjects that concern this one**

- [ADR 307: No recovery resets or drops a database](../../architecture%20docs/adrs/ADR%20307%20-%20No%20recovery%20resets%20or%20drops%20a%20database.md) (Migrations): No error, document or skill advises resetting or dropping a database to repair it, not even if its data is disposable, and Prisma 8 has no command for this. A database is always moved: by `db update` if its migration history doesn't need to be kept, otherwise by migrations that somebody has written. The change policy recorded in the database says which of the two applies.
- [ADR 320: Databases record a change policy and a data protection policy](../../architecture%20docs/adrs/ADR%20320%20-%20Databases%20record%20a%20change%20policy%20and%20a%20data%20protection%20policy.md) (Migrations): Each database records whether migrations, or `db update`, `db init` and `db sign`, may change it, and whether it may lose data or widen access. Commands obey, except `db sign --force`. A ref declares the policies that its database should have. If they differ, the command refuses, and only `--permit-policy-change` writes the ref's policies. No error offers this flag unless the user gave it.
- [ADR 334: A person changes a ref's policies, by hand or with `migration ref policy`](../../architecture%20docs/adrs/ADR%20334%20-%20A%20person%20changes%20the%20policies%20a%20ref%20declares%20by%20hand%20or%20with%20migration%20ref%20policy.md) (Migrations): A person changes the policies that a ref declares, in its file or with `migration ref policy set` and `delete`. No other command changes them, and these never connect to a database. No error, output or skill suggests changing a policy, not even to tighten it. Advice says how to fix the refused work, or to report the difference to the database's owner. Reference pages may describe the commands.
- [ADR 341: A set of values that may grow is open, and its type says so](../../architecture%20docs/adrs/ADR%20341%20-%20A%20set%20of%20values%20that%20may%20grow%20is%20open%2C%20and%20its%20type%20says%20so.md) (Versions and support): If users receive one of several values from us, such as an error code, the type says from its first release whether we may add more. If we may, it has a catch-all member (`NonExhaustive`), so users need a default branch, and a new value breaks no build. Other sets grow only in a major version. Values that users only pass in stay a plain union. CI refuses a set that isn't declared.
- [ADR 350: A person changes the invariants a ref requires with `migration ref invariant`, and a promotion keeps both refs' invariants](../../architecture%20docs/adrs/ADR%20350%20-%20A%20person%20changes%20the%20invariants%20a%20ref%20requires%20with%20migration%20ref%20invariant%2C%20and%20a%20promotion%20keeps%20both%20refs%27%20invariants.md) (Migrations): `migration ref invariant add` and `delete` change which data changes (invariants) a ref requires. `add` refuses one that no migration provides. Pointing one ref at another keeps the invariants of both, and advancing a ref adds none. No error or advice suggests deleting an invariant because a deploy was refused, unless it is misspelt: add a migration that provides the data change.

**Pages that aren't binding**

- [Error reference](../../reference/error-reference.md): Every published error code of Prisma ORM, grouped by namespace such as `CONTRACT`, `RUNTIME` and `MIGRATION`: when it is raised, which data the error carries, and what the exit code of a command says. prisma.io publishes this page.

<!-- recall:end -->
