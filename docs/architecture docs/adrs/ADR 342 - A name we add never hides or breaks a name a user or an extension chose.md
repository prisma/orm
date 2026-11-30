# ADR 342 — A name we add never hides or breaks a name a user or an extension chose

## At a glance

```ts
// A contract on PostgreSQL with a schema named "fragment".
db.orm.fragment.Invoice;          // the user's schema: db.orm holds only the contract's names
db.fragment(fields, body);        // our query-fragment builder lives on the client itself

// An extension contributes an aggregate operation named "median".
// A later 8.x release adds a collection method of the same name.
await db.orm.public.Sensor.include('readings', (readings) => readings.median('value'));
// still the extension's operation, and orm() does not throw
```

Two rules keep a later release from changing what a user or an extension already wrote:

1. **Keep the two kinds of name apart where we can.** `db` holds only names we choose. `db.orm` (a contract's namespaces, or its models on a database with one namespace), `db.sql` and `db.enums` hold only names from the contract.
2. **Where a space is shared, the name already written wins.** A collection's members are one such space: our builder methods sit beside the aggregate operations that packages contribute. When we add a member there, an extension's operation that already has the name keeps it, and ours is not reachable on that client.

Two cases fall outside these rules, and the sections below state each plainly: a member of a user's own collection class can stop compiling when we add a member with its name and a different type, and two packages that contribute the same name for one column type are still refused at start-up.

## Why

From 8.0.0 an application upgrades to any later 8.x release with no code changes ([ADR 341](ADR%20341%20-%20A%20set%20of%20values%20that%20may%20grow%20is%20open%2C%20and%20its%20type%20says%20so.md) covers the same promise for sets of values). Adding a name can break code without removing anything, in two ways:

- **Our name hides theirs, or theirs hides ours.** If a user's schema and our method share `db.orm`, whichever wins, the other is unreachable. The user's name winning means our method disappears for that application; our name winning means a release changes what `db.orm.fragment` meant in code already written.
- **Our name makes theirs fail.** If the client refuses an extension's name that matches one of ours, then adding a name refuses an extension that worked.

Our name never takes precedence in a space we share. If it did, adding it would change the meaning of code already written, which is what the policy forbids.

## What follows

### `fragment` is a member of the client

`db.fragment(fields, body)` builds a query fragment for any model that has the declared fields ([ADR 259](ADR%20259%20-%20Query%20fragments%20are%20functions.md)). It lives on the facade's client, not on `db.orm`, so `db.orm` holds only the contract's names. It needs no database connection, so it is one of the client's static members: it is on the long-lived client, on the serverless client and each of its connections, on a transaction's `tx`, and on Supabase's role-bound clients. The per-model form, `db.orm.public.Post.fragment(body)`, stays on the collection.

This follows decisions already made: [ADR 210](ADR%20210%20-%20Prepared%20Statements%20-%20Author%20Surface%20and%20Driver%20SPI.md) puts `prepare` on the facade and keeps the SQL builder's object "pristine for user-defined names"; [ADR 247](ADR%20247%20-%20Whole-query%20raw%20SQL%20is%20the%20fragment%20mechanism%20at%20statement%20position.md) puts the raw SQL tag on `db.raw` beside the namespace map; and [ADR 238](ADR%20238%20-%20Always-qualified%20builder%20surface%20with%20per-facade%20default-namespace%20projection.md) makes navigation the builder's job and conveniences the facade's.

### An extension's aggregate operation keeps its name

An aggregate operation a package contributes appears as a reducer on the collection, beside our builder methods ([ADR 020](ADR%20020%20-%20Result%20Typing%20Rules.md)). `orm()` refuses an operation, with `ORM.AGGREGATE_OPERATION_RESERVED`, in two cases only:

- Its name is a member a collection has in 8.0. Those names are a fixed list in the source, `reservedCollectionMemberNames`. Until 8.0.0 is released, a new collection member goes on that list, and a test fails when a member is missing from it. After 8.0.0 the list cannot gain a name, because that would refuse extensions that already use it.
- Its name is a member every JavaScript object inherits, such as `valueOf` or `toString`. A reducer with such a name would change how the collection converts to a string or a primitive.

An operation named like a member we add after 8.0 is installed and wins on that client's collections, as a custom collection class's own member wins over a reducer. Our new member is then not reachable on those collections. The compatibility policy says that where a built-in name and a user's name meet, "there is a way to refer to each"; this is an exception to it, and a deliberate one. The two other choices are worse: refusing the operation stops an application that worked, and letting our member win changes what the application's code does. Losing a method the application never called costs it nothing until it wants that method, and then the extension can rename its operation.

No such member exists yet, so nothing in the types describes one. When we first add a member after 8.0, its declared type has to give way to the reducer's signature where an operation has its name, and our own code must not call it through a collection.

We did not move contributed operations under `using`, the member [ADR 272](ADR%20272%20-%20Packages%20contribute%20collection%20methods%20computed%20from%20a%20model.md) gives contributed collection methods. That would keep the spaces apart completely, but it changes where every extension's users call its operations, and the fixed list removes the harm without that change.

### A user's collection class

A collection class an application registers keeps every member it declares: no reducer is installed over it, and a member we add later to the base class does not replace it, because the user's class overrides it. If the user's member has the same name as one we add later and a different type, their class stops compiling. The compatibility policy accepts exactly this case for code that implements our interfaces: "an implementation that already has a member with the new member's name and a different type stops compiling. We accept this, as Rust does." A new member cannot avoid every name a user may already have chosen, and a compile error at the upgrade is better than a silent change.

### Registries our packages and extensions both add to

Three registries take contributions from our own packages and from extensions: query operations (field methods such as `user.email.ilike(…)` and `fromPost.embedding.cosineDistance(…)`, also called as `fns.<name>(…)`), aggregate operations, and the methods under a collection's `using`.

Query operations are keyed by their name and the column type they apply to. Two operations with one name on different column types are both kept, as `eq` makes sense on many types: a later release of the Postgres package can add a `distance` for number columns beside an extension's `distance` for its own column type. `fns.<name>` then chooses by the type of its first argument. Today the registry is keyed by name alone, and the change this decision calls for keys it, and the contract's emitted types, by column type as well. Aggregate operations are already keyed by operation and input type.

Two contributions with one name for one column type are refused at start-up, whichever packages they come from, and never resolved by letting one win. That includes an operation a target attaches by a trait: the Postgres package attaches `ilike` to every column type with the `textual` trait, so an extension's own `ilike` on its own textual column type is refused. It also includes the names of built-in functions and comparison methods: an extension's operation named `eq` or `and` is refused, as [ADR 214](ADR%20214%20-%20Extension%20operator%20surface%20namespaced%20replacement%20operators.md) intends, where today it silently replaces or is replaced by the built-in. Two `using` methods with one name for one model are refused, as [ADR 272](ADR%20272%20-%20Packages%20contribute%20collection%20methods%20computed%20from%20a%20model.md) decides.

This is a deliberate exception to the second rule above. An extension must not provide an operation its target provides. If a later release of a target adds an operation, on its own column types or on a trait it defines, whose name an extension already uses for a column type the target's operation reaches, the application stops at start-up until the extension renames its operation. We accept that: the target stays free to add operations to the types it defines, and the clash is reported at once, at start-up, not as a silent change in what a query does. An extension avoids it by giving its operations a prefix of its own, as ADR 214 asks of replacement operators such as `cipherstashEq`.

### Where a space must stay shared

A contract source's type names are one: a schema's own `model Ulid` means that model, and the built-in type is written `sql.Ulid` ([ADR 310](ADR%20310%20-%20Each%20generated%20identifier%20has%20a%20type%20alias%20for%20its%20column.md)). The same rule holds there: the name the schema declares wins, and ours has a qualified spelling.

## Consequences

- A name we add to `db` cannot hide a schema, model, table or enum.
- A method we add to collections may be unreachable in an application whose extensions already use its name. That is the cost of not breaking them.
- Until 8.0.0, adding a member to a collection shows up in review, because the test asks for it on the reserved list.
- An extension whose operation has the name of an operation its target later adds for the same column type must rename its operation before the application starts again.
- An aggregate operation named like a member every object inherits, which was skipped without an error before, is now refused.

## Alternatives considered

- **Our name wins.** Rejected: a release would change what code already written refers to.
- **Refuse a clash between a collection member and a contributed aggregate operation at start-up.** Rejected: adding a member would make a working application throw.
- **Let an extension's operation win over a target's on the extension's own column type.** Rejected: an extension could then silently replace an operation such as `ilike` on its type, which ADR 214 forbids.
- **Keep a fixed list of each target's operation names at 8.0, so that only names added later give way to an extension.** Rejected: it protects extensions that reuse their target's operation names, at the cost of a list in every target that must never change.
- **Prefix our own names**, as Prisma 6's client did with `$transaction`. Rejected: `db` already holds only our names, so a prefix there protects nothing, and inside `db.orm` it only makes a clash less likely.
- **Move contributed aggregate operations under `using`.** Rejected: it changes every extension's call sites, and the fixed list is enough to keep additions from breaking anyone.
