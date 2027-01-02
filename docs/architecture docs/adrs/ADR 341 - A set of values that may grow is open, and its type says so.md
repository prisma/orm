---
type: ADR
title: "A set of values that may grow is open, and its type says so"
description: "If users receive one of several values from us, such as an error code, the type says from its first release whether we may add more. If we may, it has a catch-all member (`NonExhaustive`), so users need a default branch, and a new value breaks no build. Other sets grow only in a major version. Values that users only pass in stay a plain union. CI refuses a set that isn't declared."
x-belongs-to: "/oss/versioning.md"
x-concerns:
  - "/design/subjects/errors.md"
---

# ADR 341 — A set of values that may grow is open, and its type says so

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Versions and support](../../oss/versioning.md). <!-- recall -->

## At a glance

```ts
export type SqlMigrationRunnerErrorCode =
  | 'MIGRATION.POLICY_VIOLATION'
  | 'MIGRATION.PRECHECK_FAILED'
  // … the other codes …
  | (`MIGRATION.${string}` & {});

function message(code: SqlMigrationRunnerErrorCode): string {
  switch (code) {
    case 'MIGRATION.POLICY_VIOLATION':
      return 'The migration breaks a policy';
    case 'MIGRATION.PRECHECK_FAILED':
      return 'A check before the migration failed';
    default:
      return `Unexpected error ${code}`; // required: `const x: never = code` does not compile
  }
}
```

Every type that lists the values of something a user may handle case by case and reaches users, exported or used by an exported type, is one of four kinds, and a check in CI fails on such a set that is not declared:

- **Open.** We may add a value in any release. The type carries a catch-all member, so a user's exhaustiveness check cannot compile and a new value falls to their default branch.
- **Closed.** It changes only in a major version.
- **Input.** Users only pass its values to us. It stays a plain union.
- **Type parameter.** It keys other types, such as the kinds that key a contract view's entries. It stays a plain union.

## Why

From 8.0.0 an application upgrades to any later 8.x with no code changes. A plain union of the values we emit breaks that promise without anyone removing anything. A user who checks exhaustively, as TypeScript's handbook teaches with `never`, has code that compiles against 8.0 and fails against the release that adds a value. Their only fix is a code change.

There are two ways out. We could never add a value within a major, which would stop us reporting a new kind of failure until 9.0. Or the type could say from the first release that it may grow. Rust marks such enums `#[non_exhaustive]`, Kubernetes asks that an enumerated field say in its first release how clients treat an unknown value, Stripe marks each enum open or closed, Relay adds `'%future added value'` to every generated enum, and the AWS SDK adds `$UnknownMember` to every union. They all reach the same conclusion: it has to be decided when the set is first published, because adding the catch-all later breaks the same code the catch-all protects.

This covers the framework domain's own sets too (the packages under `packages/1-framework`, which every database family and target builds on, where a target is the packages for one database, such as PostgreSQL), such as its error codes and migration statements. They reach users as much as a target's sets do, so the promise holds only if each of them is open or recorded as well.

## What decides a set's kind

The direction its values flow.

- A set users **receive** from us (error codes, refusal kinds, statuses) is open or closed. It is open when we may need a new value: error and refusal codes are open, and so is any set an extension can add to. It is closed when its values are fixed by something outside the release, when the set is complete by its nature, when a decision record fixes its values for a reason it states, or when every implementation of one of our interfaces must do something specific for each value, such as a visitor or a target's renderer, and a refusal in a default branch would fail in the user's running application:
  - SQL's sort directions and PostgreSQL's referential actions are fixed by SQL and PostgreSQL.
  - The aggregate alphabet `AggregateFn` is closed because a new SQL aggregate arrives as a contributed operation ([ADR 020](ADR%20020%20-%20Result%20Typing%20Rules.md)).
  - The unions of query syntax-tree nodes are closed because an extension adds an operation, raw SQL or a raw command, never a node kind. Where such a union has a visitor, the visitor has one required method per kind, so a new kind would break every visitor anyway. The PSL parser's syntax and token kinds are open, because new PSL syntax may add a kind.
  - The window functions and JSON path steps a query can name (`WindowFn`, `JsonPathStep`) are closed because every renderer, a target's included, must write each value as SQL, and a renderer that refused an unknown one would fail the user's query at run time. A new value is a change to every renderer. The cost: a new window function such as `lag` waits for 9.0. A migration statement is open by contrast: a target's planner that has no plan for a statement refuses it while planning, before anything runs, and that refusal is an acceptable answer.
  - By contrast, the binary operators (`BinaryOp`) are open. Not every renderer writes every operator: `integerDivide` is MySQL's `DIV`, and the PostgreSQL and SQLite renderers have no token for it. This repository builds an operator only for a target whose renderer writes it: the comparison operators, which the SQL family's `fns` and the ORM build for every target, are written by every renderer here, and an operator that only some renderers write, such as `integerDivide`, is built only by the operations of a target whose renderer writes it. So no query built through `fns` or the ORM reaches a renderer with an operator that renderer cannot write, and an operator the SQL family adds in 8.x must be added together with the renderers of this repository. The accepted cost: a renderer refuses an operator it has no token for with `RUNTIME.AST_UNSUPPORTED`, so a syntax tree built by hand, or by an extension, that holds such an operator fails at run time, when it is rendered, not when it compiles. A renderer outside this repository must refuse an unknown operator in the same way, because an operator the SQL family adds in 8.x reaches it.
  - A set that is complete by its nature is closed, because no value can be added without changing what the set describes. Examples: the two answers to a yes-or-no question, such as whether a planner succeeded; the two cardinalities of a to-one relation; the ways a to-one relation's nullability can contradict itself.
  - A set that another tool's protocol fixes is closed. An error's severity and a next action's kind are handed to `@prisma/cli-engine`, whose protocol types them as closed unions, so they can gain a value only when that protocol does.
  - A set whose values a decision record fixes, for a reason the record states, is closed, and its entry names the record. `CodecTrait` is closed because [ADR 214](ADR%20214%20-%20Extension%20operator%20surface%20namespaced%20replacement%20operators.md) needs it closed so trait-gated operators stay safe.

  A set is not closed only because adding a value would be our own change. A release may add a feature at any time, so a set whose growth is up to us is open unless one of the grounds above holds. That includes a set read from a stored format, such as a migration's change strategy, a column default or a migration statement: a release may add a value as long as a later release still reads what an earlier one stored. An earlier release may refuse a file that holds the new value, but no user's code stops compiling.
- A set that flows **both ways**, written by a target, an extension or the application and received by someone outside our packages, such as the role of a part of a schema label or the reason a value conversion failed, is open when the application may switch over it. The writer loses the compiler's check of its spelling; that is the accepted cost, because a closed copy of each such set for writers would double the exports. For a union of objects, such as a column default passed to a builder's `.default()`, the parameter keeps the member for a later value, which no writer can build: a parameter that left it out would stop compiling for a writer that passes on a value it received, such as a column default read from a contract. A set that the implementer of one of our interfaces returns and that only our own code reads, such as the cause an implementation of `explainMismatch()` gives, is an input for that implementer.
- A set users only **pass in** (an option, a codec's `jsonType`) is an input. Adding a value doesn't break them, unless they have to supply every value, as in a parameter of type `Record<Set, …>`. A catch-all member would take away the compiler's check of their spelling: `jsonType: 'date'` would compile and fail at run time.
- A set that is a **type parameter** of other types is not something users switch over. A catch-all member would make the types built from it accept any key. It may gain a value within a major only when no exported type makes users supply something for every value; where one does, adding a value is a breaking change, as for a closed set.

## The catch-all member

Every open union of strings or of objects says so through one named type, `NonExhaustive`, from `@prisma/orm-framework/utils/types`, which every entry of a facade or an extension also re-exports. A union of codes under a prefix, or of numbers, writes its catch-all member itself (the last point below).

```ts
export type MigrationDataLossKind = NonExhaustive<'drop' | 'typeChange'>;

export type ColumnDefault = NonExhaustive<
  | { readonly kind: 'literal'; readonly value: ColumnDefaultLiteralInputValue }
  | { readonly kind: 'function'; readonly expression: string },
  'kind'
>;
```

- `NonExhaustive<U>` is a union of strings with `(string & {})` added. Unlike plain `string`, it keeps the named values in editor completion. It takes only a union of strings; a union of objects names the property that tells its members apart.
- `NonExhaustive<U, 'kind'>` is a union of objects with one more member, whose `kind` is a `FutureCase` and whose other properties are those every member of `U` has, with the types the members give them. Narrowing on `kind` works as before, and the default branch holds that member. `FutureCase` is a string at run time, the new value's own name, but no value any release has, so it is not offered in editor completion and code cannot write it: a user cannot build the member, and our own code cannot either. A member with `kind: string & {}` would stop narrowing on `kind` altogether, because TypeScript treats `string & {}` as possibly equal to every named value. "Case" in `FutureCase` is meant as in Swift's "future cases" of an enum that is not frozen: a case of the set that a later release adds, not a branch of a `switch`.
- A third argument names the properties the member for a later value keeps, when a later member may lack some that today's members share, as PostGIS's `Geometry` keeps only `srid`: `NonExhaustive<Point | LineString | …, 'type', 'srid'>`, or `never` for none. The types of those properties are still the members' own, never written out again. The member for a later value is part of what we publish: a user's default branch may read its properties. So `Shared` is chosen when the union is first published, and adding a member that lacks a property the member for a later value carries is a breaking change, unless `Shared` already leaves that property out. The API listing shows the type as written, `NonExhaustive<…>`, so a reviewer of an API change reads the computed member from the members and `Shared`.
- A union of objects told apart by a property other than `kind` names that property, as `DatabasePolicyDifference` names `setting`. When a second property tells the members of one `kind` apart, as `entity` does for a migration statement, the members that share that second property are wrapped as well, one wrap for one kind or for several, `NonExhaustive<NonExhaustive<RenameA | RenameB, 'entity', 'kind'> | Convert, 'kind', 'entity'>`, so a switch over the second property needs a default branch too.
- `NonExhaustive` is a union, not a conditional type, so a type written with it keeps its own name: hovers, error messages and an application's emitted declarations say `ColumnDefault` or `Geometry`, not the union it stands for. Some declarations still print the helper's own types. An exported value or function whose inferred type is a narrowed value of an open union of objects, or holds its discriminant, prints `FutureCase`: `export const kind = value.kind`, an object or array that holds `kind`, or a function that returns the value from its `default` branch, which is the code an upgrade asks users to write. An open union of strings written on a property, such as `readonly category: NonExhaustive<'PLAN' | …>`, has no name of its own, so an inferred value that holds it, a spread of the object or a row that has it prints `NonExhaustive<…>`. Under pnpm an application cannot name either type from `@prisma/orm-framework`, even when it lists the package ([ADR 242](ADR%20242%20-%20Public%20npm%20surface%20-%20single%20%40prisma%20scope%20with%20consolidated%20publish%20packages.md#what-an-application-depends-on)), so every entry of a facade or an extension re-exports both, as types, and TypeScript names them through the entry the application imports, such as `import("@prisma/orm-extension-postgis/geojson").FutureCase`. An application imports `FutureCase` from the same entry when it writes a default branch that checks a value against it. An extension published outside this repository that hands applications one of our open sets re-exports both from every entry, as ours do, `export type { FutureCase, NonExhaustive } from '@prisma/orm-framework/utils/types'`, because an entry can reach an open set through types it does not name; otherwise an application file that imports only that extension fails in the same way.
- `FutureCase` is one declaration, and its name, its member's name and its value do not change within a major: TypeScript treats two copies of an enum as the same type only when all three match, and an application may have two copies of `@prisma/orm-framework` installed, such as one an extension was built against.
- A union of codes under a prefix keeps a template, such as `` (`MIGRATION.${string}` & {}) ``, where a framework type requires the prefix, and a union of numbers keeps `(number & {})`.

The member for a later value suits a union users receive, including one that flows both ways; on a union users only pass in, it would let them pass a value that cannot exist. On a union of classes it carries the public methods the classes share. The unions of syntax-tree classes are closed because of their visitors, not because of their methods; that a union is made of classes is not a ground for closing it.

Where our own code switches over an open set, it has a real default branch. A path a user can reach returns an ordinary error. A path the same release cannot reach throws `InvariantError`, or returns nothing where its caller already words an unknown value. For a union of objects, each default checks the value against `FutureCase`, so a kind our own code forgets to handle is still a compile error for us: by assigning it (`const later: FutureCase = refusal.kind`) where the default uses it, as in an error message, and with `refusal.kind satisfies FutureCase;` where it does not, since an unused variable fails the lint. Our own code checks the values it knows, never the value it does not: there is none to compare with. For a union of strings or numbers no such assignment exists, so our own handling of each value is covered by tests.

## How it is checked

`pnpm api:sets`, run in CI, reads each published package's `api.txt` listing. It finds unions of literals (with or without `null`), unions derived from a constant (`(typeof X)[number]`, `keyof typeof X`), unions of objects told apart by a `kind` written as a literal, a union of literals, or a template with fixed text such as `` `x-${string}` `` (directly or through a type parameter's constraint), with a member whose `kind` is `FutureCase` read as the catch-all (a member whose second property is `FutureCase` counts as one only when every member has the same `kind`, since a switch over several kinds still checks them all), and `NonExhaustive<…>` read as the union it stands for, finite template members such as `` (`C` & {}) `` counted as one more value, members written as intersections, generic aliases of these, such unions written on a type's property, and a union of literals on a property of the members of one `kind` of a union told apart by `kind`, the values of every such member together, open when one of them is `FutureCase`, as on a migration statement's `entity`. A union of objects whose members do not all have a literal `kind` is read by the property that tells them apart: a property every member gives as a literal, a union of literals or `FutureCase`. Each such property whose values do not overlap between members is a set of its own, so a constant property that two classes fix differently is one too, declared with a reason that says it is a constant. Failing that, the check takes the property whose shared values are each the whole value of every member that has them, the one with the most values. It is named `Type.property`, and a union of literals on a property of the inline members of one of its values `Type.value.property`; a property whose values are `true` and `false` is not a set, being complete by its nature, but the sets on the members of each answer are. The check does not read, and does not report, a union with a member it cannot read as an object, such as one written with a type operator like `Exclude<…>`, a union whose candidates' values overlap otherwise, or one whose discriminating property is typed through a type parameter. It reads types that are not exported as well as exported ones, because an exported type that refers to one hands its values to users. A set without a catch-all member must be listed in `packages/9-public/value-sets.json` with its kind and a reason. The check also fails on an entry that names no such set, names an open set, repeats another entry, or has a key other than its package, type, status and reason, and on a set without a catch-all member whose type has a numbered name such as `Foo_2`, which the bundler gives a type that is not exported when another has the same name and which can change from one build to the next. How to read its report is in [Public API Compatibility](../../Public%20API%20Compatibility.md#sets-of-values). The check runs beside the API compatibility checks of [ADR 336](ADR%20336%20-%20CI%20finds%20breaking%20and%20accidental%20API%20changes%20against%20the%20last%20release.md), which see a value removed from a set, or a value added to a closed one, as an incompatible change of the type.

Those API compatibility checks don't report a further value of an input set written as literals, if the set was an input at the last release too, and if the value changes nothing else. Where users have to supply every value, as in a parameter of type `Record<Set, …>`, it is still a break ([ADR 336](ADR%20336%20-%20CI%20finds%20breaking%20and%20accidental%20API%20changes%20against%20the%20last%20release.md#a-further-value-of-an-input-set)). A further member of an open union of objects, and a further value of a type parameter, are still reported, and are recorded as `allowed` where this record permits them.

## Consequences

- A user writes a default branch for every open set from the start. They lose the compiler's help in noticing a new value they might want to handle. In return, no release breaks their build by adding one.
- Adding a value to an open set is a compatible change. Adding one to a closed set is a breaking change, made only in a major.
- TypeScript's `===` and `switch` do not remove the catch-all member: inside `if (code === 'A' || code === 'B')`, `code` still includes the catch-all member, because `string & {}` can also equal `'A'`. So code that passes an open set's value to a parameter typed with only the named values needs a lookup or a type guard.
- A table keyed by an open set, such as a `Record` from each value to a message, accepts any key, and a lookup with a value a later release adds returns `undefined`, or an inherited member for a key such as `constructor`, although its type says it cannot. Code that keeps such a table checks that the key is one of the table's own keys before using what it reads: `Object.hasOwn(messages, code) ? messages[code] : fallback`.
- A set we publish later must be declared in the pull request that publishes it, because the check fails until it is.
- The check reads the API listings, so a union it does not recognise is not checked. The shapes it reads are listed above.

## Alternatives considered

- **Never add a value within a major.** Rejected: a new failure would have to reuse an existing code until 9.0, and a code that means two things is worse for users than a default branch.
- **Plain `string` for open sets.** Rejected: users lose completion of the named values and the compiler's check of a value's spelling where they compare.
- **Open every set.** Rejected: an input set would lose its spelling check, and a type parameter would make the types built from it accept anything.
- **Document which sets may grow, without changing the types.** Rejected: nothing would stop a user writing the exhaustiveness check that the next release breaks.
- **A string sentinel for the member for a later value, as Relay's `'%future added value'`.** Rejected: editor completion offers it, and any code can build the member, so a user can write a value that no release will ever send, and our own defaults compared against a value that never arrives at run time.
- **A `unique symbol` for it.** Rejected: a later value is a string at run time, so `typeof value === 'string'` would narrow the member away although it is there, and a template such as `` `${kind}` `` would not compile. Two installed copies of the declaring package would also never be compatible, since each `unique symbol` is its own type.
- **A branded string, such as `string & { readonly brand: 'later' }`.** Rejected: it is not a single value to TypeScript, so a union that uses it stops narrowing on the property, as `string & {}` does.
- **A helper that is a conditional type, choosing the form for strings or objects at its top.** Rejected: TypeScript then prints a type written with it as the expanded union, losing its name, and an application's declaration emit has to name `FutureCase` through a package the application does not list, which fails (TS2742).
- **Leave `FutureCase` and `NonExhaustive` unexported from the facades, and ask users to annotate a declaration that prints them.** Rejected: it breaks the code our upgrade instructions recommend, a function that returns the value from its `default` branch, in every package that emits declarations, and the error names a path under `node_modules/.pnpm`, not the type, so a user cannot tell what to write. An entry that re-exports the two types costs two names in its completions.
- **Re-export them only from the entries whose types use an open set.** Rejected: TypeScript names a type only through an entry the application's file imports, and an open union of strings typed on a property, such as a runtime error's `category` or a middleware context's `scope`, reaches many entries (`runtime`, `components/runtime`, `control` and others) through types they do not name. A file that imports only `@prisma/orm-postgres/runtime` and returns a middleware context's `scope` prints `NonExhaustive<…>`. A missed entry fails only in an application that emits declarations under pnpm, so no one would notice it.
