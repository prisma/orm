---
type: ADR
title: "Execution enums"
description: "An enum is a set of allowed values together with how it is enforced, and the contract states both: a check derived from its members, a native enum type, or a native `enum` column on MySQL and MariaDB. The domain part has the names and values, the storage part the *value set* that columns refer to. Queries on SQL don't check values themselves; a MongoDB read does, although some reads don't yet. `db.enums` gives the members."
x-belongs-to: "/design/subjects/types-and-values.md"
---

# ADR 157 — Execution enums

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Types and values](../../design/subjects/types-and-values.md). <!-- recall -->

**Status:** Accepted

## Decision

An enum is **a set of allowed values** plus **an explicit mechanism that enforces it**. The contract states both, so nothing decides later, from the target, how an enum is enforced:

- The domain plane holds the enum: its member names, values and codec.
- The storage plane holds a *value set*, the allowed values as they are stored, which columns reference.
- The enforcement is in the contract, too: a check derived from the members, or a native enum type.

The client reads the allowed values from the contract, as `db.enums` and, for native Postgres enums, `db.nativeEnums`. So every query lane takes them from one implementation. The MongoDB ORM also checks a written value against `db.enums`, and a MongoDB read checks a stored value against the value set, because nothing in the database does where a collection has no validator ([ADR 356](ADR%20356%20-%20A%20MongoDB%20read%20returns%20a%20value%20of%20the%20field's%20type,%20or%20fails.md)); [some reads don't do this yet](ADR%20356%20-%20A%20MongoDB%20read%20returns%20a%20value%20of%20the%20field's%20type,%20or%20fails.md#gaps-that-remain).

## Why

Developers want to write "this column is an enum with these values" and have three things line up: the database enforces the values, the client knows them, and the contract says what the database schema must satisfy.

Postgres has native enum types, but not every SQL target does, and even on Postgres teams avoid them, because removing or reordering a value means rebuilding the type. So "enum" is not one storage primitive that is portable across targets.

Without an explicit representation, two problems follow:

- **An ambiguous contract.** It says "enum", and the system chooses between a native type and a check from the target. The same JSON then means different database schemas, which undermines schema verification and makes a diff less meaningful.
- **Lanes that drift apart.** Each query lane invents its own validation and its own way to show the allowed values.

## How enums are realized

**A domain enum.** PSL writes `enum Name { Member = <value> }` with an optional `@@type("<codec id>")`. Without `@@type`, the codec is inferred from the members: text members take the target's text codec, integer members take its integer codec, and any other members are the error `PSL_ENUM_CANNOT_INFER_TYPE`. TypeScript writes `enumType(name, codec, member(...))`. The contract holds the enum at `domain.namespaces.<ns>.enum.<Name>`, where `<ns>` is the target's default namespace (`public` on Postgres), whatever namespace the model that uses it is in. It holds the `codecId` and the ordered `members`, each a `{ name, value }` pair. The value is in the form the codec stores it, so a `pg/int4@1` member is the number `1` and a `pg/int8@1` member is the string `"1"`. A PSL member is a written value, read by the cast rule of [ADR 254](<./ADR 254 - Data types and casts.md>) as a column default is: a `pg/int8@1` member is written `Low = 1`, and `Low = "1"` is refused with `PSL_VALUE_TYPE_INCOMPATIBLE` because `pg/int8` has no cast from text. MongoDB PSL does not read members by that rule yet; it reads each member as JSON through the codec.

**A value set.** The contract build also writes `storage.namespaces.<ns>.entries.valueSet.<Name>` in the same namespace: the ordered stored values. Both the SQL and the Mongo family write it. A field typed by the enum carries a `valueSet` reference to the domain enum, and on SQL its column carries a `valueSet` reference to the value set. A reference names the plane, the entity kind, the namespace and the name.

**Why an enum has two representations.** The domain enum is the application's concept: the member names, the values and the codec. The emitted domain types and `db.enums` read it. The value set is its storage projection: the stored values a column references, which a reader of the storage plane can resolve without the domain plane. Both are written from the one declaration. A native enum has no domain enum. Besides its `native_enum` entry, it gets a value set with the same members, because `valueSet` is a core SQL entity kind: the emitter writes value sets into the contract types, where `db.nativeEnums` and the column types read them, and it does not emit pack kinds such as `native_enum`.

**The derived check.** On a `managed` table, the SQL contract build derives a check from the column and the enum's members, and stores it as an opaque wire-named expression ([ADR 244](<./ADR 244 - Check constraints are opaque wire-named expressions.md>)). This ADR calls it the derived check. A scalar column gets `"col" IN (...)`. A list column gets `array_remove("col", NULL) <@ '{...}'`, and a second derived check, `array_position("col", NULL) IS NULL`, when its elements are not nullable. SQLite has no check renderer, so it derives no checks (ADR 244). Mongo enforces membership with the `enum` keyword of the collection's `$jsonSchema` validator.

**A domain enum on MySQL and MariaDB.** These targets store a domain enum in a native `enum('A','B')` column type and derive no check. A column typed by the enum has the data type `mysql/enum`. The target's namespace factory (`packages/3-targets/mysql/1-mysql/1-target/src/core/mysql-database.ts`) writes the members of the value set the column names into the column's `typeParams.values`, in declared order, and refuses a column whose own members differ. So PSL, `defineContract` and a loaded `contract.json` all produce the same column. For this schema:

```prisma
enum Role {
  USER
  ADMIN
}

model User {
  id   Int  @id @default(autoincrement())
  role Role
}
```

the `role` column is:

```json
{
  "codecId": "mysql/enum@1",
  "dataType": "mysql/enum",
  "nullable": false,
  "typeParams": { "values": ["USER", "ADMIN"] },
  "valueSet": { "entityKind": "valueSet", "entityName": "Role", "namespaceId": "unbound", "plane": "storage" }
}
```

The data type `mysql/enum` is named by the text the catalog prints, `enum('USER','ADMIN')`, so `db verify` compares the members and their order, and a change to the members is a change of the column's type. The database enforces membership when its SQL mode is strict, which is the default on MySQL 8.4 and MariaDB 10.11. The MySQL driver's session setup removes `NO_BACKSLASH_ESCAPES`, `ANSI_QUOTES` and `ANSI` from the session's `sql_mode` and adds `NO_AUTO_VALUE_ON_ZERO`; it leaves `STRICT_TRANS_TABLES` and `STRICT_ALL_TABLES` as the server has them. Without strict mode, or under `INSERT IGNORE`, the server stores a value that is not a member as the empty string, with only a warning; the MySQL renderer never writes `INSERT IGNORE`. A native column type is used rather than a `varchar` with a derived check because it is what MySQL schemas already use, so an existing database can be adopted unchanged. MySQL has no `CREATE TYPE`, so a separate named enum entity, as with a native Postgres enum, does not apply.

**A native Postgres enum.** PSL writes a `native_enum` block and types a column `pg.enum(Name)`. TypeScript writes `nativeEnum(name, ...values)`, with `.map(typeName)` for the Postgres type name, and types a column `pg.enum(handle)`:

```ts
import { int4Column } from '@internal/adapter-postgres/column-types';
import { defineContract, field, model, nativeEnum, pg } from '@internal/postgres/contract-builder';

const AalLevel = nativeEnum('AalLevel', 'aal1', 'aal2', 'aal3').map('aal_level');

const contract = defineContract({
  models: {
    Session: model('Session', {
      fields: {
        id: field.column(int4Column).id(),
        aal: field.column(pg.enum(AalLevel)).optional(),
      },
    }).sql({ table: 'sessions' }),
  },
});
```

The contract holds a `native_enum` storage entry keyed by the Postgres type name (`aal_level`), a value set derived from it keyed by the entity name (`AalLevel`), and columns with `dataType: "pg/enum"`, `typeParams.typeName` and a `valueSet` reference to that value set. A native enum has no domain entity. Its domain field has `typeParams.typeName` and no `valueSet` reference, and its emitted type comes from the storage value set. PSL member names such as `OPEN` do not reach the contract: the entry and the value set hold the values only, and `db.nativeEnums` names each member by its value. The database type enforces membership, so no check is derived.

**Execution.** On SQL, no runtime code reads a column's `valueSet` reference. On MongoDB, a query's result shape takes the members from the value set that a field's reference names, and a read refuses any other value ([ADR 356](ADR%20356%20-%20A%20MongoDB%20read%20returns%20a%20value%20of%20the%20field's%20type,%20or%20fails.md)); [some reads don't do this yet](ADR%20356%20-%20A%20MongoDB%20read%20returns%20a%20value%20of%20the%20field's%20type,%20or%20fails.md#gaps-that-remain). The client exposes accessors. `db.enums` holds each domain enum, built from the domain plane, with members decoded as [The accessor holds decoded values](#the-accessor-holds-decoded-values) describes. On Postgres it is `db.enums.<ns>.<Name>`; SQLite, MySQL, MariaDB and Mongo expose `db.enums.<Name>`, from the unbound namespace. On Postgres, `db.nativeEnums.<ns>.<Name>` holds the native enums: the namespace's value sets, minus each one a domain enum names. On SQL targets the database enforces membership, through the derived check or the native type (on MySQL and MariaDB, only in strict SQL mode), and query lanes do not check it. The Mongo ORM checks a written value against `db.enums`. `has()`, `nameOf()` and `ordinalOf()` also find a value that the enum's data type holds equal to a member in another stored form, such as `0.50` for the `pg/numeric` member `0.5` (ADR 254, `equalityKey`). The emitted types narrow a field's read and write types to the members, except when the enum's codec sets `keepsWrittenForm`: then a read can return a member in another form, so the field keeps the codec's type.

**Which codecs can type an enum.** A codec without the `equality` trait, or one that sets `enumRefusal`, cannot type an enum ([ADR 254](<./ADR 254 - Data types and casts.md>), amendment of October 7, 2026). On a `managed` table of a target that derives checks (Postgres today), each member of an enum column must be stored as a string or a finite number. On a `managed` MongoDB collection, an enum whose codec stores a BSON type that a collection validator cannot list, such as `long`, is refused; MongoDB PSL treats every collection as managed. In TypeScript these refusals are `CONTRACT.ENUM_INVALID`. PSL reports a refused codec, and the MongoDB refusal, as `PSL_EXTENSION_INVALID_VALUE`. For a SQL member that is neither a string nor a finite number, PSL throws `CONTRACT.ENUM_INVALID` as an error with no source position.

**Example.** This schema declares one domain enum and one native enum:

```prisma
native_enum TicketStatus {
  OPEN   = "open"
  CLOSED = "closed"
  @@map("ticket_status")
}

enum Priority {
  @@type("pg/int8@1")
  Low  = 1
  High = 10
}

model Ticket {
  id       Int                     @id
  status   pg.enum(TicketStatus)
  priority Priority

  @@map("tickets")
}
```

The domain plane holds the domain enum and the field that references it:

```json
{
  "domain": {
    "namespaces": {
      "public": {
        "enum": {
          "Priority": {
            "codecId": "pg/int8@1",
            "members": [
              { "name": "Low", "value": "1" },
              { "name": "High", "value": "10" }
            ]
          }
        },
        "models": {
          "Ticket": {
            "fields": {
              "priority": {
                "nullable": false,
                "type": { "codecId": "pg/int8@1", "kind": "scalar" },
                "valueSet": { "entityKind": "enum", "entityName": "Priority", "namespaceId": "public", "plane": "domain" }
              },
              "status": {
                "nullable": false,
                "type": { "codecId": "pg/enum@1", "kind": "scalar", "typeParams": { "typeName": "ticket_status" } }
              }
            }
          }
        }
      }
    }
  }
}
```

The storage plane holds the native type, both value sets, the columns and the derived check:

```json
{
  "storage": {
    "namespaces": {
      "public": {
        "entries": {
          "native_enum": {
            "ticket_status": { "kind": "postgres-enum", "members": ["open", "closed"], "typeName": "ticket_status" }
          },
          "table": {
            "tickets": {
              "checks": [
                { "expression": "\"priority\" IN ('1', '10')", "name": "tickets_priority_check_8f50aef7", "prefix": "tickets_priority_check" }
              ],
              "columns": {
                "priority": {
                  "codecId": "pg/int8@1",
                  "dataType": "pg/int8",
                  "nullable": false,
                  "valueSet": { "entityKind": "valueSet", "entityName": "Priority", "namespaceId": "public", "plane": "storage" }
                },
                "status": {
                  "codecId": "pg/enum@1",
                  "dataType": "pg/enum",
                  "nullable": false,
                  "typeParams": { "typeName": "ticket_status" },
                  "valueSet": { "entityKind": "valueSet", "entityName": "TicketStatus", "namespaceId": "public", "plane": "storage" }
                }
              }
            }
          },
          "valueSet": {
            "Priority": { "kind": "valueSet", "values": ["1", "10"] },
            "TicketStatus": { "kind": "valueSet", "values": ["open", "closed"] }
          }
        }
      }
    }
  }
}
```

The emitted row type has `priority: 1n | 10n` and `status: 'open' | 'closed'`.

### The accessor holds decoded values

`db.enums` holds each member as the value a query returns for it: the enum's codec reads the member's stored form with `fromDataTypeValue`, so an int8 member stored as `"1"` is `1n` and a timestamp member is a `Date` or a Temporal value. `has()`, `nameOf()` and `ordinalOf()` find a value equal to a member: a primitive by SameValueZero, an object by its kind and the form the codec stores it in.

A client resolves every enum's codec when it builds `db.enums`, so a client refuses a contract whose enum codec its runtime lacks, with `RUNTIME.CODEC_DESCRIPTOR_MISSING`. It decodes an enum's members when the enum is first read, once, so a codec that needs something the runtime lacks, such as a global `Temporal`, fails only when that enum is read. An immutable member is handed out as decoded; a mutable one, such as a `Date`, is copied on every read. The Mongo ORM checks a written enum value against the same accessors.

## Hashing implications

The value set, the derived checks and the `native_enum` entry are storage facts. Each is part of `storage`, so a change to any of them changes `storageHash`. Helpers that the client derives from the contract don't affect signature verification.

## Consequences

- **Explicit contracts:** no target reinterprets what "enum" means.
- **A portable mechanism:** a value set and a derived check work without a native enum type.
- **Shared behaviour:** the allowed values come from one implementation for all lanes.
- Enforcement differs by target, and a target without a check renderer enforces nothing, as described above.

## Alternatives considered

- **A field or column type that is either a codec or an enum.** Every field and column has a codec, and much of the system relies on that. A codec is the type; an enum is a restriction added on top of it, so the field keeps its codec and gains a `valueSet` reference.
- **An enum entity in the storage plane.** Without a native type there is no database object to name, so a storage "enum" would be a domain concept in the plane that holds concrete database objects. The value set is the storage form: it states the permitted stored values and nothing else.
- **A native `CREATE TYPE … AS ENUM` as the realization.** It exists only on Postgres, a value cannot be removed without rebuilding the type, a new value cannot be used in the transaction that adds it, and it holds only text. A value set and a check make adding, removing and renaming a value an ordinary table change on every SQL database. Native enums that a database already has are supported as externally managed types ([ADR 286](<./ADR 286 - Prisma 8 does not fully manage native Postgres enums.md>)).
- **The permitted values written on each column or check.** That repeats the list at every use. A named value set holds the values once per namespace, and a column's reference to it resolves without leaving the storage plane.
- **A column default that references a domain enum member.** Storage must be plannable without the domain plane, so a storage-to-domain reference is not allowed. The column carries the stored value; the member, where it is recorded, is on the domain field.
- **A marker that names the realization.** The structure already says it: a text column with a value set and a check, or a column of a native type. A marker would be a second statement of the same fact, free to disagree with the first.
- **Authoring an enum as a `Map`, a plain object, or an array of pairs.** A `Map` loses the literal types. A plain object reorders keys that look like integers, and its members collide with the type's own properties. An array of pairs is awkward to write. `enumType(name, codec, member(...))` keeps order and literal types and reads as a declaration.
- **A runtime validator for each enum.** The emitted union type and the database's check already enforce membership; a third check adds nothing. MongoDB is the exception, on writes and on reads: a collection that Prisma doesn't manage, or that comes from a Prisma 6 schema, has no check in the database.
- **Check a MongoDB enum only on a write.** This was the design before reads checked it. A document that something else wrote, or that is older than the enum, then reads as a value that the field's type doesn't have, and the application fails later, far from the cause.
- **An existing enum library.** Libraries such as Zod's `z.enum` and Effect's `Schema.Enums` either treat the member name as the value and allow only strings, or build runtime classes, and Prisma 8 emits no executable code for a contract, only `contract.json` and its types. None keeps order, separate names and values, and literal types together.
- **Named sets in `storage.sets`, and structured checks that reference them,** `{ kind: "inSet", column, setRef }`. A set held its members as canonical strings with a codec id, and a check named a column and a set. The idea stands, and the value set carries it. The structured check failed because Postgres reprints a check's expression, so the check couldn't be recognized in the database ([ADR 244](<./ADR 244 - Check constraints are opaque wire-named expressions.md#why-the-structured-shape-could-not-hold>)).
- **An enum only in the model section.** SQL lanes work on tables and columns, and the database enforces constraints there, so a reader of the storage plane needs the values without the domain plane.

## Related

- ADR 155 — Driver/Codec boundary value representation and responsibilities
- [ADR 244 — Check constraints are opaque wire-named expressions](<./ADR 244 - Check constraints are opaque wire-named expressions.md>)
- [ADR 254 — Data types and casts](<./ADR 254 - Data types and casts.md>)
