# Design: a Prisma schema lists the capabilities its contract requires

Status: agreed with Will on 2026-12-16. Not built. Like every design here, it is our best effort: the purpose is fixed, and the mechanism is open to challenge with evidence found while building it.

## The problem

A contract written in TypeScript lists the capabilities it requires in its own source:

```ts
export const contract = defineContract({
  requiredCapabilities: [...postgres17, ...postgresDriver],
  // models…
});
```

A contract written in the Prisma schema language cannot. Its list is written in the config, beside the path to the file (`contract: { path, requiredCapabilities }`). That entry was always a stopgap ([ADR 335](../../docs/architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)): the contract file should state what the contract requires.

## The syntax

A `capabilities` block. Its normal form lists capability keys, one per line, as an enum lists its members:

```prisma
// use prisma-8

capabilities {
  db.checkConstraint
  db.lateral
  db.returning
  conn.interactiveTransactions
}
```

The block's members are the contract's required capabilities, stored in `contract.json` as `requiredCapabilities`, exactly as `defineContract` stores its list.

Writing every key by hand is the normal form, not the usual one. Prisma supplies the same named lists the facades export to TypeScript authors (`postgres15` to `postgres18`, `postgresDriver`, `mysql8_4`, `mysqlDriver`, `mariadb10_11`, `mariadbDriver`, `sqlite3_38`, `sqliteDriver`) as mixins ([ADR 269](../../docs/architecture%20docs/adrs/ADR%20269%20-%20PSL%20mixins.md)), so the usual block is:

```prisma
capabilities {
  +postgres17
  +postgresDriver
}
```

`+postgres17` means what every inclusion means: the mixin's members, written at that place. A schema that uses it emits the same contract as one that writes the keys inline.

## Why mixins

Every rule a capability list needs is already a rule of mixins, so the block adds no syntax of its own beyond dotted members:

- **A key provided twice is an error.** `+postgres17` and `+postgres18` together are reported at the second inclusion, because both provide the same keys.
- **There is no override or exclusion.** To leave a key out of a version's list, the author writes the keys, or declares their own `capabilities mixin` and includes that. This is the TypeScript route's `filter`.
- **A mixin cannot include a mixin**, which Prisma's flat lists never need.

## How it is built

The detailed spec is [slice-psl-capabilities-block.md](slice-psl-capabilities-block.md), revised after an architect review and a principal-engineer review. In short:

- `capabilities` is a keyword of the schema language, like `types`, with its own grammar for keys. Each family reads it or refuses it.
- The facade supplies its lists as data, not schema text, through the contract source (`prismaContract`), not the stack. They are looked up where contributed types are, and the keys they place are anchored at the inclusion in the author's file.
- The list may be in the schema or the config, not both. When it is in neither, the facade's rule (the PostgreSQL default until 8.0, a refusal elsewhere) is applied after the schema is read.

## Records to update

ADR 335 ("How the list is written and where", the At a glance), ADR 269 (supplied mixins), `docs/reference/capabilities.md`, the error reference entries that tell a Prisma schema author where to write the list, the facade READMEs, the Prisma 8 skill, and the examples whose config entry carries the list, which move it into their schema.

## Alternatives considered

- **A list field in a block (`requiredCapabilities = [postgres17, postgresDriver]`).** Needs no framework change, but invents its own way to name a set of members where the language already has one.
- **A `contract { }` block.** In a file that is the contract, the name says nothing.
- **A `requires { }` block.** It reads as a sentence, but could mean anything.
- **Supplied mixins as namespace members.** Breaks ADR 269's rule that a mixin is a member of the namespace it is declared in.
- **A `database { version = 17 }` block.** The earlier draft. ADR 335 replaced a stated version with the list.
- **The SQL family registers `capabilities` as a contributed block.** Contributed blocks lower to entities in a namespace, and a block with no name is dropped by the symbol table today. Required capabilities are a field of every contract, so the keyword belongs to the language, as `types` does.
- **Supplied mixins rendered to schema text and parsed.** Puts a file the author cannot open into every position lookup, and ADR 262 says a producer that holds values builds them directly.
- **Supplied mixins carried by the stack (target and driver components).** The configured driver would decide what `+postgresDriver` means, and ADR 335 says the config's driver has no say in what the application requires.
