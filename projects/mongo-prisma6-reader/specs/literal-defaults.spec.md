# Slice spec: literal defaults on create (MongoDB)

Two other projects read what this stores: the one on document reads fills the literal when a stored document lacks the field, and the one on contract fields writes it into old documents when a collection gets its validator. So the stored shape is settled first, before the slice is built.

## What a user writes

```prisma
enum Role {
  User  = "user"
  Admin = "admin"
}

model Account {
  id     ObjectId @id @map("_id")
  active Boolean  @onCreate(false)
  role   Role     @onCreate(User)
  tags   String[] @onCreate([])
  since  DateTime @onCreate(date`2026-01-01T00:00:00Z`)
}
```

```ts
active: field.scalar(type.Boolean()).onCreate(false),
```

A create that leaves the field out stores the literal, and the field is optional in the create input. A field the caller sets keeps its value, `null` included. This is how `now()` behaves today.

ADR 275 decides the attribute: "the attribute names who writes the value: `@default` is the database, `@onCreate` and `@onUpdate` are the client". `@default(false)` stays refused on MongoDB, with the message naming `@onCreate(false)`. On PostgreSQL, SQLite and MySQL `@onCreate` keeps taking functions only, because there the database fills a literal.

`@onUpdate` takes no literal: a value that every update resets is not a default, and nobody asked for it. A type alias may carry `@onCreate(false)`, as it may carry a generator.

## How a literal is read

As any written value is: by the authoring entry for its syntax and the cast rule of ADR 254, into the field's codec (`readWrittenValueIntoCodec`, which enum members use). An enum field takes a member's name. A list field takes a list of element literals; today a list may not generate a value, and that stays true for functions. A `Json` field takes a `json` literal. A field holding a value object takes none. An optional field takes one. The field stored as `_id` takes none, because a second document would collide.

In PSL the MongoDB attribute registry gives `onCreate` its own spec, which tries a literal beside the framework's generator arm. In TypeScript the MongoDB field builder's `.onCreate` takes a value or a `gen` call. Neither changes `packages/1-framework`.

## What the contract stores

```json
{
  "ref": { "namespace": "unbound", "entry": "accounts", "field": "active" },
  "onCreate": { "kind": "generator", "id": "literal", "params": { "value": false } }
}
```

- `id` is `literal`, registered by the MongoDB target and served by its adapter, like every other generator.
- `params.value` is the value in the form the field's codec writes to `contract.json` (`encodeJson`), as an enum member's `value` is. A date is its JSON text. For a list it is an array of such values. `null` never appears.
- `field` is the stored name.
- The entry is part of `execution`, so it changes `executionHash` and not the storage hash. A Prisma 6 database's signature does not change when a default does.

A reader that needs the application value decodes `params.value` with the codec of the field stored under that name in that collection. The MongoDB execution context does it once, when it is created, and hands the generator the decoded value. A value the codec cannot decode fails there, before any query.

## The Prisma 6 reader

`@default(<literal>)` on a model's field becomes this entry: booleans, numbers, strings, enum members by name, lists, `Json` text, `BigInt`, `Bytes` as base64 and `DateTime` as ISO text, each as Prisma 6 reads it. A literal inside a composite type stays refused, because `ref.field` names a collection's field. `@id @default(5)` stays refused.

What Prisma 6 does on read with a document that lacks the field is in [the run](../prisma6-probe/missing-fields/output.txt); the project on document reads owns doing the same.

## Alternatives

- **A new kind in the execution section, `{ kind: 'literal', value }`.** It says what it is, but the section's type and its reader are the framework's, and every family would have to handle it.
- **A named function, `@onCreate(value(false))`.** It would fit the function-only rule, and it adds a word that says nothing.
- **`@default(false)` on MongoDB meaning a client value.** Familiar, but it gives one attribute two meanings, which ADR 275 removed.
- **Decoding in the generator.** A generator gets only its params, not the field's codec, so the codec's id would have to be repeated in them.

## Acceptance

1. The parity suite writes each kind of literal above in PSL and TypeScript, with byte-identical contracts.
2. Every create method, and the insert half of `upsert`, stores the literal with the BSON type the field's codec stores, on a real server, for each MongoDB scalar type that has a literal form.
3. A literal the field's type does not admit is refused at the literal, in PSL and TypeScript.
4. The reader's fixtures cover each Prisma 6 literal, and a create through Prisma 6 and through Prisma 8 stores the same document.
5. `packages/1-framework` is unchanged.
