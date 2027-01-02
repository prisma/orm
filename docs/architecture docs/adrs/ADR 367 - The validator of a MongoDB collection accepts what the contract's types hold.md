---
type: ADR
title: "The validator of a MongoDB collection accepts what the contract's types hold"
description: "Prisma derives a strict, closed `$jsonSchema` validator for every managed MongoDB collection, except from a Prisma 6 schema. An `Int`, `BigInt` or `Float` field accepts an `int`, a `long` or a `double` if its type holds the value exactly, and a data type declares such values. The first branch of a field's `anyOf` names the BSON type that Prisma writes. List fields are required, and each root model has a branch in name order. All of it is in the storage hash."
x-presents: [POS-98990, POS-17176, POS-99002, POS-43021]
x-belongs-to: "/design/subjects/databases/mongodb.md"
---

# ADR 367 — The validator of a MongoDB collection accepts what the contract's types hold

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [MongoDB](../../design/subjects/databases/mongodb.md). <!-- recall -->

**Status:** Accepted
**Date:** 2027-01-02
**Domain:** Contract & Schema, MongoDB family
**Builds on:** [ADR 224](ADR%20224%20-%20Control%20Policy%20%E2%80%94%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md), [ADR 254](ADR%20254%20-%20Data%20types%20and%20casts.md), [ADR 332](ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md), [ADR 360](ADR%20360%20-%20A%20MongoDB%20contract%20lists%20the%20documents%20each%20collection%20holds.md)

## At a glance

```prisma
model Product {
  id    ObjectId @id @map("_id")
  stock Int
  tags  String[]

  @@map("products")
}
```

Prisma creates the collection `products` with this validator:

```json
{
  "validationLevel": "strict",
  "validationAction": "error",
  "jsonSchema": {
    "bsonType": "object",
    "properties": {
      "_id": { "bsonType": "objectId" },
      "stock": {
        "bsonType": ["int", "long", "double"],
        "anyOf": [
          { "bsonType": "int" },
          { "bsonType": ["long", "double"], "multipleOf": 1, "minimum": -2147483648, "maximum": 2147483647 }
        ]
      },
      "tags": { "bsonType": "array", "items": { "bsonType": "string" } }
    },
    "required": ["_id", "stock", "tags"],
    "additionalProperties": false
  }
}
```

Prisma writes `stock` as an `int`. A script that stores 5 as a `double` or as a `long` is accepted too, because an `Int` holds that value exactly. 2.5 and 3000000000 are refused.

## Decision

**MongoDB refuses a document that the contract can't describe, whoever writes it, unless the write skips validation.** The validator of a managed collection is closed: a field that the contract doesn't name is refused, in the document and in each object that it describes. It has the validation level `strict` and the action `error`, so it holds for every insert and every update, except one that sets `bypassDocumentValidation`, as some of Prisma's own migration operations do. A contract that is read from a Prisma 6 schema has no validators.[^POS-98990]

[^POS-98990]: **POS-98990.** The validator of a MongoDB collection must be closed, with the validation level `strict` and the validation action `error`. *Applies to:* Every collection whose control policy is `managed`, in a contract that isn't read from a Prisma 6 schema. Closed means that the document, and each object that the validator describes, may hold only the fields that the contract names. A `Json` or `Bson` value isn't described, and neither is a type below the point where it contains itself.

Prisma's own collections keep the contract and the validators that 8.0.1 released, so the rules for numbers here don't apply to them, because a released hash of theirs never changes ([ADR 339](ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md)).

**An `Int`, a `BigInt` and a `Float` accept an `int`, a `long` or a `double`, if the field's type holds the value exactly:**

| Field | `int` | `long` | `double` |
| --- | --- | --- | --- |
| `Int` | every one | in the 32-bit range | whole, in the 32-bit range |
| `BigInt` | every one | every one | whole, up to 2^53 - 1 in size |
| `Float` | every one | up to 2^53 - 1 in size | every one |

[^POS-17176]

[^POS-17176]: **POS-17176.** A number field must accept a number stored as an `int`, a `long` or a `double` if the field's data type holds the value exactly. *Applies to:* `Int`, `BigInt` and `Float` on MongoDB, with every codec of their data types, in a field, a list and a value object. A `double` in an `Int` or a `BigInt` has to be whole, and one in a `BigInt`, like a `long` in a `Float`, at most 2^53 - 1 in size. So a `Float` refuses a larger `long`, also one that a `double` holds exactly. One exception: Prisma's own collections keep the validators that 8.0.1 released.

This goes by the data type, so it holds for every codec of the three, and wherever such a field stands. Prisma writes only one of the types: `int`, `long` and `double`, in this order.

**`Decimal` accepts only a `decimal`.**[^POS-47562]

[^POS-47562]: **POS-47562.** A `Decimal` field must accept only the BSON type `decimal`. *Applies to:* The validator of every MongoDB collection that has one.

**A data type declares the values that it accepts** beside the BSON types that Prisma writes, and the validator says for each what the data type declares. The data type must hold each of them exactly, and its codecs must read it. An extension's type can do the same.[^POS-95472]

[^POS-95472]: **POS-95472.** A MongoDB data type must hold exactly each value that it declares as accepted beside the BSON types that Prisma writes, and its codecs must read it. *Applies to:* Data types of Prisma and of extensions. One exception: `BigInt(as: number)` refuses to read a `long` above 2^53 - 1, which its data type accepts.

**The first branch of a field's `anyOf` names the BSON types that Prisma writes.** The other branches describe what else the field accepts, and the `bsonType` beside `anyOf` lists the types of all branches, in their order. Whoever reads a validator takes the type of the field from the first branch, but not from an `anyOf` in another form, such as one that somebody wrote by hand.[^POS-99002]

[^POS-99002]: **POS-99002.** The first branch of a field's `anyOf` in a validator must name the BSON types that Prisma writes, and no others. *Applies to:* Every MongoDB field and list element whose data type accepts more than Prisma writes, except in Prisma's own collections, which keep the validators that 8.0.1 released. `null` is there too if the value may be null. The `bsonType` beside `anyOf` lists the types of all branches, in their order. Migrations and the view of a database's schema take the type of the field from the first branch, but not from an `anyOf` in another form.

**The other defaults:**

- **A list field is required,** also where its elements may be null. An optional field is left out of `required`, and may be null. An embedded model, or a list of them, is never required, because the contract doesn't say whether there has to be one.
- **A collection that stores several root models has one branch for each,** in the order of the models' names, also when two are equal.
- **`Vector` is checked only as a list.** The validator says nothing about its elements or their number.

[^POS-43021] [^POS-22621]

[^POS-43021]: **POS-43021.** A list field must be required by the validator of its collection. *Applies to:* Every MongoDB list field that isn't optional itself, also if its elements may be null.
[^POS-22621]: **POS-22621.** The validator must check a `Vector` only as a list. *Applies to:* MongoDB. It says nothing about the elements or their number.

## Why

**The validator is there for the writes that don't go through Prisma.** So it has to refuse what Prisma could not read, and it must not refuse what Prisma reads without loss.

**A program often can't tell which number type it writes.** The JavaScript driver stores a whole number as an `int` up to 2,147,483,647, and a larger one as a `double`. A Python program stores the larger one as a `long`, and Java and Go have a 64-bit integer type that is stored as a `long`. If `price Float` accepted only a `double`, a script's `price: 5` would be refused and its 5.5 accepted. If `size BigInt` accepted only a `long`, both 5 and 3000000000 from a script would be refused. The same numbers would stop the migration that gives an existing collection its first validator.

**The limits are those of exactness.** From 2^53 on, a `double` no longer tells whole numbers apart, so a `BigInt` doesn't take one from there: the number may have been rounded before it was stored. For the same reason, a `Float` doesn't take a larger `long`. Some of them, such as 2^60, a `double` would hold exactly, but a validator can't describe which. `NaN` and infinity are no whole numbers, so of these three types only a `Float` takes them.

**`Decimal` stays exact,** because a program that writes decimals has to use `Decimal128` anyway. If the field took an `int` or a `long`, a script's 5 would be accepted and its 5.5 refused.

**The first branch has a meaning, because a validator is all that a database says about its fields.** `db update` can run without a saved copy of the contract that the database is at. Then it learns the type of a field only from the validator. The three number types list the same BSON types, so the list doesn't tell them apart, and the first branch does. So a change from `BigInt` to `Int` is recognised without the saved contract, and a wider list is never taken for a change of type.

**The `bsonType` beside `anyOf` repeats the types of the branches, in their order.** So a program that knows only `bsonType` still finds every type that the field accepts. It also shows that Prisma wrote the form. In an `anyOf` that somebody wrote by hand, the first branch has no meaning, so a migration takes no type from it, and only the check of the documents decides.

**The order of the root models' branches has a meaning, too.** Two models of one collection that exchange the types of a field leave the same branches in another order. Without the saved contract, this order is the only sign of it. [ADR 360](ADR%20360%20-%20A%20MongoDB%20contract%20lists%20the%20documents%20each%20collection%20holds.md#the-format) has the same order for the same reason.

**A list field is required,** because its type promises an array, and a filter for `[]` doesn't find a document without the field.

## What MongoDB does with it

MongoDB 7.0.50 and 8.0.40 gave the same results: each number type accepted and refused what the table says, in a field, in a list, in a list with nullable elements and in a value object. Three facts shape the form:

- **`multipleOf: 1` refuses `NaN` and infinity,** as well as a fraction. So it is all that the validator needs to accept only whole numbers.
- **`enum: [5]` matches 5 in every number type,** so an enum needs no form of its own.
- **`bsonType` takes one list of types.** A list inside the list is refused when the collection is created.

MongoDB returns the validator with its branches and types in the order in which they were written.

## Consequences

- **A number can keep the type that another program gave it until Prisma sets the field.** An `inc` keeps a `double` a `double`, and turns an `int` into the type that Prisma writes for the field. A sum over `long` values is a `double` if one of them is, so it is rounded from 2^53 on. A program in a typed language that reads the collection without Prisma can meet all three types.
- **When a migration casts a field, it reaches every value that the old validator accepted.** The cast gives each number the result that the number has in the type that Prisma writes.[^POS-98414] To do so it converts the number to that type first: MongoDB turns the `double` 9007199254740991 into the `decimal` 9.00719925474099E+15, and the `long` into 9007199254740991. A number that the old type can't hold is left as it is, and the check of the documents names it if the new type can't hold it either.
- **`BigInt(as: number)` can hold a value that it refuses to read:** a `long` above 2^53 - 1. It is a codec of the same data type as `BigInt`, and the validator goes by the data type.
- **The validator is longer,** in `contract.json` and in the database.
- **An `_id` follows the same rule.** A data type can't be used for it if it accepts a BSON type that MongoDB refuses there.

[^POS-98414]: **POS-98414.** A cast of a number field must reach every number that the old validator accepted, and give each the result that it has in the BSON type that Prisma writes. *Applies to:* Every MongoDB migration that casts an `Int`, `BigInt` or `Float` field, with and without the saved contract. A number that the old type can't hold is left as it is.

## What may change later

The validators of all managed collections are in the contract's storage hash. So once MongoDB is Generally Available, an unchanged contract source gives the same validator in every release of Prisma 8, with its branches and types in the same order ([ADR 332](ADR%20332%20-%20A%20hash%20covers%20what%20a%20contract%20means%2C%20by%20rules%20that%20do%20not%20change%20within%20a%20major.md)). What a data type accepts is final then. A later release can add a setting that loosens a default for one collection, because a contract that doesn't use it keeps its hash.[^POS-81819]

[^POS-81819]: **POS-81819.** Once MongoDB is Generally Available, an unchanged contract source must give the same validators in every release. *Applies to:* Every release of Prisma 8 after that, for every default here and for what each data type accepts, with the order of branches and BSON types. A new setting may loosen a default for one collection.

## Alternatives considered

- **Each field accepts only the type that Prisma writes.** The validator is short, and every stored number has one type. But it refuses values that are equal to the ones it accepts, and the other program often has no say in the type.
- **Accept only an `int` beside the written type.** It covers the driver's 5 in a `Float` and a `BigInt`. It doesn't cover 3000000000 from a script, or any integer from a program in Java or Go.
- **Accept every number type without conditions.** The validator would be shorter. But a `BigInt` would accept 2.5, which Prisma refuses to read.
- **One `bsonType` list with conditions beside it, without `anyOf`.** It is possible for `Int`. But its conditions would apply to all types of the list, and those of `BigInt` and `Float` differ by type. Without the first branch, nothing would say which type Prisma writes.
- **Write the name of the type into the validator, as `title` or `description`.** It is clearer to a person. But the planner also has to read a validator that somebody else wrote or changed, and a text can contradict the types beside it.
