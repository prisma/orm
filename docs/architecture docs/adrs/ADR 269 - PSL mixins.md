---
type: ADR
title: "PSL mixins"
description: "A mixin is a named set of members, written once with `model mixin Timestamps { … }` and included in blocks of the same keyword with `+Timestamps`. The contract is the same as if they were written in each block. Names are resolved where the mixin is written. A member provided twice is an error, without an override. A mixin can't include another. Prisma supplies some for `capabilities`."
x-belongs-to: "/design/subjects/data-contract/prisma-schema-language.md"
---

# ADR 269 — PSL mixins

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Prisma Schema Language](../../design/subjects/data-contract/prisma-schema-language.md). <!-- recall -->

**Status:** Accepted.
**Date:** 2026-10-10
**Builds on:** [ADR 104 — PSL extension namespacing & syntax](ADR%20104%20-%20PSL%20extension%20namespacing%20%26%20syntax.md), [ADR 126 — PSL top-level block SPI](ADR%20126%20-%20PSL%20top-level%20block%20SPI.md), [ADR 262 — Block specs bind top-level block values](ADR%20262%20-%20Block%20specs%20bind%20top-level%20block%20values.md)

---

## At a glance

A mixin is a named set of block members, written once and included in any number of blocks of one kind:

```prisma
model mixin Timestamps {
  createdAt DateTime @default(now())
  updatedAt DateTime @onCreate(now()) @onUpdate(now())
  @@index([createdAt])
}

enum mixin BaseRoles {
  ADMIN
  USER
}

enum Role {
  @@type("pg/text@1")
  +BaseRoles
  GUEST
}

namespace public {
  model Profile {
    id     Int    @id
    +Timestamps
    userId String

    @@rls
  }

  model Document {
    id     Int    @id
    userId String
    +Timestamps

    @@rls
  }

  policy_select mixin OwnerRead {
    roles = [authenticated]
    using = sql`"userId"::uuid = auth.uid()`
  }

  policy_select profile_owner_read {
    target = Profile
    +OwnerRead
  }

  policy_select document_owner_read {
    target = Document
    +OwnerRead
  }
}
```

- `Profile` has the fields `id`, `createdAt`, `updatedAt`, `userId`, in that order, and an index on `createdAt`. `Document` has `id`, `userId`, `createdAt`, `updatedAt` and an index on its `createdAt`.
- `Role` has `ADMIN`, `USER`, `GUEST`.
- Each policy has `target`, `roles` and `using`.

The emitted contract is the same as if every member had been written in the block that includes it.

## Problem

A schema repeats members: the same timestamp fields in many models, the same values in several enums, the same roles and predicate in every row-level security policy. Authors need to write such a set once and reuse it in models, composite types, enums and the block kinds extensions define ([ADR 126](ADR%20126%20-%20PSL%20top-level%20block%20SPI.md)).

An earlier team decision covered models only: `mixin Name { … }`, included with `@@include(Name)`. That declaration does not say which kind of block the mixin is for, and the parser needs to know. It chooses how to read a body from the block's keyword: fields for `model` and `type`, bare members for `enum`, `key = value` entries for any other keyword. One grammar for all three cannot tell a bare enum member from a field whose type is missing.

## Decision

**Declaration: `<keyword> mixin <Name> { … }`.** A mixin starts with the keyword of the block it is for, and its body is read exactly as the body of a block with that keyword. A mixin is for one keyword and always has a name. The keyword may be any block keyword except `namespace` and `types`, including `capabilities` (see [below](#capabilities-mixins-and-mixins-a-contract-source-supplies)).

**Inclusion: `+<Name>` as a body member.** The mixin's keyword must equal the keyword of the including block: `OwnerRead` above can be included only in `policy_select` blocks, and a `policy_update` block needs a mixin of its own. `+` is a new token that no member could start with before, so no existing schema changes meaning. Directly before a digit it is still the sign of a number: `@default(+1)` is `1`.

**`mixin` is reserved as a block keyword and as a block name.** `mixin X { … }` and `model mixin { … }` are errors that say what a mixin declaration needs, and no extension can define a block kind named `mixin`. Field names, entry keys and attribute arguments spelled `mixin` are unaffected. PSL syntax freezes at the release candidate: reserving the word before then breaks nothing, and reserving it later would be a breaking change.

**Mixins are namespace members.** A mixin shares its namespace's names with models, composite types and blocks, so a mixin and a model of one name are a duplicate declaration. The name of an inclusion is looked up like any other name: an unqualified name in the including block's namespace, then at the top level, and a nearer declaration of any kind hides an outer one of the same name. So `+Timestamps` in a namespace that has a model `Timestamps` does not reach a top-level mixin `Timestamps`. `+auth.Timestamps` is looked up among the members of the namespace `auth` only. A name that refers to anything other than a mixin is reported as a mixin that cannot be found, unless it hides a mixin the contract source supplies (see below).

**Position decides order.** The mixin's members are placed where the inclusion is written, and that is the order the symbol table, the binder and the interpreters read. Where the contract keeps order, the position shows: an enum's members are an ordered list, so moving an inclusion in an enum changes the emitted contract, and `contract print` lists fields in this order. A model's fields and a table's columns are keyed and sorted in the emitted `contract.json`, and tables are created with their columns in that order, so moving an inclusion in a model changes neither, with or without mixins.

The parser reads both forms under every grammar, including the one that reads the schema of an earlier Prisma version ([ADR 252](ADR%20252%20-%20An%20earlier%20Prisma%20version%27s%20schema%20is%20a%20contract%20source.md)). The interpreters for those schemas report a mixin declaration and an inclusion as unsupported, and a model named `mixin` in such a schema is no longer accepted.

## Semantics

**A block behaves as if the mixin's members were written at the inclusion.** For every block kind, a schema that uses a mixin and the same schema written inline emit the same contract. The contract does not record mixins.

**Names in a mixin body are resolved where the mixin is written.** A field's type is looked up from the mixin's namespace, not from the namespace of a block that includes it. A field named in one of the mixin's attributes must be a field the mixin declares. This rules out a mixin attribute that names a field of the including model: `@@unique([tenantId, id])`, where `tenantId` comes from the mixin and `id` from the model, is written in the model. An attribute written in a block can name any of the block's fields, including one a mixin provides.

**A member provided twice is an error.** There is no precedence and no override. The first member in source order is kept and the later one is reported. When a field name or entry key is already present as an inclusion is reached, from the block itself or from an earlier inclusion, the error is at the inclusion, and the mixin's other members are still included. When the block's own member follows the inclusion that provided the name, the error is at that member. Including one mixin twice in a block is an error at the second inclusion. Attributes are not compared: whether a block may carry two `@@index` attributes is each interpreter's rule.

**A mixin cannot include a mixin**, and **a mixin is not a type**: a field whose type names a mixin is an unresolved reference.

## Where members are placed

The parser builds a syntax tree, the symbol table collects every declaration with its members, and the binder decides what each written name refers to. Family interpreters read the symbol table and the binder.

**The symbol table collects what is written.** It holds each mixin with the members written in it, and each model, composite type and block with the members written in it. It decides nothing about an inclusion.

**The binder alone decides what a name refers to.** It resolves the name of an inclusion like any other name, and reports a name that is not a mixin and a mixin for another block keyword.

**Members are placed once inclusion names are resolved.** Each including block then receives the mixin's fields or entries and its attributes at the inclusion's position, before the binder binds members and attributes. A member provided twice is reported at this step. The family interpreters therefore read ordinary blocks. No interpreter tests whether a member came from a mixin, and a block kind an extension defines supports mixins with no work in the extension.

**A block's members are complete once the binder has been created.** Code that reads a block's members before that sees only the members written in the block.

**A mixin body is bound once**, whether or not anything includes it, and an including block binds only the members written in it. A name in a mixin has one meaning, and a binder error in a mixin is reported once, in the mixin.

**Mixed-in members are shared, not copied.** A mixin's field is one symbol however many blocks include it. A reference to it from an including block resolves to the mixin's field, so go-to-definition and rename work across all including blocks.

**One exception: family code is handed a mixin while its body is bound.** The family's attribute specifications for a `model` mixin's body are built with the mixin in the place of the model. Each family also words the binder's messages for an unsupported attribute and an unresolved type; it receives the mixin as the member's owner and may check for it, to say `Mixin "Timestamps"` where it would say `Model "User"`. Only that wording depends on the check.

## `capabilities` mixins, and mixins a contract source supplies

A contract lists the capabilities it requires in its `capabilities` block ([ADR 335](ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)), and that block takes mixins like any other:

```prisma
capabilities mixin Postgres17WithoutJsonAgg {
  db.checkConstraint
  db.lateral
  // …the other keys of postgres17, without db.jsonAgg…
}

capabilities {
  +Postgres17WithoutJsonAgg
  +postgresDriver
}
```

**A `capabilities` mixin's body is read as a `capabilities` block's body:** capability keys such as `db.lateral`, one per line. The rules above apply to it as written: it is a namespace member, it can be included only in a `capabilities` block, and a key provided twice is an error.

**A contract source may supply `capabilities` mixins.** `+postgresDriver` above is not declared in the schema. Each SQL facade supplies the capability lists it exports, under the same names, to the contract source it builds. A supplied mixin is data, a name, its keys and a one-line description, not schema text, so it has no file and no syntax node. Its keyword is `capabilities`, so it can be included only in a `capabilities` block; in a `model` block, `+postgresDriver` is refused as a mixin for `capabilities` blocks.

**A supplied mixin answers only a name the schema leaves free.** The binder treats an inclusion's name in this order:

- **Lookup.** The name is looked up as above. Only when that finds nothing, and the name is not qualified, does the binder look among the supplied mixins. A qualified name never reaches a supplied mixin: `+public.postgres17` is looked up in the namespace `public` only, finds nothing there, and is reported as a mixin that cannot be found.
- **Hiding.** A schema's own declaration of the name, of any kind, hides the supplied mixin, as a model named `Timestamptz` hides the contributed type.
- **Types stay apart.** A supplied mixin is not a kind of scope entry. Contributed types are never candidates for an inclusion, and a supplied mixin is never a candidate for a field's type, so the two never compete for a name.
- **Diagnostics.** When the declaration that hides a supplied mixin is not a mixin, the message says so instead of saying the mixin cannot be found: `"postgres17" here is the model declared in contract.prisma, not a mixin. It hides the mixin Prisma supplies under that name.`
- **Asking the binder.** `suppliedMixinOf(node)`, where `node` is the inclusion's name, answers which supplied mixin an inclusion names. `symbolForNode` has no resolution for it.

**Where the keys are anchored.** A declared mixin's keys are shared, as every mixed-in member is: each keeps its position in the mixin. A supplied mixin's keys have no position of their own, so each is placed at the inclusion, `+postgresDriver`. Every diagnostic about them, and every position an interpreter records for them, is then in the author's file.

**A key provided twice** follows the rule for members provided twice. An inclusion that repeats keys gets one error, at the inclusion, listing the repeated keys. A key written in the block after an inclusion that provided it is reported at that key. So `+postgres17` followed by `+postgres18` is an error at `+postgres18`.

**The binder is built with the source's supplied mixins.** `createBinder` takes them as a required input:

```ts
const { binder, diagnostics } = createBinder({
  sources,
  symbolTable,
  context,
  capabilityMixins: source.capabilityMixins ?? [],
});
```

Before the SQL family's contract source interprets a schema, it checks that the binder it was given was built with the source's own mixins, compared by name and keys, in order, and throws if not. A binder built without them would report every supplied inclusion as a mixin it cannot find.

**Reserving `capabilities` as a keyword breaks no schema of Prisma's own block kinds.** A top-level `capabilities { … }` with no name was read before as a block with no name, which the symbol table dropped silently. A named `capabilities Foo { … }` was an unsupported top-level block, because no family or extension in this repository claims the keyword. An extension elsewhere could have registered a block descriptor with the keyword `capabilities`. A schema using that extension's block now fails: the parser reads the block as the contract's `capabilities` block, and its entries are not capability keys. Such an extension must claim another keyword. The keyword is reserved for the block; field names, entry keys and model names spelled `capabilities` are unaffected.

## Consequences

- An error a family interpreter raises on a mixin's member is reported once per including block, and every report points at the member in the mixin. Errors about an inclusion itself point at the inclusion.
- A mixin that nothing includes is checked by the parser, the symbol table and the binder. No family interpreter reads it, so an error only an interpreter would find is not reported until a block includes the mixin. There is no unused-mixin warning.
- Code that reads a block's members reads them from the block's symbol, after the binder has been created; the block's syntax node does not contain mixed-in members.

## Alternatives considered

- **Attributes: `mixin <Name> { @@for(<keyword>) … }` with `@@include(<Name>)`.** Not chosen. An attribute's meaning comes from a specification a family or an extension contributes. `@@for` and `@@include` would be the only attribute names the core language resolves itself, and no extension could use them. `@@for` would have to be the first member, because the parser cannot read the body before it knows the keyword, and `@@include` would be the only attribute whose position matters.
- **`mixin <Name> for <keyword> { … }` with a spread, `...<Name>`.** Not chosen. It carries the same information with one more header word. The chosen form puts the keyword first, where every block has it and where the parser already reads it to choose the body grammar.
- **A keyword member, `include Timestamps`.** Not chosen. That text is already a field named `include` of type `Timestamps`.
- **Resolving names where a mixin is included.** Not chosen. One written name would mean different things in different including blocks, and hover and go-to-definition inside a mixin body would have no single answer.
- **Copying members into each including block.** Not chosen. A reference to a mixed-in field would resolve to a different symbol in each block, so rename would not reach the mixin. Copies would let interpreter errors point at the inclusion, but would also move errors that are the mixin's own fault.
- **A marker attribute on an ordinary block.** Not chosen. Every reader of models, enums or blocks would have to learn to skip marked ones. A declaration of its own kind is skipped by readers that know nothing about mixins.
- **Expansion in each interpreter.** Not chosen. Every family interpreter and every extension's block kind would have to implement inclusion, and they could disagree on order and duplicates.
- **Resolving inclusion names while the symbol table is built.** Not chosen. Two components would decide what a name refers to, and the symbol table would need a scope of its own and a staged construction, so that a lookup made while one block is built could see declarations that are built later.
- **Placing members after all binding.** Not chosen. A block's own attributes can name a mixed-in field, so the binder would need a block's placed fields before they exist.

## References

- [ADR 104 — PSL extension namespacing & syntax](ADR%20104%20-%20PSL%20extension%20namespacing%20%26%20syntax.md)
- [ADR 126 — PSL top-level block SPI](ADR%20126%20-%20PSL%20top-level%20block%20SPI.md)
- [ADR 129 — Tagged literals write values of data types](ADR%20129%20-%20Template-Tagged%20Literals%20for%20Extensions.md)
- [ADR 252 — An earlier Prisma version's schema is a contract source](ADR%20252%20-%20An%20earlier%20Prisma%20version%27s%20schema%20is%20a%20contract%20source.md)
- [ADR 262 — Block specs bind top-level block values](ADR%20262%20-%20Block%20specs%20bind%20top-level%20block%20values.md)
