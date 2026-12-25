# ADR 252 — An earlier Prisma version's schema is a contract source

Status: **Accepted**

## Decision

Prisma 8 reads the schema file of an earlier Prisma version directly as a contract source. A project that still runs Prisma 7 points Prisma 8 at the `schema.prisma` it already has, and `prisma contract emit` produces the contract from it. The file is not converted, and nothing is inferred from the database.

**What such a source is for.** It interprets the earlier version's schema as the Prisma 8 contract of the database that version built from it. So `prisma db sign` accepts that database as it is, with zero findings and without changing it. That is the source's whole purpose, and every rule below serves it. Nothing between the source and the emitted contract may change what the source describes. That includes the family's contract builder (ADR 306). A builder step that tidies a contract for another source, such as merging a redundant index or deriving an index for a foreign key, must leave this source's description alone, even when the database holds something redundant or pointless.

Prisma 8 describes a database with a contract, and every command reads that contract. Prisma 7 describes a database with `schema.prisma`, and its migrations keep that file current. A project moving from Prisma 7 to Prisma 8 runs both for a while: Prisma 7 still owns the database and its migrations, and Prisma 8 adopts the database as it is. During that time the Prisma 7 schema is the only description of the database that stays correct, so it is the one Prisma 8 reads.

## The decision in a config file

```ts
// prisma.config.ts
import { definePrismaConfig } from 'prisma/config';
import { defineConfig as ormConfig, postgres18, postgresDriver, prisma7Schema } from '@prisma/orm-postgres/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: prisma7Schema('prisma/schema.prisma', {
      requiredCapabilities: [...postgres18, ...postgresDriver],
    }),
    db: { connection: process.env['DATABASE_URL']! },
  }),
});
```

With that file in place the ordinary commands work unchanged:

```bash
prisma contract emit   # reads schema.prisma, writes contract.json and contract.d.ts
prisma db sign         # verifies against the database Prisma 7 built: zero findings
```

After each Prisma 7 migration the project runs `contract emit` and `db sign` again. There is no second schema file and nothing is edited by hand.

A schema Prisma 8 cannot describe is refused with the file, the line, and the edit to make:

```prisma
model Settings {
  id    Int  @id
  theme Json @default("null")
}
```

```text
[PSL.PRISMA7_JSON_NULL_DEFAULT_UNSUPPORTED] ./schema.prisma:3:3 Field "Settings.theme": @default("null") is the JSON value null, which the contract cannot tell apart from SQL NULL. Remove the @default or give it another JSON value; either changes the column default on Prisma 7's next migration.
```

## Why read the schema directly

The Prisma 7 schema is the one description of the database that Prisma 7's own migrations keep current. Reading it on every `contract emit` gives the project a single source of truth for as long as it keeps Prisma 7, and the Prisma 8 contract can never be out of date. Any other route creates a second artifact that has to be kept in step by hand (see Alternatives considered).

## Every construct is described exactly, or it is an error

There is no third outcome. Each construct in the schema is either lowered to a contract that describes the database exactly, or refused with a diagnostic that names the construct, gives its position, and states an edit that is valid in Prisma 7. The reader never guesses, never approximates, and never drops anything silently. The [amendment of December 24, 2026](#amendment-december-24-2026--what-a-reader-may-leave-out-with-a-warning) says what it may leave out, and when it warns, and the [one after it](#amendment-december-25-2026--what-a-view-block-means) applies that to views. A contract that quietly describes something other than the live database is worse than a refusal: it passes `db sign` and fails later, in production.

Two rules follow, and they are what separate this reader from a compatibility layer:

- **Prisma 8's own checks are not loosened to admit a construct.** Where Prisma 8's schema language cannot express a shape, for example a column type with no Prisma 8 codec such as `@db.Citext`, the reader reports an error rather than relaxing the parser or interpreter that refuses it.
- **A construct Prisma 8 cannot express is a reason to build the feature.** Each refusal records a gap in Prisma 8's own authoring surface, to be designed on its own terms. It is not a defect of the reader.

The set of refusals is therefore a standing list of Prisma 8 features to build, each with a real user behind it.

## "Exactly" means what `db verify` compares

Fidelity is defined by the comparison `db verify` makes against the database the earlier version built, not by how closely the contract resembles the schema text.

| `db verify` compares | `db verify` ignores |
|---|---|
| column native type and nullability | primary key name |
| column default, structurally | foreign key name |
| primary key columns | unique constraint name |
| foreign key referential actions | |
| unique constraints, by columns | |
| indexes, by name, uniqueness, type, and columns | |
| check constraints, by name | |
| native enums, by type name and ordered member list | |

That table decides several lowering rules on its own. Index names are reproduced exactly, because they are compared. The referential actions of every foreign key the database has are written out, and enum member order is preserved. The measure of the reader is a real database, built by the earlier version's own migrations, that verifies with zero findings.

`db verify` is not the only consumer of the contract, though. The migration planner drops and renames primary keys and foreign keys by name, so a name verify ignores still has to be the one the database holds, or a later migration fails. The reader therefore works out the name the earlier version gave each primary key and foreign key, and compares it with the name Prisma 8 derives for an unnamed one, which the target supplies through its binding. It states the name in the contract only where the two differ: a `map` that is not the derived name, an implicit junction's primary key (`_PostToTag_AB_pkey` where Prisma 8 derives `_PostToTag_pkey`), and a foreign key name the earlier version cut to 63 bytes. Names that agree stay unnamed, so `contract print` writes no `map` for them:

```prisma
model Post {
  id       Int  @id
  authorId Int
  author   User @relation(fields: [authorId], references: [id], map: "post_written_by")
}
```

Here the foreign key is stated as `post_written_by` and the primary key stays unnamed, because the earlier version's `Post_pkey` is also the name Prisma 8 derives.

One consequence is a compatibility commitment. Whether a name is stated, and so the storage hash of a contract the reader produces, depends on Prisma 8's naming rule. Changing how Prisma 8 derives a primary key or foreign key name changes the storage hash of every affected contract from an earlier version's schema, and needs an upgrade instruction telling those users to re-sign or plan a migration.

Every lowering rule is checked against SQL that the earlier version's own toolchain generated, not against its documentation. The proof schemas in the repository carry that SQL beside them.

## How the pieces fit

```mermaid
flowchart LR
  schema["schema.prisma<br/>(Prisma 7)"] --> parser["@internal/psl-parser<br/>shared by every PSL source"]
  parser --> interpreter["@internal/sql-contract-prisma7<br/>rules of the Prisma 7 language for the SQL family"]
  binding["@internal/target-postgres<br/>prisma7PostgresBinding: what Postgres creates"] --> interpreter
  interpreter --> contract["Contract"]
  facade["@prisma/orm-postgres/config<br/>prisma7Schema(path)"] -. wires .-> interpreter
  facade -. wires .-> binding
```

**The parser is shared.** `@internal/psl-parser` parses every PSL document, whichever Prisma version wrote it. The earlier language needs two constructs that Prisma 8 does not use: attributes on enum members, and field lines inside a `view` block. Attributes on enum members parse in every document, because they only extend the syntax of one entry. Field lines inside a `view` block are different: reading a `view` body as model fields replaces the grammar of the whole block, and Prisma 8 does not keep that grammar: a pack may claim the `view` keyword, and Prisma 8 declares a view as a model with `@@view` ([ADR 360](<./ADR 360 - A database view is an entity of the SQL family that Prisma verifies and never changes.md>)). So field lines parse only in the `prisma-7` grammar. The parser names the grammar versions it accepts after the Prisma version whose grammar they are: `prisma-8`, the default, and `prisma-7`. A PSL contract source declares its grammar in `parserOptions`, and the Prisma 7 and Prisma 6 sources declare `prisma-7`, since Prisma 6 schemas use the same grammar. Every tool that parses a source's files passes the source's options to the parser: the source's own `load`, `contract format`, and the language server. In the `prisma-8` grammar, a `view` body parses as `key = value` entries. A field line with an attribute is then a parse error, and a field line without one reads as two bare entries, which `contract format` and the editor write on separate lines. Each reader decides what it accepts. The Prisma 8 readers report an attribute on an enum member, and report a `view` block like any other block whose keyword no composed pack claims, so a Prisma 8 PSL contract that uses either fails. The Prisma 7 reader reads both.

**Rules of the language live in the family authoring package.** `@internal/sql-contract-prisma7` holds everything that is true of the Prisma 7 language for the SQL family: blocks and attributes, relation pairing, junction tables, defaults, and the diagnostics. It knows nothing about a particular database and depends on no Prisma 7 package.

**Facts about the database come from the target through one binding.** `Prisma7TargetBinding` is the complete list of what a target must answer: the target pack and namespace factory, the datasource providers it accepts, the type map of what the earlier version creates for each scalar and native-type attribute, with the extension that provides a native type such as `Citext`, the native enum entity kind, the extension entity kind and, for each extension a pack declares, that pack's id and published import path, which both a datasource `extensions` entry and a native type the extension provides are read through, the index types, which of those index types accept a column order (optional; when absent, only an index without a `type` can be sorted), the identifier byte limit, the junction relation field names, the "now" generator for each column codec, how a literal default is read for a column whose codec does not take the written value, and the SQL expression of a default whose value the column's type holds but its codec cannot hold exactly. The Postgres target exports one instance.

**The facade publishes one function**, `prisma7Schema(path, options)`, which calls the family factory with the target's binding:

```ts
prisma7Contract(schemaPath, { binding: prisma7PostgresBinding, requiredCapabilities });
```

Like every contract source, it takes the list of capabilities the contract requires ([ADR 335](ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)).

A second family or target adds a package and a binding. Neither adds a branch to the CLI, the control plane, or the framework. The mechanism that lets the CLI ignore where a contract comes from is [ADR 163](<./ADR 163 - Provider-invoked source interpretation packages.md>): a contract source is an authoring package whose `load` returns a contract or diagnostics.

## Names

Each facade publishes one function, named after the Prisma version whose schema it reads, and no aliases:

- `prisma7Schema(path, options)` on `@prisma/orm-postgres/config` reads a Prisma 7 PostgreSQL schema.
- The MongoDB reader is `prisma6Schema(path)` on `@prisma/orm-mongo/config`, because Prisma 6 is the last version with a MongoDB connector.
- `prisma7Contract(path, { binding, requiredCapabilities })` is the family-level factory the facades wrap. The facade name says `Schema` because the user points it at a schema file; the family name says `Contract` because it returns a `ContractConfig`.

The version in the name tells the user which schema language is accepted, which differs by family. A second name for the same function would put two spellings into guides and examples for one thing.

## Diagnostic codes

The reader's codes are `PSL.PRISMA7_*`, in the `PSL` namespace of [ADR 239](<./ADR 239 - Errors are structural envelopes with dotted namespace codes.md>), declared as a typed union by the package that raises them. `PSL` has three owning modules, the parser, the Prisma 8 schema interpreter, and this reader, each with its own local union; ADR 239's namespace table lists all three. A source diagnostic whose code carries a namespace is reported under that code. A source diagnostic whose code carries none is reported under `CONTRACT.SOURCE_DIAGNOSTIC` with the original code in `meta.code`; [ADR 245](<./ADR 245 - Errors are structured at origin; results carry one ok discriminator.md>) governs the codes themselves.

## How long the reader lives

For as long as the Prisma version it reads is supported. The repository's [README](../../../README.md) states that period: Prisma 7 receives bug fixes and security updates for eighteen months after `8.0.0` final. The reader is for a project in transition, not a permanent second authoring language: a project is expected to convert its schema to Prisma 8's language when it stops running Prisma 7, and drop the reader. Retiring a reader is a separate decision, taken when that version's support ends.

## Consequences

- A project in transition keeps one schema file. After each migration by the earlier version, `contract emit` and `db sign` bring Prisma 8 back in step.
- Prisma 8 ships no dependency on any earlier Prisma package. The reader is built on the shared parser.
- The refusals are a list of Prisma 8 features to build, recorded with the project that owns them.
- A new family or target needs a new binding and a new family package, and nothing else.

## Alternatives considered

**Convert the schema once, then author in Prisma 8's language.** This is the right step when a project stops running Prisma 7. As the way to run both versions it fails: the converted file drifts the next time Prisma 7 migrates, and every shape Prisma 8 cannot express becomes a lossy conversion rule instead of a visible refusal.

**Infer the contract from the database, then edit by hand.** `contract infer` cannot recover relation field names, ORM-side defaults, or `@updatedAt`, because they exist only in the schema. The edits must be repeated after every migration.

**Read the schema through Prisma 7's own parser.** Prisma 7's WebAssembly parser drops `@ignore` fields and `@@ignore` models, presents views as ordinary models, and can omit implicit referential actions, which are exactly the details fidelity depends on. It is also a multi-megabyte synchronous load on the emit path and a dependency on an earlier Prisma package.

**Relax the Prisma 8 checks that refuse the shapes Prisma 8 cannot express.** This would make the reader the reason Prisma 8's own language accepts something it was designed to refuse, and would hide the missing feature instead of recording it.

**A behaviour flag, or letting each tool detect the version.** A flag such as `viewBodyAsModelFields` has no meaning on its own: it exists only because the Prisma 7 grammar reads `view` bodies that way, and no Prisma 8 source would set it. Naming the grammar says why, and absorbs any further Prisma 7 grammar difference without a second flag. The framework vocabulary rule forbids names of Prisma versions before 8, but the parser is the authority on its own grammar, so the rule records that exception for the grammar names. Detecting the version from the file, for example from a missing `// use prisma-8` line, would make every tool repeat a guess that can be wrong. A parse function on the source, instead of options, is more than the problem needs, and the config loader cannot check a function. The source declares its grammar instead.

**Build the missing Prisma 8 features as part of the reader.** Views and column types with no Prisma 8 codec, such as `Unsupported("tsvector")`, or `@db.Money` before it gained one, are each their own piece of work with their own design. Bundling them into the reader would tie a transition tool to features it does not need. Both have since been built, and the reader followed: `Unsupported("...")` is read as a raw column with no field, because ADR 273 gave Prisma 8 a data type for such columns, and a `view` block is read as a view, because ADR 360 gave Prisma 8 views.

## Amendment (October 9, 2026) — the earlier version's migration ledger is not described

The earlier version records its applied migrations in `_prisma_migrations`, a table in the application's own schema. That table is the earlier tool's bookkeeping, not part of the schema, and the reader does not describe it. The introspection of the PostgreSQL, SQLite, MySQL and MariaDB adapters leaves it out of the application's tables unless the contract it is given declares a table of that name. So `db verify` never compares it and `contract infer` never prints it, just as the earlier version's own `db pull` never introspects it. Which declaration counts depends on the target:

- **PostgreSQL:** a contract may declare tables in several schemas, so only a declaration in the schema being read counts. A database with `_prisma_migrations` in schemas `a` and `b`, read with a contract that declares `a._prisma_migrations`, shows the table in `a` and leaves it out of `b`.
- **SQLite, MySQL and MariaDB:** a contract has one namespace, the database being read, with unqualified table names, so a contract that declares a table named `_prisma_migrations` shows it, and one that does not leaves it out.

`db schema` reads the database without a contract, so it always leaves the table out.

## Amendment (December 24, 2026) — what a reader may leave out with a warning

A Prisma 7 schema for PostgreSQL can say this:

```prisma
datasource db {
  provider     = "postgresql"
  relationMode = "prisma"
}

model User {
  id    Int    @id
  posts Post[]
}

model Post {
  id       Int  @id
  authorId Int
  author   User @relation(fields: [authorId], references: [id], onDelete: Cascade)
}
```

With `relationMode = "prisma"`, Prisma 7 creates no foreign keys. When the application deletes a user, the Prisma 7 client itself deletes the user's posts. The database holds nothing that says so, and Prisma 8 does not do it ([ADR 301](<./ADR 301 - Prisma 8 has no relationMode prisma.md>)).

The reader accepts this schema. The contract has the relation and says nothing about `onDelete` or `onUpdate`, and `contract emit` gives one warning, `PSL.PRISMA7_REFERENTIAL_ACTIONS_NOT_APPLIED`, that lists every relation whose action Prisma 8 does not perform.

A reader may leave something out only when both of these hold:

1. **The database does not hold it.** The contract describes the database, so it is still exact without it, and `db sign` and `db verify` find nothing.
2. **Where Prisma 8 then behaves differently, the user is told.** The difference must not first show as wrong data in production. So the reader gives a warning on every emit. It names each place concerned, what the earlier version did there, what can go wrong, and what to do instead. Defaults the earlier version applied without being asked are included, since no line in the schema shows them.

When either fails, the construct is refused, as before. An `onDelete` on a foreign key that PostgreSQL holds fails the first, so the contract must state it.

In this mode the `map` of a relation needs no warning: it names a constraint that does not exist, and Prisma 8 does nothing differently without it.

The `?` of `author User?` over a required `authorId` is kept in this mode: without a foreign key the author can be missing, and the contract says so ([ADR 360](<./ADR 360 - A database view is an entity of the SQL family that Prisma verifies and never changes.md>), decision 8). With a foreign key the author is always there, so the relation is then read as required.

**Why not refuse `onDelete`.** A refusal asks the team to remove it from a schema its production application still runs on. The Prisma 7 client would then stop deleting the posts, or start refusing the delete, before the team has moved a single call to Prisma 8. The refusal would protect nothing, because the contract is the same with the attribute and without it.

**Why not put the actions in the contract.** The contract holds what Prisma 8 honours. An action that is recorded and never performed is a promise the client breaks.

## Amendment (December 25, 2026) — what a `view` block means

A Prisma 7 schema declares a view as a block, and its user writes the SQL that creates it:

```prisma
view CustomerTotals {
  customerId Int       @unique
  spent      Decimal?  @default(0)
  customer   Customer? @relation(fields: [customerId], references: [id], onDelete: Cascade)
}
```

The reader gives the contract that a Prisma 8 schema gives for a model with `@@view` ([ADR 360](<./ADR 360 - A database view is an entity of the SQL family that Prisma verifies and never changes.md>)). Prisma 7 creates nothing for the block, and that decides the rest. The following was tried with Prisma 7.10.1:

- **A type parameter that the schema doesn't write is left out.** On a table a bare `Decimal` means `numeric(65,30)`, because that is what Prisma 7 creates. A view returns what its SQL returns, so here it means a `numeric` with any precision. The same holds for `DateTime`, and for `@db.Char` and `@db.Bit` without a length.
- **`@default`, `@updatedAt` and, on a relation, `onDelete`, `onUpdate` and `map` are left out.** The database has nothing for them, so the contract is exact without them. There is no warning, because Prisma 8 never writes to a view, and without `relationMode = "prisma"` the Prisma 7 client does nothing for the relation either.
- **With `relationMode = "prisma"`, a relation from a view to a table is in the warning about referential actions.** There the Prisma 7 client looks for rows in the view before it deletes the customer or changes its key. With `Restrict` it refuses when it finds one. With `Cascade` or `SetNull` it sends a `DELETE` or `UPDATE` to the view, which the database refuses unless it can write through the view. Prisma 8 does neither. A relation that refers to a view is not in the warning: Prisma 8 never deletes or changes a row of a view, so nothing could follow from it.
- **An `@ignore` or `Unsupported(...)` field is left out of the contract, and so is an `@@ignore` view.** For a table their storage stays in the contract, because a plan would otherwise drop it. No plan drops anything of a view, and verification accepts columns and views that the contract doesn't have. Keeping them would only make `db verify` fail over a column that no client reads, and `contract print` refuse the schema. A unique key that names such a field is left out as a whole, because a key on the remaining fields would claim something else. A relation that joins on one is refused, as on a table.
- **What Prisma 7 refuses on a view is refused here too,** with `PSL.PRISMA7_VIEW_UNSUPPORTED`: a primary key, an index, and `map` or `sort` on a unique key. So is a view without a field that a client can read, for which Prisma 7 can't generate a client.

Whether a database's views can be read at all is for its target to say, when a contract with a view is built (ADR 360, decision 10). The reader has no list of such databases: it reports the target's refusal, at the view.
