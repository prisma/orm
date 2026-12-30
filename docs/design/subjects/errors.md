---
type: Subject Page
title: "Errors"
description: "What an error contains, its codes, what its text may advise, and how the code reports failures and bugs. For example: an error must have a code. Which errors one part reports, and when, belongs to that part."
x-belongs-to: /design/overview.md
---

# Errors

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Overview](../overview.md). <!-- recall -->

This section explains how Prisma ORM treats what goes wrong. The rules in full stand in [Error Handling](../../Error%20Handling.md), and the form of an error in [ADR 239](../../architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md).

## The design

**The goals:** errors work the same across all packages and planes. They are actionable: they say why something happened and what to do. Bugs keep their stack traces. And boundaries are predictable, with stable codes, deterministic output and consistent exit codes.

### Four things are kept apart

| | What it is | Example | What the code does |
| --- | --- | --- | --- |
| **Failure** | An expected outcome where a condition isn't met. The caller can fix it | Invalid input, or a feature whose capability the contract doesn't require | A structured error with a stable code |
| **Operational error** | An expected fault of an external system, and no bug in Prisma. Often transient | The database refuses the connection | Lower layers throw it on; a boundary translates it to a structured error, and keeps the original as its cause |
| **Finding** | What a command was asked to look for. The command did its job | `migration check` finds a hash that doesn't match | Data in the result, with an exit code that the command documents. It is never thrown |
| **Bug** | An invariant is broken, and the system can't reliably continue | A branch that should be impossible | Fails fast with an `InvariantError`, and is never disguised as an expected failure |

**What tells them apart:** can the caller reasonably continue, or act on a fix? Then it is a failure. Was finding this the job? Then it is a finding. Does it come from the driver, the network or the database? Then it is an operational error. Is the state invalid? Then it is a bug.

### Principles

- **Returning a result is a policy for boundaries, and not a rule for every function.** Inside a package, code may throw a structured error to stop early and keep its context. At the edge of the system, such as a command, the migration runner or a public entry point, an expected failure becomes a returned result, so that applications, commands and agents can handle it. A stream of rows throws.
- **Catch only what you intend to handle.** Unknown errors aren't wrapped, and fail fast. Only the outermost boundary, such as a command, reports whatever reaches it.
- **Codes are what programs match on,** and never the text. The namespace of a code answers "what went wrong", and not "which package said so".
- **An error is recognized by its form, and not by its class,** because it has to survive a network, two copies of a library, and the boundary between planes.
- **What to do next is data, not prose.** Agents would otherwise have to take a sentence apart to find a command in it.
- **What an error carries is safe to pass on.** Its data must be redaction-safe, and secrets are excluded ([ADR 239](../../architecture%20docs/adrs/ADR%20239%20-%20Errors%20are%20structural%20envelopes%20with%20dotted%20namespace%20codes.md)). When a value from the database can't be decoded, the message of the error and its preview of the value are redacted ([ADR 030](../../architecture%20docs/adrs/ADR%20030%20-%20Result%20decoding%20%26%20codecs%20registry.md)).
- **Advice follows the principle [Advice the user can follow](../principles.md#advice-the-user-can-follow-a-warning-advises-only-what-its-reader-can-do).**

### Warnings while a contract is built

Code deep inside a build can have advice for the user, for example that comparing the body of a policy by its text is unreliable. If it printed this on the spot, a contract with fifty such policies would print fifty walls of text, and nothing could group them or drop duplicates.

So the code that notices something passes on a complete warning, and doesn't format it for display. The layer that runs the build collects the warnings, and shows them together, once for each build. A group with only a few members shows each warning in full. A larger one becomes a single warning: how many there are, one summary, and the name of each object. Each side stays ignorant of the other: the code that warns doesn't know how warnings are shown, and the framework doesn't learn the vocabulary of a family or a target.

- **Use this for advice that the build survives,** if it has to reach the user at a boundary that the code can't see, and there can be many of the kind.
- **Fatal problems throw.** And an error with a place in the schema is a diagnostic: it names the place and stops the build, while a warning names an object and advises.
- **The summary of a group must be true of each of its members.** So warnings are grouped only if they have the same code and the same summary. The limit applies to each group, so many small groups can still add up to a long list. This is a deliberate trade: a summary that says something wrong about one of its members is worse than a longer list.
- **Every warning that was passed on is shown.** Whatever carries warnings must be generic, because one that knows a certain kind drops the others silently.
- **Collecting is optional.** Code that finds nobody collecting still gives its warning.

## More rules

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
