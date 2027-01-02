---
type: ADR
title: "An earlier Prisma version's schema is a contract source"
description: "Prisma 8 reads the schema of a project that still runs Prisma 7 directly, with `prisma7Schema(path)`, or `prisma6Schema(path)` for MongoDB. So `db sign` accepts the existing database unchanged. Each construct is described exactly or refused with an error, never approximated. Only two things on MongoDB are left out, with a warning, because the database doesn't hold them and Prisma 8 has decided not to do them: `onDelete` and `onUpdate`, and a relation between two fields that MongoDB never finds equal, such as text and an ObjectId. The rules of Prisma 8 aren't loosened for it. This lasts only as long as the older version is supported."
x-belongs-to: "/design/subjects/data-contract.md"
x-concerns:
  - "/design/subjects/declined-features.md"
---

# ADR 252 — An earlier Prisma version's schema is a contract source

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Data contract](../../design/subjects/data-contract.md). <!-- recall -->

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
model User {
  id Int @id
}

view ActiveUsers {
  id Int
}
```

```text
[PSL.PRISMA7_VIEW_UNSUPPORTED] ./schema.prisma:5:1 View "ActiveUsers" is not supported; Prisma 8 has no views. Remove the view or replace it with a model over the underlying table.
```

## Why read the schema directly

The Prisma 7 schema is the one description of the database that Prisma 7's own migrations keep current. Reading it on every `contract emit` gives the project a single source of truth for as long as it keeps Prisma 7, and the Prisma 8 contract can never be out of date. Any other route creates a second artifact that has to be kept in step by hand (see Alternatives considered).

## Every construct is described exactly or refused, with two exceptions

The exceptions are [`onDelete` and `onUpdate` on MongoDB, and a relation between two fields that MongoDB never finds equal](#what-a-reader-may-leave-out-with-a-warning). They are left out, with a warning. Everything else in the schema is described exactly or refused. Described exactly means lowered to a contract that describes the database exactly. Refused means reported with a diagnostic that names the construct, gives its position, and states an edit that is valid in Prisma 7. The reader never guesses, never approximates, and never drops anything silently. A contract that quietly describes something other than the live database is worse than a refusal: it passes `db sign` and fails later, in production.

Two rules follow, and they are what separate this reader from a compatibility layer:

- **Prisma 8's own checks are not loosened to admit a construct.** Where Prisma 8's schema language cannot express a shape, for example a column type with no Prisma 8 codec such as `@db.Citext`, the reader reports an error rather than relaxing the parser or interpreter that refuses it.
- **A construct Prisma 8 cannot express is a reason to build the feature.** Each refusal records a gap in Prisma 8's own authoring surface, to be designed on its own terms. It is not a defect of the reader.

The set of refusals is therefore a standing list of Prisma 8 features to build, each with a real user behind it.

## What a reader may leave out, with a warning

### `onDelete` and `onUpdate` on MongoDB

A Prisma 6 schema for MongoDB can say this:

```prisma
model Post {
  id       String @id @default(auto()) @map("_id") @db.ObjectId
  authorId String @db.ObjectId
  author   User   @relation(fields: [authorId], references: [id], onDelete: Cascade)
}
```

MongoDB has no foreign keys. When the application deletes a user, the Prisma 6 client itself deletes the user's posts. The database holds nothing that says so, and Prisma 8 does not do it ([ADR 301](<./ADR 301 - Prisma 8 has no relationMode prisma.md>)).

The reader accepts such a schema. The contract has the relation and says nothing about `onDelete` or `onUpdate`, and `contract emit` gives one warning, `PSL.PRISMA6_MONGO_REFERENTIAL_ACTIONS_NOT_APPLIED`, that lists every relation whose action Prisma 8 does not perform.

### A relation between two fields that MongoDB never finds equal

A Prisma 6 schema for MongoDB can also say this:

```prisma
model Session {
  id     String @id @map("_id")
  userId String // text
  user   User   @relation(fields: [userId], references: [id]) // User.id has @db.ObjectId
}
```

The Prisma 6 client converts the key to an ObjectId before it compares, so it loads the relation. The database holds text in one field and an ObjectId in the other, and MongoDB never finds the two equal. An include in Prisma 8 would find nothing, without an error.

**On MongoDB, Prisma 8 never converts a key in a relation.** A relation says that two stored values are equal. MongoDB compares stored values by their type, so no comparison inside the database finds stored text equal to a stored ObjectId. Prisma 8 chooses to have the two types agree in the schema, and not to convert one of them silently.

The queries in the warning find the documents, because there the application passes the value and the client writes it with the type of the field. Speed is not the reason: `$lookup` [can use an index](https://www.mongodb.com/docs/manual/reference/operator/aggregation/lookup/) when it converts the key and not the indexed field.

The fix is to store both fields with one type, which a team can do once Prisma 6 no longer writes them. A conversion that the schema states explicitly on the relation would be a decision of its own.

The reader accepts such a schema. The contract has both fields, and the relation on neither model. `contract emit` gives one warning, `PSL.PRISMA6_MONGO_RELATION_TYPES_NEVER_EQUAL`, that lists every such relation with the two types and the queries to use instead of an include. A relation with a side marked `@ignore` is not listed, because the Prisma 6 client doesn't have it either.

### The conditions

These two are all that a reader leaves out in this way. Each further construct is a decision of its own, which this record then names. It must meet all four of these conditions:

1. **The database does not hold it.** The contract describes the database, so it is still exact without it, and `db sign` and `db verify` find nothing.
2. **Where Prisma 8 then behaves differently, the user is told.** The difference must not first show as wrong data in production. So the reader gives a warning on every emit. It names each place concerned, what the earlier version did there, what can go wrong, and what to do instead. Defaults the earlier version applied without being asked are included, since no line in the schema shows them.
3. **What stays in the contract is still true.** A warning covers only something the contract says nothing about. The `?` of `author User?` over a required `authorId` fails this where the database has no foreign key: a contract without the `?` would say that the author is always there, the opposite of what the schema says. With a foreign key the author cannot be missing, so there the Prisma 7 reader reads the relation as required, and the contract is true.
4. **Prisma 8 has decided not to do it, and an ADR says so.** For `onDelete` and `onUpdate` on MongoDB that is ADR 301, and for the relation it is the decision above. What Prisma 8 only lacks is refused, because a refusal records a feature to build. `status String? @default("open")` on MongoDB is such a case: the Prisma 6 client fills in the default, and Prisma 8 cannot do so yet.

When any of them fails, the construct is refused. An `onDelete` on a foreign key that PostgreSQL holds fails the first, so the contract must state it.

`@ignore` and `@@ignore` are not such an exception. The schema itself says to leave the field or model out of the client, and the reader does that without a warning. It still reports what would make Prisma 8 go wrong: it refuses an ignored `Int` id on MongoDB, because Prisma 8 would create documents with an ObjectId `_id`, and its warning about `onDelete` and `onUpdate` lists ignored relations too, because the Prisma 6 client acts on them.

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

**The parser is shared.** `@internal/psl-parser` parses every PSL document, whichever Prisma version wrote it. The earlier language needs two constructs that Prisma 8 does not use: attributes on enum members, and field lines inside a `view` block. Attributes on enum members parse in every document, because they only extend the syntax of one entry. Field lines inside a `view` block are different: reading a `view` body as model fields replaces the grammar of the whole block, and Prisma 8 does not intend to keep that grammar, since a pack may claim the `view` keyword and Prisma 8 views may get a syntax of their own. So field lines parse only in the `prisma-7` grammar. The parser names the grammar versions it accepts after the Prisma version whose grammar they are: `prisma-8`, the default, and `prisma-7`. A PSL contract source declares its grammar in `parserOptions`, and the Prisma 7 and Prisma 6 sources declare `prisma-7`, since Prisma 6 schemas use the same grammar. Every tool that parses a source's files passes the source's options to the parser: the source's own `load`, `contract format`, and the language server. In the `prisma-8` grammar, a `view` body parses as `key = value` entries. A field line with an attribute is then a parse error, and a field line without one reads as two bare entries, which `contract format` and the editor write on separate lines. Each reader decides what it accepts. The Prisma 8 readers report an attribute on an enum member, and report a `view` block like any other block whose keyword no composed pack claims, so a Prisma 8 PSL contract that uses either fails. The Prisma 7 reader reads enum member attributes and refuses a `view` with the error shown above.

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

**Refuse whatever the contract cannot state, also what the database does not hold.** A refusal of `onDelete` on MongoDB asks the team to remove it from a schema its production application still runs on. The Prisma 6 client would then stop deleting the posts, or start refusing the delete, before the team has moved a single call to Prisma 8. The refusal would protect nothing, because the contract is the same with the attribute and without it.

**Put the referential actions of a MongoDB schema in the contract.** The contract holds what Prisma 8 honours. An action that is recorded and never performed is a promise the client breaks.

**Relax the Prisma 8 checks that refuse the shapes Prisma 8 cannot express.** This would make the reader the reason Prisma 8's own language accepts something it was designed to refuse, and would hide the missing feature instead of recording it.

**A behaviour flag, or letting each tool detect the version.** A flag such as `viewBodyAsModelFields` has no meaning on its own: it exists only because the Prisma 7 grammar reads `view` bodies that way, and no Prisma 8 source would set it. Naming the grammar says why, and absorbs any further Prisma 7 grammar difference without a second flag. The framework vocabulary rule forbids names of Prisma versions before 8, but the parser is the authority on its own grammar, so the rule records that exception for the grammar names. Detecting the version from the file, for example from a missing `// use prisma-8` line, would make every tool repeat a guess that can be wrong. A parse function on the source, instead of options, is more than the problem needs, and the config loader cannot check a function. The source declares its grammar instead.

**Build the missing Prisma 8 features as part of the reader.** Views and column types with no Prisma 8 codec, such as `Unsupported("tsvector")`, or `@db.Money` before it gained one, are each their own piece of work with their own design. Bundling them into the reader would tie a transition tool to features it does not need. `Unsupported("...")` is now read, as a raw column with no field, because ADR 273 gave Prisma 8 a data type for such columns. The MongoDB reader keeps the field instead, as `Bson`. A MongoDB contract declares collections and indexes, not fields, so it cannot declare a stored field that no model has ([ADR 267](ADR%20267%20-%20A%20table%20may%20hold%20columns%20its%20model%20does%20not%20map.md#consequences)), and without the field Prisma 8 would create documents without a required value and drop the key when it writes back an embedded document. The cost is that rows hold a value the Prisma 6 client hid.

## Amendment (October 9, 2026) — the earlier version's migration ledger is not described

The earlier version records its applied migrations in `_prisma_migrations`, a table in the application's own schema. That table is the earlier tool's bookkeeping, not part of the schema, and the reader does not describe it. The introspection of the PostgreSQL, SQLite, MySQL and MariaDB adapters leaves it out of the application's tables unless the contract it is given declares a table of that name. So `db verify` never compares it and `contract infer` never prints it, just as the earlier version's own `db pull` never introspects it. Which declaration counts depends on the target:

- **PostgreSQL:** a contract may declare tables in several schemas, so only a declaration in the schema being read counts. A database with `_prisma_migrations` in schemas `a` and `b`, read with a contract that declares `a._prisma_migrations`, shows the table in `a` and leaves it out of `b`.
- **SQLite, MySQL and MariaDB:** a contract has one namespace, the database being read, with unqualified table names, so a contract that declares a table named `_prisma_migrations` shows it, and one that does not leaves it out.

`db schema` reads the database without a contract, so it always leaves the table out.
