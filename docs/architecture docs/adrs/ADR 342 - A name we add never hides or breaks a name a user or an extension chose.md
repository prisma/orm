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

Two cases fall outside these rules, and the sections below state each plainly: a member of a user's own collection class can stop compiling when we add a member with its name and a different type, and when a target adds an operation or a `using` method whose name an extension already contributes where the two meet, on a codec both reach, in `fns` or on one model, the application stops at start-up until the extension renames it.

## Why

From 8.0.0 an application upgrades to any later 8.x release with no code changes ([ADR 341](ADR%20341%20-%20A%20set%20of%20values%20that%20may%20grow%20is%20open%2C%20and%20its%20type%20says%20so.md) covers the same promise for sets of values). Adding a name can break code without removing anything, in two ways:

- **Our name hides theirs, or theirs hides ours.** If a user's schema and our method share `db.orm`, whichever wins, the other is unreachable. The user's name winning means our method disappears for that application; our name winning means a release changes what `db.orm.fragment` meant in code already written.
- **Our name makes theirs fail.** If the client refuses an extension's name that matches one of ours, then adding a name refuses an extension that worked.

Our name never takes precedence in a space we share. If it did, adding it would change the meaning of code already written, which is what the policy forbids.

## What follows

### `fragment` is a member of the client

`db.fragment(fields, body)` builds a query fragment for any model that has the declared fields ([ADR 259](ADR%20259%20-%20Query%20fragments%20are%20functions.md)). It lives on the facade's client, not on `db.orm`, so `db.orm` holds only the contract's names. It needs no database connection, so it is one of the client's static members: it is on the long-lived client, on the serverless client and each of its connections, on a transaction's `tx`, on the clients that have no database driver (`postgresStatic`, `sqliteStatic`, `mysqlStatic`, `mariadbStatic`), and on Supabase's role-bound clients and the `supabase` member of its service-role client. The per-model form, `db.orm.public.Post.fragment(body)`, stays on the collection.

This follows decisions already made: [ADR 210](ADR%20210%20-%20Prepared%20Statements%20-%20Author%20Surface%20and%20Driver%20SPI.md) puts `prepare` on the facade and keeps the SQL builder's object "pristine for user-defined names"; [ADR 247](ADR%20247%20-%20Whole-query%20raw%20SQL%20is%20the%20fragment%20mechanism%20at%20statement%20position.md) puts the raw SQL tag on `db.raw` beside the namespace map; and [ADR 238](ADR%20238%20-%20Always-qualified%20builder%20surface%20with%20per-facade%20default-namespace%20projection.md) makes navigation the builder's job and conveniences the facade's.

### An extension's aggregate operation keeps its name

An aggregate operation a package contributes appears as a reducer on the collection, beside our builder methods ([ADR 020](ADR%20020%20-%20Result%20Typing%20Rules.md)). `orm()` refuses an operation, with `ORM.AGGREGATE_OPERATION_RESERVED`, in two cases only:

- Its name is a member a collection has in 8.0. Those names are a fixed list in the source, `reservedCollectionMemberNames`. Until 8.0.0 is released, a new collection member goes on that list, and a test fails when a member is missing from it. After 8.0.0 the list cannot gain a name, because that would refuse extensions that already use it. The test's message says so. The first member added after 8.0.0 changes both tests of the list, the run-time test and the type test, so that member is not required on it.
- Its name is a member every JavaScript object inherits, such as `valueOf` or `toString`, or `then`, which a promise reads. A reducer with such a name would change how the collection converts to a string or a primitive, or make it thenable, so that `await` on a function returning a collection would call the reducer. Query operations refuse the same names, from one shared list, `objectMemberNames`.

An operation named like a member we add after 8.0 is installed and wins on that client's collections, as a custom collection class's own member wins over a reducer. Our new member is then not reachable on those collections. The compatibility policy says that where a built-in name and a user's name meet, "there is a way to refer to each"; this is an exception to it, and a deliberate one. The two other choices are worse: refusing the operation stops an application that worked, and letting our member win changes what the application's code does. Losing a method the application never called costs it nothing until it wants that method, and then the extension can rename its operation.

No such member exists yet, so nothing in the code or the types describes one. What we know now about the first one:

- It must be a method on the class, not a field. The installer leaves alone any name the collection already owns when it is built, so a new field would keep its name and silently stop an extension's reducer from being installed, while the types promise the reducer.
- Our own code calls its implementation directly, not through a collection, so an extension's reducer under that name cannot change what our code does.
  For example, if a later release adds `median` to collections:

  ```ts
  class CollectionBase {
    median(field: string) { return this.#median(field); } // public: an extension's `median` reducer may take its place
    #median(field: string) { /* … */ }                     // our own code calls this
  }
  ```

- How its type gives way to the reducer's signature is decided when it is added. One cost is already clear: if the collection's type gives that name to the reducer wherever an operation has it, a user's collection class that declares a member with that name may stop compiling even when the types match, which is wider than the case the next section accepts.

We did not move contributed operations under `using`, the member [ADR 272](ADR%20272%20-%20Packages%20contribute%20collection%20methods%20computed%20from%20a%20model.md) gives contributed collection methods. That would keep the spaces apart completely, but it changes where every extension's users call its operations, and the fixed list removes the harm without that change.

### A user's collection class

A collection class an application registers keeps every member it declares. No reducer is installed over a method it declares. A field it declares is assigned after the base constructor has installed reducers, so the field replaces any reducer of its name. A member we add later to the base class does not replace the user's member either, because the user's class overrides it. If the user's member has the same name as one we add later and a different type, their class stops compiling. The compatibility policy accepts exactly this case for code that implements our interfaces: "an implementation that already has a member with the new member's name and a different type stops compiling. We accept this, as Rust does." A new member cannot avoid every name a user may already have chosen, and a compile error at the upgrade is better than a silent change.

### Registries our packages and extensions both add to

Three registries take contributions from our own packages and from extensions: query operations (field methods such as `user.email.ilike(…)` and `fromPost.embedding.cosineDistance(…)`, also called as `fns.<name>(…)`), aggregate operations, and the methods under a collection's `using`.

**What we decided, and what is built.** Query operations are keyed by their name and what they apply to, not by name alone. An operation declares what it applies to in its `self`: one codec, or every codec that carries some traits, or list fields; an operation with no `self` is only reachable as `fns.<name>` and stays keyed by name. The registry records which package provides each operation and, when the client starts, settles it against the composed codecs, so an operation attached by a trait applies to every codec that carries the trait. Two operations with one name on different codecs are both kept, as `eq` makes sense on many types: a later release of the Postgres package can add a `distance` for number columns beside an extension's `distance` for its own codec. A field gets the operation for its own codec as a method. When only one package has the name, `fns.<name>` calls it whatever its arguments, as before. When several do, it calls the one for the codec of its first argument, or the one for list fields when that is a list. When the first argument chooses none, because it is a plain value or of a codec none applies to, it calls the operation an extension provides under the name, if exactly one does: the name already written wins, so `fns.similarity([1, 2, 3], …)`, which an extension's user wrote, keeps its meaning when the target later adds a `similarity` for its own codec. When it chooses none and none or more than one extension provides the name, the call is refused with `RUNTIME.ARGUMENT_INVALID`, naming what each operation applies to. That is exact because an extension cannot take a name its target has in 8.0 (below): a target operation that shares a name with an extension's is one the target added later, so the extension's name was there first. The emitted `contract.d.ts` joins the packages' operation records with `|`, one record for each package, where it used to join them with `&`, which merged two entries with one name into one that fitted neither; the types of field methods and of `fns` read each package's record on its own, so `fns.<name>` holds each package's signature as an overload. Aggregate operations were already keyed by operation and input codec or trait.

**What is refused.** Each of these is refused with `CONTRACT.PACK_CONTRIBUTION_INVALID` when the client starts and when a command such as `contract emit` loads the configuration, and never resolved by letting one win. A clash names both packages, and the codec where one is involved; a refused name names its one package. One SQL family function does it for both, so the two cannot drift. A package here is a component's id, and a target and its adapter count as one package, under the target's id:

- Two query operations from different packages with one name for one codec. That includes an operation a target attaches by a trait: if a later release of the Postgres package attaches a `similarTo` to every codec with the `textual` trait, an extension's own `similarTo` on its own textual codec is refused. Between a target and an extension this can only happen with a target operation added after 8.0, since an extension cannot take a target's 8.0 names at all (below).
- Two query operations from different packages with one name for list fields, and an operation with no `self` beside any other operation of its name, since `fns.<name>` has no codec to choose between them by. These are the SQL family's refusals, made around the framework registry, which only keys operations by codec.
- A query operation named like a built-in function, a member of an ORM field or an aggregate a SQL target has in 8.0, from any package, the target's included; and an extension's query operation named like a query operation a SQL target has in 8.0: `add`, `and`, `asc`, `avg`, `avgDecimal`, `buildAst`, `count`, `countBigInt`, `desc`, `divide`, `eq`, `exists`, `fullTextHeadline`, `fullTextMatches`, `fullTextRank`, `gt`, `gte`, `ilike`, `in`, `integerDivide`, `isNotNull`, `isNull`, `like`, `lt`, `lte`, `max`, `min`, `multiply`, `ne`, `neq`, `notExists`, `notIn`, `or`, `phrasetoTsquery`, `plaintoTsquery`, `raw`, `returnType`, `subtract`, `sum`, `sumBigInt`, `toTsquery` and `websearchToTsquery`, the list `reservedQueryOperationNames`; and, from any package, a name every JavaScript object or promise already has, such as `__proto__`, `constructor`, `toString`, `valueOf` or `then`, which would change how a field or `fns` behaves, as such a name would on a collection. Before, an extension's `eq` silently replaced the built-in field method and was silently replaced by the built-in function, and an operation named like an aggregate was silently hidden by it wherever the SQL builder's `fns` offers aggregates. As with collection members, the list holds the names 8.0 has and gains none after 8.0.0, which tests check, in the ORM and in each SQL target; an operation named like a function, field method or target aggregate added later wins over it, in `fns` as on a field, so code already written keeps its meaning. The target's 8.0 operation names enforce the rule that an extension must not provide an operation its target provides, whatever codecs the two would reach: otherwise an extension's `fullTextMatches` on its own codec would take over the application's `fns.fullTextMatches(indexes.post_search, …)`, whose first argument has no codec. This is not the rejected list that lets a later name give way: it refuses names the target has now, and a name it adds later is not on it. One list serves every SQL target, as it does for the aggregates: in 8.0 every SQL target has `add`, `subtract`, `multiply` and `divide`, SQLite, MySQL and MariaDB also have `integerDivide`, and only PostgreSQL has the remaining ones (`ilike`, the `fullText…` operations and the `…Tsquery` functions); a test in each SQL adapter checks that every query operation and aggregate of the target and the adapter is on the list, and an extension on another database gives up names such as `ilike` it has no reason to need. The fallback in `fns` is exact only for the targets this repository ships at 8.0: a SQL target released later, or written outside this repository, is not on the list, so for it the rule is enforced per codec only, and a call whose first argument has no codec can move to an extension that takes one of that target's names.
- An extension's aggregate operation and a query operation with its name, from another package or the same one. They meet: where a query aggregates, both are `fns.<name>`, and neither is a name a later release of ours added, so neither can give way to the other. Within one package there is no reason to allow it either: no name of ours is involved, and the types would offer the aggregate's signature for a call that runs the operation.
- Two aggregate overloads of one operation from different packages that reach one input codec, by an exact codec, a trait or any input. Within one package an exact claim may still shadow the same package's trait claim, as the Postgres package's `min` and `max` claim `varchar` exactly over the `textual` trait ([aggregate descriptor guide](../../reference/aggregate-descriptor-guide.md)); across packages, where the exact claim used to win silently, it is refused. Two `using` methods with one name for one model are already refused, as [ADR 272](ADR%20272%20-%20Packages%20contribute%20collection%20methods%20computed%20from%20a%20model.md) decides.

**Types of a later name of ours.** For a built-in function, a field method, a target aggregate or a collection member added after 8.0, the extension's name wins at run time. In the types the two are intersected, so the later name's signature is offered beside the extension's though calls run the extension's. A query operation the target adds after 8.0 for another codec is the same: `fns.<name>(value, …)` with a plain value first runs the extension's operation, while its type comes from whichever overload the value fits first. How the type gives way is decided when the first such name is added, with the cost stated for collection members above.

**What it costs to type-check.** Measured as [ADR 259](ADR%20259%20-%20Query%20fragments%20are%20functions.md) did, with TypeScript 5.9.3: `pnpm typecheck --extendedDiagnostics` on `examples/prisma-8-demo`, after a fresh build, twice on each side with the same result. The demo checks at 1,489,164 instantiations on main at commit 20b3d93b12 and at 1,494,979 with this change, its contract emitted again: 5,815 more (+0.4%).

**What this changes in earlier decisions.** [ADR 113](ADR%20113%20-%20Extension%20function%20%26%20operator%20registry.md) identifies an operation by its package's namespace and its name, such as `pgvector.fn.distance`; the call sites have never used that namespace, and this decision keeps bare names at the call site and adds the codec to the key instead. [ADR 214](ADR%20214%20-%20Extension%20operator%20surface%20namespaced%20replacement%20operators.md) relies on the registry being flat and keyed by name, so that "there is no API to bind a name twice"; after this change one name may be bound once per codec, and ADR 214's rule that an extension must not rebind a built-in operator's name holds per codec, through the refusals above. ADR 214's statement that built-in names are protected by construction was not true for `fns`, whose built-in functions are not in the registry; the refusal of built-in names makes it true.

**An accepted exception to the second rule above.** An extension must not provide an operation, or a `using` method, that its target provides. If a later release of a target adds an operation of any kind whose name an extension already uses where the two meet, the application stops at start-up until the extension renames its own. They meet on a codec both reach (a target operation on its own codecs or on a trait it defines, and an extension operation on a codec with that trait), among operations without `self` or among operations for list fields, which `fns.<name>` has no codec to choose between, and in `fns` beside an extension's aggregate of that name. The same holds for a `using` method whose name an extension already gives one model. We accept that: the target stays free to add operations to the types it defines, and the clash is reported at once, at start-up, not as a silent change in what a query does. An extension avoids it by giving its names a prefix of its own, as ADR 214 asks of replacement operators such as `cipherstashEq`.

A target's own call whose first argument has no codec, such as `fns.fullTextMatches(indexes.post_search, query)`, keeps calling the target: a package cannot provide one name twice, and an extension cannot take `fullTextMatches`, a target name of 8.0.

### Where a space must stay shared

A contract source's type names are one: a schema's own `model Ulid` means that model, and the built-in type is written `sql.Ulid` ([ADR 310](ADR%20310%20-%20Each%20generated%20identifier%20has%20a%20type%20alias%20for%20its%20column.md)). The same rule holds there: the name the schema declares wins, and ours has a qualified spelling.

## Consequences

- A name we add to `db` cannot hide a schema, model, table or enum.
- A method we add to collections may be unreachable in an application whose extensions already use its name. That is the cost of not breaking them.
- Until 8.0.0, adding a member to a collection shows up in review, because the test asks for it on the reserved list.
- An extension whose operation or `using` method has the name of one its target later adds, where the two meet, must rename it before the application starts again.
- Two packages may each have a query operation with one name on different codecs.
- Extension authors meet new refusals: an operation named like a built-in function or field method, such as `eq` or `and`, or like a query operation a SQL target has in 8.0, such as `ilike` or `fullTextMatches`; and an aggregate overload from one package on a codec another package's overload already reaches, where today an exact claim silently wins.
- An aggregate operation named like a member every object inherits, which was skipped without an error before, is now refused.

## Alternatives considered

- **Our name wins.** Rejected: a release would change what code already written refers to.
- **Refuse a clash between a collection member and a contributed aggregate operation at start-up.** Rejected: adding a member would make a working application throw.
- **Let an extension's operation win over a target's on the extension's own codec.** Rejected: an extension could then silently replace an operation such as `ilike` on its type, which ADR 214 forbids.
- **Keep a fixed list of each target's operation names at 8.0, so that only names added later give way to an extension.** Rejected: it would let an extension take a name its target already has, on another codec, and a call whose first argument has no codec would then depend on which package was there first. What is built keeps a frozen list of the targets' 8.0 operation names too, but only to refuse them for extensions; the list lets no later name give way.
- **Call operations by their package's namespace, as ADR 113's identities are written** (`pgvector.fn.distance`). Rejected: no two packages could clash, but every call site of every operation would change, and the codec in the key separates the clashes that matter without that.
- **Prefix our own names**, as Prisma 6's client did with `$transaction`. Rejected: `db` already holds only our names, so a prefix there protects nothing, and inside `db.orm` it only makes a clash less likely.
- **Move contributed aggregate operations under `using`.** Rejected: it changes every extension's call sites, and the fixed list is enough to keep additions from breaking anyone.
