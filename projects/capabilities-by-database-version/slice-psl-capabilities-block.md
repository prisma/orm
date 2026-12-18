# Slice: a Prisma schema lists its required capabilities in a `capabilities` block

Status: both pull requests are merged. The first (the block works, with the language server's support for it) is prisma/orm#31447. The second (init writes the block, the examples move their list into their schema, and the facade READMEs and the Prisma 8 skill teach it) is prisma/orm#31461. Building it, init's path entry became one node, `ContractPathEntry`, in the PostgreSQL package, and MySQL and SQLite give no `contractEntry`, since the CLI's default is the path; the test fixtures that build `prismaContract` themselves keep their list in the source's options. Where the built code differs from the first draft of this spec, the spec below says what was built. The user-facing design, and the framework changes in Mechanism 1 to 3 (the parser keyword, the symbol table and binder, the contract source interface field, the printer and formatter), were agreed with Will on 2026-12-16 ([psl-syntax-design.md](psl-syntax-design.md)). This spec is our best effort: its purpose is fixed, and every mechanism in it is open to challenge with evidence from the code.

## Purpose

A contract written in the Prisma schema language states the capabilities it requires in its own source, as a TypeScript contract does in `defineContract`. The config's `contract: { path, requiredCapabilities }` stops being the place a new project writes them.

Before this work ([ADR 335](../../docs/architecture%20docs/adrs/ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md), "How the list is written and where") the Prisma schema's list was in the config, recorded as a stopgap until the schema language had syntax for it.

## What the author writes

The usual form:

```prisma
// use prisma-8

capabilities {
  +postgres17
  +postgresDriver
}

model User {
  id Int @id
}
```

The normal form, which the usual form means:

```prisma
capabilities {
  db.checkConstraint
  db.defaultInInsert
  // …every key PostgreSQL 17 provides…
  conn.interactiveTransactions
}
```

An author's own set, which leaves one key out:

```prisma
capabilities mixin Postgres17WithoutJsonAgg {
  db.checkConstraint
  // …the keys of postgres17 except db.jsonAgg…
}

capabilities {
  +Postgres17WithoutJsonAgg
  +postgresDriver
}
```

`contract.json` for the first example is the same as for a TypeScript contract that writes `requiredCapabilities: [...postgres17, ...postgresDriver]`: the same sorted list in `requiredCapabilities`, so the same profile hash.

## Behaviour

### The block

- **B1.** `capabilities` is a keyword of the schema language, like `types`. The block has no name: `capabilities Foo { … }` is refused with a message that says to remove the name. Each member is a capability key on its own line, or an inclusion `+<Name>`. Anything else, such as `db.returning = true`, is refused with a message that says to write the key alone.
- **B2.** The block's keys, after inclusions are placed, are the contract's required capabilities, stored sorted and without duplicates as today.
- **B3.** A key is written as two names joined by a dot, the prefix and the capability: `db.returning`, `conn.interactiveTransactions`. Every key Prisma defines has this form; a key with no dot or with two dots cannot be written in the block, which is accepted. A key is never resolved as a reference: `db.returning` is a key even when the schema has a `namespace db`. Keys are not checked against a list of known keys (ADR 335: signing refuses a `db.` key no version provides).
- **B4.** A key the contract gets twice is an error, by ADR 269's rule for members provided twice: written twice in the block, written in the block and included, or included twice. An inclusion that repeats keys gets one diagnostic at the inclusion, listing the repeated keys, not one per key. A key written in the block after an inclusion that provided it is reported at that key. Note for the docs: TypeScript's `[...postgres17, ...postgres18]` is accepted and deduplicated, while `+postgres17 +postgres18` is an error. That is intended.
- **B5.** A block with no keys is refused, as an empty written list is (ADR 335 rule 1).
- **B6.** At most one `capabilities` block per contract, counting every file the contract is read from. When there are more, each block is reported, naming the files of the others, so the result does not depend on the order files are read in. The symbol table reports this, once for every family.
- **B7.** The block is written only at the top level. Inside a `namespace` the parser refuses it, as it refuses `types` there, because required capabilities belong to the whole contract.
- **B8.** Each family's interpreter reads or refuses the block; B1 and B3 to B7 are rules of the language, checked before any family sees the block. The SQL family reads it. MongoDB refuses it with a message that says MongoDB contracts declare no capabilities. The Prisma 7 schema readers refuse it as unsupported, as they refuse mixins.

### Mixins the facade supplies

- **M1.** Each SQL facade supplies, as mixins, the lists it exports to TypeScript authors, under the same names: `postgres15` to `postgres18` and `postgresDriver`; `mysql8_4` and `mysqlDriver`; `mariadb10_11` and `mariadbDriver`; `sqlite3_38` and `sqliteDriver`. Each mixin's keys are the exported list, from the same constant.
- **M2.** A supplied mixin is data: a name, its keys and a one-line description. It is not schema text, and nothing renders it to text or parses it. This follows ADR 262: a producer that holds values builds them directly.
- **M3.** A supplied mixin is not a kind of scope resolution. An inclusion's name is looked up as any name is (the declaring namespace, then the schema's top level); contributed types are never candidates for an inclusion (`Scope.lookup(name, 'inclusion')`). Only when that finds nothing and the name is unqualified does the binder look among the supplied mixins. `Binder.suppliedMixinOf(node)`, given the inclusion's name node, answers which supplied mixin it names; `symbolForNode` has no resolution for it. So a field's type and an inclusion never compete for a name. A schema's own declaration of the same name, of any kind, hides the supplied mixin, as a model named `Timestamptz` hides the contributed type. When the declaration that hides it is not a mixin, the message says what it is and that it hides Prisma's mixin, for example: "`postgres17` here is the model declared in contract.prisma, not a mixin. It hides the mixin Prisma supplies under that name."
- **M4.** A supplied mixin can be included only in a `capabilities` block, by ADR 269's rule that a mixin's keyword must match the including block's.
- **M5.** The keys a supplied mixin places are anchored at the inclusion `+postgres17` in the author's file. Every diagnostic about them, and every position the interpreter records for them, is in the author's file. The keys of a mixin the schema declares keep the mixin's own position, as every mixed-in member does (ADR 269: mixed-in members are shared, not copied).
- **M6.** Supplying a mixin adds nothing to any contract. A contract requires only what its block names.
- **M7.** The facade supplies the mixins through the contract source, not through the stack. The facade passes them to `prismaContract` as an option, as it already passes `enumInferenceCodecs`. Two reasons. First, ADR 335 says the driver declares what its connection provides, and the config's driver is the stack that migrates, which has no say in what the application requires; taking `postgresDriver` from the stack would let the configured driver decide what the name means. Second, the source already exposes per-source facts that the language server reads (`parserOptions`). A config built with the framework's own `defineConfig` and `prismaContract` gets no supplied mixins unless it passes them; each facade's `/config` entry point exports them (`capabilityMixins`) for that. Without them `+postgres17` reports a mixin that cannot be found, and the normal form still works. MariaDB's mixins come through the MySQL components it shares.

### Where the list may be written

- **C1.** `contract: { path, requiredCapabilities }` for a Prisma schema keeps working until Prisma 9.0. Nothing about it changes at 8.0.
- **C2.** The list in the schema only: the schema's list is used.
- **C3.** The list in the config only: the config's list is used, as today.
- **C4.** In both, even with equal lists: an error, `CONTRACT.ARGUMENT_INVALID`, at the block, that names the schema file and the config entry (by its contract path) and says to delete the `requiredCapabilities` line beside the contract path to keep the block. It cannot quote the author's config line: the source sees the list, not the text that wrote it.
- **C5.** In neither: the facade's rule for a missing list, which the provider applies after reading the schema, because only then is it known whether the schema has a block.
  - On PostgreSQL until 8.0: the default list and the warning `CONTRACT.REQUIRED_CAPABILITIES_NOT_LISTED`. The warning now shows the `capabilities` block to add to the schema.
  - On MySQL, MariaDB and SQLite: the refusal, showing the block, at loading the contract source, not at loading the config. Their `defineConfig` accepts a bare `.prisma` path and an entry with no list, so the config loads, and emit and the editor report the refusal at the start of the first schema file. An empty list in the entry is still refused when the config loads.
- **C6.** The provider takes the rule for a missing list as its own option, separate from the author's list, so C4 never counts it. The rule is one of two: a default list with a callback, or a refusal with the facade's message. The provider calls the callback with the final contract at the end of `load`, after the control policy is applied, and the PostgreSQL facade marks that contract and reports the warning there. The SQL family never imports the facade's marker. The ready-source route keeps its rebuild, because the author built `prismaContract(path)` before the facade saw it, and `prisma7Contract` uses the same rebuild record. The rebuild now passes the facade's rule for a missing list and its supplied mixins, never the default as the author's list, so `+postgres17` works on that route too.
- **C7.** The config entry's `requiredCapabilities` becomes optional in every SQL facade's types for a Prisma schema path.
- **C8.** A Prisma 7 schema (`prisma7Schema(path, { requiredCapabilities })`) is unchanged.
- **C9.** The interpreter's own checks during interpretation (`@@check` needs `db.checkConstraint`) read the list the contract ends up with, whether from the block, the config or the default.

### Init, printing and the editor

- **I1.** `prisma orm init` writes the block into a new Prisma schema (`+<newest version>` and `+<driver>`, the lists it writes today), directly after `// use prisma-8`, and writes no `requiredCapabilities` in the config entry. A kept Prisma 7 schema gets the config option as today.
- **I2.** The printer prints the block directly after the `// use prisma-8` marker, before `types {}`. `contract print` prints a contract's stored list in the normal form, every key, so a printed schema emits the same profile hash. It prints no block for an empty list, and refuses a key the block cannot write (B3), naming it. A printed schema whose project keeps its list in the config gets C4's error until one of the two is deleted; the printed block is meant to replace the config's list.
- **I3.** The formatter formats the block, and a formatted schema parses to the same keys.
- **I4.** The language server completes `capabilities` and `capabilities mixin` as declarations, and after `+` in a `capabilities` block both the schema's `capabilities` mixins and the supplied mixin names, leaving out those already included and a supplied one the schema hides. On a key's line it completes the keys the supplied mixins hold. Hover on the `capabilities` keyword says what it declares; hover on an inclusion of a supplied mixin shows its description and lists its keys; a mixin the schema declares hovers as any mixin. Go-to-definition, find-references and rename on a supplied mixin do nothing and do not fail. The block folds, and semantic tokens mark its keyword, inclusions and keys. The block is read with `capabilitiesBlocksOf`, outside `DocumentAst.declarations()`, to keep the published syntax types unchanged, so the walkers that read `declarations()` do not see it.
- **I5.** `contract infer` writing a block is deferred: the schema it reads carries no database version ([the open items](../../docs/follow-ups.md)).

### Messages

- **X1.** Every message that tells a Prisma schema author where to write the list now shows the block. Messages that say "remove them from your contract's required capabilities" are unchanged.

## Mechanism

The building session confirms each place before changing it.

1. **Framework, schema language (`psl-parser`).**
   - Parse: a `capabilities` keyword with its own grammar rule, like `types`. Members are capability keys (their own node, holding the prefix and the name) and inclusions. `KeyValuePairAst` and its readers are not changed.
   - Mixins: `capabilities mixin Name { … }` reads its body by the same rule (ADR 269: a mixin's body is read as the body of a block with its keyword).
   - Symbol table: collects every top-level `capabilities` block of the contract and reports more than one (B6). The parser refuses a block inside a namespace (B7).
   - Binder: takes the supplied mixins (data) beside the contributed types, as a required input of `createBinder` (the contributed types come through its `context`), so no caller can forget them silently; the SQL family's `interpret` checks that its binder was built with its own source's mixins (`assertBinderSuppliesCapabilityMixins`), comparing them by name and keys, in order, because loading the config copies the source's fields. An inclusion that names a supplied mixin is recorded apart from the scope resolutions (M3) and answered by `Binder.suppliedMixinOf(node)` for the inclusion's name node; inclusion binding and placement handle it, and completion, hover, definition, references and rename will read it from there. Placement gives the block a list of keys, each with where it came from: the block's own key node, a declared mixin's key node, or the inclusion node for a supplied mixin's key (M5). B4's diagnostics come from placement.
2. **Framework, contract source interface.** The interface through which the language server and the CLI read a Prisma schema source's per-source facts (where `parserOptions` is exposed today) also exposes the supplied mixins, as a field named for capabilities (`capabilityMixins`), declared in `contract-source-types.ts` and checked by the config loader as `parserOptions` is. The CLI and the editor read files in sorted path order, so "the first schema file" (C5) means the same file in both.
3. **Framework, printer and formatter (`psl-printer`, the formatter).** The print document gains the contract's required capabilities, printed after the marker (I2); the printer takes them as an option (`printPslFromAst(ast, { requiredCapabilities })`) and is built, but `contract print` does not pass them yet, which is the second pull request. The formatter formats the block (I3); it ships with the parser change.
4. **SQL family (`contract-psl`).** `prismaContract` takes the supplied mixins and the rule for a missing list (C6) as options. The interpreter reads the block, applies B5 and C2 to C5, and passes the result on as `requiredCapabilities` (`interpreter.ts`, where `input.requiredCapabilities` is read today).
5. **MongoDB family and the Prisma 7 readers.** Refuse the block (B8).
6. **SQL facades (`9-facade` of postgres, mysql, mariadb, sqlite).** Pass their mixins and their rule for a missing list to `prismaContract`. The PostgreSQL default moves out of `contractConfigFromEntry` and `defaultRequiredCapabilitiesOfReadySource` into the option (C6); the warning renders the block. MySQL, MariaDB and SQLite stop calling `requiredCapabilitiesFor` in `defineConfig` for a Prisma schema path (C5). Config entry types change (C7). Init writes the block (I1).
7. **Language server.** Completion, hover, folding ranges and semantic tokens (I4), reading the supplied mixins from the binder, which the language server builds with the config's contract source's mixins.

## Pull requests

Two, each mergeable on its own:

1. **The block works.** Mechanism 1 to 7 except init, with the formatter, so `prisma format` never meets a block it does not know, and the language server, because a change to the language's syntax ships with its language tools; commits ordered by layer, framework first. The records that describe the rule (ADR 335, ADR 269, the glossary, `docs/reference/capabilities.md`, the error reference). Criteria 1 to 9 and 12, and of 11 the formatter part and `contract print` printing the block (I2), because a printed schema without the block would lose the contract's list once the schema can hold it; `contract print`'s next step says to delete the config's list, which the printed block replaces.
2. **Tools and adoption.** Init, the examples moved into their schemas, the facade READMEs and the Prisma 8 skill. Criteria 10 and 13.

## Records

- ADR 335: the At a glance and "How the list is written and where" show the block as the Prisma schema's place, and the config option as kept until 9.0. The sentence "a contract source receives no capabilities from the stack it is loaded with" stays true (M7); add that the facade supplies its lists as named mixins, which add nothing to a contract. Rule 1's known gap about `prismaContract` given no list, and "Projects on a release candidate keep working" (a config entry with no list is no longer a type error on MySQL, MariaDB and SQLite; the warning shows the block), are updated to match C5 to C7.
- ADR 335 also says the block writes only `prefix.name` keys while a list in TypeScript or the config may hold any string, and [the open items](../../docs/follow-ups.md) records that removing the config option at 9.0 must decide what happens to other keys.
- ADR 269: a `capabilities` mixin, and that a facade may supply `capabilities` mixins, looked up where contributed types are, whose keys are anchored at the inclusion. It says why reserving `capabilities` as a keyword breaks no valid schema: a top-level block of that name with no name was dropped silently before, and no block claims the keyword.
- The glossary: "Capability" shows the schema form; new entries for "Mixin" and "Supplied mixin".
- `docs/reference/capabilities.md`, `docs/reference/error-reference.md` (entries that say where to write the list), the facade READMEs, the Prisma 8 skill (`skills/prisma-8`).
- The examples whose config entry carries the list move it into their schema. Their `contract.json` and hashes do not change; `pnpm fixtures:check` shows that.
- No upgrade instructions: nothing that worked stops working (C1).

## Acceptance criteria

1. A PostgreSQL schema with `capabilities { +postgres17 +postgresDriver }` and no config list emits a `contract.json` whose `requiredCapabilities` and profile hash equal those of the TypeScript contract with `[...postgres17, ...postgresDriver]`. The same for the normal form, and for MySQL, MariaDB and SQLite with their mixins. Tests comparing both routes.
2. For each facade, the names of its supplied mixins equal the names of the capability lists it exports, so a new exported list without a mixin fails the test.
3. A schema with no `capabilities` block and no `+` emits the same contract and the same diagnostics as before the change. Shown by `pnpm fixtures:check` for contracts and by the existing interpreter and binder tests passing unchanged.
4. A schema's own `capabilities mixin postgres17` hides the supplied one; a model named `postgres17` gives M3's message. Binder tests.
5. `+postgres17 +postgres18` gives one diagnostic at the second inclusion listing the repeated keys. A key written after an inclusion that provided it is reported at the key. Tests check message, count and position in the author's file.
6. Each refusal gives its message at its position: an empty block, two blocks in two files of one contract (both reported), a block in a namespace, a named block, `db.returning = true`, and a key with a `namespace db` in the schema reading as a key. Tests.
7. Where the list is written: both places give C4's error; the config only works; neither gives the PostgreSQL warning showing the block, and on MySQL, MariaDB and SQLite the refusal showing the block while the config itself loads. The ready-source route (`prismaContract(path)` given to the PostgreSQL `defineConfig`) with `capabilities { +postgres17 +postgresDriver }` emits with no error and no warning, and without a block warns as today. A defaulted contract warns even when the control policy returns a new contract object. A config built with the framework's `defineConfig` and a block in normal form emits. Tests for each. The release-candidate test (`test/e2e/framework/test/release-candidate-project.test.ts`) keeps its fixtures; its expected warning text changes to show the block.
8. `@@check` is accepted when `db.checkConstraint` comes from the block, and refused when the block leaves it out. Tests.
9. A MongoDB schema with a `capabilities` block, and a Prisma 7 schema with one, are refused with their messages. Tests.
10. `prisma orm init` writes the block into a new schema and no list into the config entry; a kept Prisma 7 schema still gets the config option. Tests on the init output, and manual QA of a new PostgreSQL project through `contract emit` and `db init`.
11. The printer prints the block after the marker; `contract print` prints the normal form and the printed schema emits the same profile hash; the formatter round-trips the block. Tests.
12. A binder built without the source's supplied mixins is refused by `interpret`, not silently used. The language server completes `capabilities`, `+postgres17` in the block and the keys of the supplied mixins, hover lists a supplied mixin's keys, go-to-definition, find-references and rename on it return nothing without failing, the block folds, its keyword, inclusions and keys get semantic tokens, and an error in the block reaches the editor at its line. Tests.
13. The records listed above say what the code does, checked by the `doc-review` skill's fact checker.

## Non-goals

- Changing what a capability is, how signing or the client check them, or the stored format.
- Exclusion syntax (`-db.jsonAgg`).
- Removing the config option, which is for 9.0.
- Syntax for a Prisma 7 schema, and capabilities for MongoDB.
- `contract infer` writing the block (I5).
- Blocks with no name in general. Today a contributed block written with no name, such as `enum {}`, is dropped silently; that is a separate defect, recorded in [the open items](../../docs/follow-ups.md). `capabilities` is a keyword of its own and does not depend on it.

## Risks

- **Framework scope.** The change adds a keyword to the schema language, a member shape to mixin placement, a binder input, a field on the contract source interface, and a printer field. Review checks that a schema which never writes `capabilities` binds, prints and formats exactly as today (criterion 3).
- **The default and the refusals move later.** C5 and C6 change when they happen and on MySQL, MariaDB and SQLite which command fails. Criterion 7 covers each route.
- **Supplied mixins only reach configs built through a facade** (M7). The normal form works everywhere.
