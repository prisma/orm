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

`@onUpdate` takes no literal: a value that every update resets is not a default, and nobody asked for it. Its message says that a literal belongs in `@onCreate`. A type alias may carry `@onCreate(false)`, as it may carry a generator.

Only the ORM fills it: `db.mql.from(...).insertOne(...)` and `db.raw` do not, as with `now()` today. The skill says so where it teaches `@onCreate`.

The attribute promises nothing about reads. In a Prisma 8 schema a document without the field makes a read fail and name the document, so the attribute's documentation says to backfill the field when you add it. Only for a contract read from a Prisma 6 schema does a read fill the literal, as Prisma 6 did; the project on document reads decides and builds that ("When a missing value is filled" in `projects/mongo-document-reads/spec.md`).

## How a literal is read

**PSL.** As any written value is: by the authoring entry for its syntax and the cast rule of ADR 254, into the field's codec (`readWrittenValueIntoCodec`, once per element for a list). An enum field takes a member's name, a `Json` field a `json` literal, a list field a list of element literals. A function still may not fill a list. The MongoDB attribute registry gives `onCreate` its own spec, which sends a call to the framework's generator arm, so today's precise messages stay, and everything else to literal arms. Those arms exist only in the SQL family, so MongoDB has its own, and a test reads the same literals through both.

**TypeScript.** `.onCreate` takes an application value (`Date`, `bigint`, `Uint8Array`) or a `gen` call, and the value goes through the codec. A `Json` value may look like a call (`{ name: 'now', args: {} }`), so the MongoDB builder marks the calls its own `gen` makes and treats everything unmarked as a value. An enum field takes what `.default()` takes on SQL. `.many()` must come before `.onCreate([])`; the other order gets a message that says so.

Neither changes `packages/1-framework`.

### Refused, in the builder, for every source

| Case | Why |
| --- | --- |
| The field stored as `_id`, also through an alias | A second document would collide |
| A field of a value object, or a field that holds one | An execution default names a collection's field |
| A variant's own field | As for generators today: a default applies to every document of the collection |
| The discriminator field | A create on the base could store a variant without its fields |
| A `Bson` field | PSL has no way to write a BSON value |
| `null`, and `Json`'s JSON null | The client can't tell it from a missing value. `null` is allowed only as an element of a list whose elements are nullable |
| A scalar literal from an alias on a list field | It is not a list |
| A field that another model of the same collection also stores, unless that model gives it the same type, list form, enum and default | The default is stored by collection and field name, so it would fill the other model's documents too |

## What the contract stores

```json
{
  "ref": { "namespace": "unbound", "entry": "accounts", "field": "active" },
  "onCreate": { "kind": "generator", "id": "literal", "params": { "value": false } }
}
```

- `id` is `literal`. The id and its generator belong to the MongoDB family, as `timestampNow` does, and the adapter registers it. Its stability is `'field'`.
- `field` is the stored name.
- `params.value` is the value in the contract form of the field's data type: `codec.dataType.toContract(codec.toDataTypeValue(value))`. `readContractValue(codec, value, typeParams)` reads it back.

| Codec | `params.value` |
| --- | --- |
| Boolean, String, Int32, Double | The JSON value: `false`, `"anon"`, `7`, `1.5` |
| Int64, read as `bigint` or `number` (a Prisma 6 `Int` is one) | Digits as text: `"7"` |
| Decimal128, dates and times | Text |
| Binary | Base64 text |
| ObjectId | 24 hex digits |
| Json | The JSON value. Object keys come back in sorted order |
| Enum | The member's stored value |
| Any list | An array of the above. The field's `many`, not the value, says that it is a list |

- The entry is part of `execution`, so it changes `executionHash` and not the storage hash. A Prisma 6 database's signature does not change when a default does.

**One implementation reads it,** in `@internal/mongo-contract`: a function that finds a field's literal in the contract by collection and stored name, in its stored form, and one that decodes a stored literal with a codec. They are two because the runtime never reads the contract (ADR 209): a read's plan carries the stored form and the runtime decodes it. The execution context, the read side and the migration operation all use them. Decoding returns a fresh value each time, copying the JSON first, because a caller may change what it gets: a `Date` handed to a user must not be the default of the next read. The execution context decodes each default once when it is created, so a value the codec refuses fails before any query. The project on document reads merges first and adds both, with the id.

## Adding such a field to a collection that has documents

Today a plan fills a new required field with a temporary value of its type, `false` for a boolean, and never looks at an execution default (`planFieldFills`). With `active Boolean @onCreate(true)` the old documents would get `false` in silence. The plan writes the literal instead, also for an enum, which has no temporary value, and for a list, and does not call it temporary. `--backfill` still wins, and a unique index still stops the fill with its warning. `db update` does the same. The contract-fields project changes the same file in its slice A4, which merges first.

## The Prisma 6 reader

`@default(<literal>)` on a model's field becomes this entry: booleans, numbers, strings, enum members by name, lists, `Json` text, `BigInt`, `Bytes` as base64 and `DateTime` as ISO text, each as Prisma 6 reads it. `@default("null")` on a `Json` field stays refused. Prisma 6 refuses two models with one `@@map`, so the rule about a shared collection needs no message in the reader. Prisma 6 writes a literal default on every kind of create, on optional fields and lists too ([run](../prisma6-probe/create-defaults/output.txt)).

What Prisma 6 does on read with a document that lacks the field is in [the run](../prisma6-probe/missing-fields/output.txt); the project on document reads owns doing the same.

## Alternatives

- **A new kind in the execution section, `{ kind: 'literal', value }`.** It says what it is, but the section's type and its reader are the framework's, and every family would have to handle it.
- **A named function, `@onCreate(value(false))`.** It would fit the function-only rule, and it adds a word that says nothing.
- **`@default(false)` on MongoDB meaning a client value.** Familiar, but it gives one attribute two meanings, which ADR 275 removed.
- **Text for a `Json` literal.** It would keep the order of object keys, which canonicalization sorts, but break the rule that a value has its data type's contract form. The guide says that Prisma 8 stores such an object with sorted keys.
- **Decoding in the generator.** A generator gets only its params, not the field's codec, so the codec's id would have to be repeated in them.

## Acceptance

1. The parity suite writes each kind of literal above in PSL and TypeScript, with byte-identical contracts.
2. Every create method, and the insert half of `upsert`, stores the literal with the BSON type the field's codec stores, on a real server, for each MongoDB scalar type that has a literal form.
3. A literal the field's type does not admit is refused at the literal, in PSL and TypeScript.
4. The reader's fixtures cover each Prisma 6 literal, and a create through Prisma 6 and through Prisma 8 stores the same document, except for the order of keys inside a `Json` object.
5. Each refusal is tested from PSL and TypeScript, where both can write the case.
6. A value read from the contract and then changed does not change the next one.
7. ADR 275 and ADR 158 are amended: the literal, its stored form, the reserved id, that it promises nothing about reads, and why SQL keeps functions only.
8. A plan and `db update` that add a required field with a literal default write the literal into existing documents, tested for a boolean `true`, an enum, a list, a `--backfill` statement and a unique index.
9. `packages/1-framework` is unchanged.

`contract print` can write the literal back from the field's type, not through the generator registry. The project that builds it for MongoDB is told.
