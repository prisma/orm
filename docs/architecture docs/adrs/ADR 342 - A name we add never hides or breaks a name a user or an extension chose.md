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
2. **Where a space is shared, the name already written wins.** A collection's members are one such space: our builder methods sit beside the aggregate operations that packages contribute. Where two kinds of name must share a space, the user's or the extension's name keeps its meaning when we add one, and ours is reached another way or not at all. The one exception is a member of a user's own collection class: it keeps its meaning, but if it has the same name as a member we add later, the class can stop compiling (see "A user's collection class"). A collection's `using` member is shared differently: our database targets and extensions both contribute methods to it, and two contributions with one name are refused at start-up (see "Spaces that two contributions share").

## Why

From 8.0.0 an application upgrades to any later 8.x release with no code changes ([ADR 341](ADR%20341%20-%20A%20set%20of%20values%20that%20may%20grow%20is%20open%2C%20and%20its%20type%20says%20so.md) covers the same promise for sets of values). Adding a name can break code without removing anything, in two ways:

- **Our name hides theirs, or theirs hides ours.** If a user's schema and our method share `db.orm`, whichever wins, the other is unreachable. The user's name winning means our method disappears for that application; our name winning means a release changes what `db.orm.fragment` meant in code already written.
- **Our name makes theirs fail.** If the client refuses an extension's name that matches one of ours, then adding a name refuses an extension that worked.

Our name never takes precedence in a space we share. One kind of clash is outside this rule: two contributions to the same registry with one name, such as two packages contributing a `using` method of that name, are refused at start-up, as "Spaces that two contributions share" below describes. If it did, adding it would change the meaning of code already written, which is exactly what the policy forbids.

## What follows

### `fragment` is a member of the client

`db.fragment(fields, body)` builds a query fragment for any model that has the declared fields ([ADR 259](ADR%20259%20-%20Query%20fragments%20are%20functions.md)). It lives on the facade's client, not on `db.orm`, so `db.orm` holds only the contract's names. It needs no database connection, so it is one of the client's static members: it is on the long-lived client, on the serverless client and each of its connections, on a transaction's `tx`, and on Supabase's role-bound clients. The per-model form, `db.orm.public.Post.fragment(body)`, stays on the collection.

This follows decisions already made: [ADR 210](ADR%20210%20-%20Prepared%20Statements%20-%20Author%20Surface%20and%20Driver%20SPI.md) puts `prepare` on the facade and keeps the SQL builder's object "pristine for user-defined names"; [ADR 247](ADR%20247%20-%20Whole-query%20raw%20SQL%20is%20the%20fragment%20mechanism%20at%20statement%20position.md) puts the raw SQL tag on `db.raw` beside the namespace map; and [ADR 238](ADR%20238%20-%20Always-qualified%20builder%20surface%20with%20per-facade%20default-namespace%20projection.md) makes navigation the builder's job and conveniences the facade's.

### An extension's aggregate operation keeps its name

An aggregate operation a package contributes appears as a reducer on the collection, beside our builder methods ([ADR 020](ADR%20020%20-%20Result%20Typing%20Rules.md)). The names a collection has in 8.0 are a fixed list in the source, `reservedCollectionMemberNames`: an operation with one of those names is refused at `orm()` with `ORM.AGGREGATE_OPERATION_RESERVED`. A member we add later goes on a second list, `collectionMembersExtensionsMayTake`, and must be a method that delegates to a private implementation, which our own code calls. An operation with its name is installed and wins on that client's collections, as a custom collection class's own member wins over a reducer, and the collection's type has the reducer's signature for that name; our new member is then not reachable there, and our own code does not call it through a collection. A test fails when a member is on neither list, and tells the author to add it to the second; the reserved list cannot gain a name, because that would refuse extensions that already use it.

We did not move contributed operations under `using`, the member [ADR 272](ADR%20272%20-%20Packages%20contribute%20collection%20methods%20computed%20from%20a%20model.md) gives contributed collection methods. That would keep the spaces apart completely, but it changes where every extension's users call its operations, and the fixed list removes the harm without that change.

### A user's collection class

A collection class an application registers keeps every member it declares: no reducer is installed over it, and a member we add later to the base class does not replace it, because the user's class overrides it. If the user's member has the same name as one we add later, their class can stop compiling: always when the types differ, and also when they match, because a member an extension may take is declared as a property and a user's method cannot override a property. That is the case the compatibility policy accepts for code that implements our interfaces, as Rust does for a trait's new method: a new member cannot avoid every name a user may already have chosen, and a compile error at the upgrade is better than a silent change.

### Spaces that two contributions share

Column operators, aggregate operations and `using` methods are registries that our own packages and extensions both add to. Two contributions with one name are still refused at start-up. [ADR 214](ADR%20214%20-%20Extension%20operator%20surface%20namespaced%20replacement%20operators.md) asks an extension to prefix its names, such as `cipherstashEq`, which keeps a clash with a name we add unlikely; it is a convention, not a check.

### Where a space must stay shared

A contract source's type names are one: a schema's own `model Ulid` means that model, and the built-in type is written `sql.Ulid` ([ADR 310](ADR%20310%20-%20Each%20generated%20identifier%20has%20a%20type%20alias%20for%20its%20column.md)). The same rule holds there: the name the schema declares wins, and ours has a qualified spelling.

## Consequences

- A name we add to `db` or to a collection's builder methods cannot hide a schema, model, table or enum.
- A method we add to collections may be unreachable in an application whose extensions already use its name. That is the cost of not breaking them.
- Adding a member to a collection is a decision that shows up in review, because the test reports it.

## Alternatives considered

- **Our name wins.** Rejected: a release would change what code already written refers to.
- **Refuse a clash at start-up.** Rejected: adding a name would make a working application throw.
- **Prefix our own names**, as Prisma 6's client did with `$transaction`. Rejected: `db` already holds only our names, so a prefix there protects nothing, and inside `db.orm` it only makes a clash less likely.
- **Move contributed aggregate operations under `using`.** Rejected: it changes every extension's call sites, and the fixed list is enough to keep additions from breaking anyone.
