---
type: Subject Page
title: "Adding a type"
description: "What a target or an extension brings to add a type: the data type, its codecs, the name in the source and the traits, and what a codec may and may not do. Also how a column type can be used that Prisma ORM doesn't know. For example: a codec never relies on what the library of a driver makes of a value. The code to write is in the reference \"Codec authoring guide\"."
x-presents: [POS-87037]
x-belongs-to: /design/subjects/types-and-values.md
---

# Adding a type

> **This page is binding.** If the product differs from it, one of the two is wrong. Find out which before you change either. It belongs to [Types and values](../types-and-values.md). <!-- recall -->

Suppose that a team wants to work with circles, for which PostgreSQL has the type `circle`, and that neither the PostgreSQL target nor an extension knows this type. Somebody then writes an extension that describes it. Nothing in Prisma ORM itself has to change, because all its parts work with any type that is described in this way.[^POS-32646] How the code looks is in the [Codec authoring guide](../../../reference/codec-authoring-guide.md).

## An extension describes a type once, for all parts of Prisma ORM

The same applies to a *target*, the package that supports one database. A description has up to four parts ([ADR 254](../../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md)):[^POS-44741]

- **The data type:** the names that the database has for it, its parameters with their limits, which values there are, their form in the contract, and the casts from other types.
- **One codec or more:** each converts the values into one kind of value for the application, and into what the driver exchanges with the database.
- **The name for the source,** such as `pgvector.Vector`, with its arguments. The same description serves the Prisma schema and TypeScript, so a type has the same name in both ([ADR 241](../../../architecture%20docs/adrs/ADR%20241%20-%20Scalar%20types%20use%20the%20authoring%20type-constructor%20channel.md)).[^POS-76362]
- **How values are written in a Prisma schema,** if the type needs a tag of its own.

If Prisma ORM knows the type of the database already, an extension brings no data type, and only a codec for it.[^POS-38282] The extension for arktype, a library that checks values against a schema, does this: it stores them as `jsonb`.

When the packages of an application are loaded together, Prisma ORM checks that they fit. A codec for a data type that nobody has described is an error, and so are two types with the same name.[^POS-14514][^POS-58262] The message names the package. So a mistake shows there, and not in the first query.

Conformance tests exist for codecs. They check, for example, that a value is the same after its way into a database and back ([ADR 026](../../../architecture%20docs/adrs/ADR%20026%20-%20Conformance%20Kit%20Certification.md), [ADR 254](../../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md)).[^POS-82203]

## A codec says which operators queries may offer for its type

It declares this with *traits*. There are five, and each brings certain operators:[^POS-68410]

| Trait | What the values allow | Operators |
| --- | --- | --- |
| `equality` | comparing two of them for equality | `eq`, `neq` |
| `order` | ordering them | `gt`, `lt`, `gte`, `lte`, and sorting with `asc` and `desc` |
| `boolean` | using them as a condition | in `where` and `having`, and with `and`, `or` and `not` |
| `numeric` | calculating with them | `sum`, `avg` and other arithmetic |
| `textual` | treating them as text | `like`, `ilike` and other functions for text |

A type without `equality` thus can't be filtered with `eq`, and no enum can have it.[^POS-23116] A codec usually declares several traits: a number has `equality`, `order` and `numeric`. A codec without traits has only the functions that are registered for it.[^POS-39212] These don't depend on traits.

A trait is a promise.[^POS-71314] A codec for PostgreSQL may only declare `textual`, for example, if PostgreSQL accepts the column wherever it expects text, also in a text search and in its index. An application can't add a trait to a codec from another package.[^POS-36218] It writes a codec of its own instead. The set of five is fixed, too ([ADR 202](../../../architecture%20docs/adrs/ADR%20202%20-%20Codec%20trait%20system.md), [ADR 203](../../../architecture%20docs/adrs/ADR%20203%20-%20Trait-targeted%20operation%20arguments.md)).

A trait isn't a *capability*.[^POS-37838] A capability depends on the version of the database or on the connection. What can be done with a number doesn't.

## A codec doesn't rely on the driver's library, and leaves the SQL to the adapter

These rules make it possible to exchange a driver, and to rely on every type in the same way ([ADR 155](../../../architecture%20docs/adrs/ADR%20155%20-%20Driver%20Codec%20Boundary%20and%20Lowering%20Responsibilities.md)):

- **It reads what the driver passes on,** and never expects that the driver's library has parsed it.[^POS-87037] On PostgreSQL, that is the text that the server prints, or bytes.
- **It leaves the SQL to the adapter.** On PostgreSQL, the *adapter*, which writes the SQL, decides by the data type whether a parameter needs a cast, such as `$1::vector`.[^POS-26275] The author of a type has nothing to set for this.[^POS-26275]
- **It always gives the driver the same kind of value.**[^POS-28156] This is usually text, or bytes. It doesn't change between the two from value to value.
- **It refuses what its application value can't represent.**[^POS-51538] A codec for a JavaScript `number` refuses an integer beyond 2^53 − 1, and one for a JavaScript `Date` refuses `infinity`. Digits of a second are an exception. A codec for a JavaScript `Date` refuses them in a default if they are smaller than a millisecond, but drops them when it reads a row ([ADR 254](../../../architecture%20docs/adrs/ADR%20254%20-%20Data%20types%20and%20casts.md), [ADR 279](../../../architecture%20docs/adrs/ADR%20279%20-%20Convenience%20types%20choose%20an%20explicit%20type%20from%20their%20arguments.md)).[^POS-85659]
- **It gives the same value for a row and for the contract.**[^POS-57968] A default or a value of an enum in the contract is read as what a query would return for it.
- **On SQL databases, it says how its values are written into JSON,** because `include` can load rows as JSON.[^POS-80601] The value there must be one that the codec reads like that of an ordinary row. There is no default for this, because an omission would go unnoticed until it changes a value.[^POS-80601]
- **It says which JSON type it writes,** if it is for PostgreSQL.[^POS-84902] Without this, a field of a value object can't have its type, because the check of the value object needs to know it ([ADR 309](../../../architecture%20docs/adrs/ADR%20309%20-%20Value%20objects%20are%20storage%20entities%2C%20and%20a%20discriminator%20column%20names%20a%20value%20set.md)).

Whether a value or a parameter is valid for the type at all is checked by the data type.[^POS-53637] `numeric(10,2)` refuses a third digit after the point, and `vector(3)` a fourth number. A codec checks only parameters that it has for itself.[^POS-53637] An example is the schema in the type that the extension for the library arktype brings. Such a parameter can be set only in a TypeScript contract, and not in a Prisma schema.[^POS-52360]

The TypeScript type can depend on the parameters: `Vector(1536)` is read as `Vector<1536>` ([ADR 186](../../../architecture%20docs/adrs/ADR%20186%20-%20Codec-dispatched%20type%20rendering.md)).[^POS-12493]

A codec runs for each value of a result. The time that it takes has to stay within what the runtime may add to a query.[^POS-50895]

## A codec can be asynchronous, for example to fetch an encryption key

For an encrypted column, a codec asks a service for the key. It returns a promise, and the application still gets the finished value.[^POS-62699] Only the two conversions for queries can wait.[^POS-37157] Reading a contract and creating a client never do ([ADR 204](../../../architecture%20docs/adrs/ADR%20204%20-%20Single-Path%20Async%20Codec%20Runtime.md)).

Most codecs only calculate, and a promise for each value of a large result would cost time. On SQL databases, such a codec can therefore offer a direct way that needs none.[^POS-52550] If somebody builds on this codec and replaces only the way with a promise, Prisma ORM uses the replacement, and not the direct way of the original.[^POS-72792] Values in a list always go the way with a promise ([ADR 362](../../../architecture%20docs/adrs/ADR%20362%20-%20A%20SQL%20codec%20that%20never%20waits%20is%20used%20without%20a%20promise.md)).

If the application cancels a query, the query fails at once. The statement in the database isn't cancelled by this. The codec gets the same signal, and should pass it on to the service that it calls.[^POS-49118] If it doesn't, its work goes on in the background, and nobody uses the result. On SQL databases, a codec also learns which column it reads.[^POS-10087] It doesn't learn this for a computed value, or for a value in rows that `include` has loaded ([ADR 207](../../../architecture%20docs/adrs/ADR%20207%20-%20Codec%20call%20context%20per-query%20AbortSignal%20and%20column%20metadata.md)).

## A list of values uses the codec of its elements

PostgreSQL sends an array as one text. The PostgreSQL target divides this text, and the codec reads each element as it reads a single value.[^POS-61025] So a list of an enum is read in the same way as a list of texts. The contract has no lists inside lists ([ADR 251](../../../architecture%20docs/adrs/ADR%20251%20-%20Target-owned%20Postgres%20list%20framing.md)).[^POS-43935]

## A codec can add migration operations when a column of its type changes

An extension for encryption may have to register each column that can be searched. It can't do this in a migration of its own, because the columns belong to the application. So a codec can have a function that is called while a migration is planned, when a column with this codec is added, dropped or altered.[^POS-77863] It isn't called if only the codec of a column changes.[^POS-77863] It returns operations, which come after those that change the tables, in a fixed order.[^POS-93208] `migration plan` writes them into the application's migration, where the team reviews them.[^POS-49963] `db init` and `db update`, which work without a migration, run them at once.[^POS-49963] The function can't read the database ([ADR 213](../../../architecture%20docs/adrs/ADR%20213%20-%20Codec%20lifecycle%20hooks.md)).[^POS-36897]

## With `Raw`, the team can use a column type that no package knows

It writes `Raw` with the name that the database itself prints for the type:[^POS-38374]

```prisma
model Shop {
  id   Int                @id @default(autoincrement())
  area Raw(sql`circle`)
}
```

Such a column is called a *raw column*. The contract stores the name of its type. A migration writes it as it stands, and `db verify` compares it with what the database reports.[^POS-39479] This is why it has to be the name in the form of the database: `integer`, and not `int4`. Prisma ORM accepts another form at first, because it can't ask a database when the contract is emitted.[^POS-55684] The check after the migration then finds the difference, and the migration fails. `db verify` names the text to write.

The values come as the database gives them, as text on PostgreSQL.[^POS-64506] A default has to be written with `sql`.[^POS-15195] The team may also use `Raw` for a type that a package does know.[^POS-35383] Nothing refuses this, because the column can be verified in any case.

Raw columns exist so that a project with such a column can use Prisma ORM at all. Prisma 7 calls these types `Unsupported`. Prisma 8 reads such a field as a raw column that the model doesn't show, because the client of Prisma 7 didn't show it either ([ADR 273](../../../architecture%20docs/adrs/ADR%20273%20-%20A%20column%20of%20a%20type%20no%20data%20type%20claims%20is%20a%20raw%20column.md)).[^POS-75301]
