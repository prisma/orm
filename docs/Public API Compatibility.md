---
type: Guide
title: "Public API compatibility checks"
description: "What to do when CI reports a change to the public API: which check failed, how to update `api.txt`, name a change in the description, record a deliberate break, promote an API to a higher maturity level, declare a set of values as open or closed, and record a removed error code. It also says what the checks don't see."
x-belongs-to: "/oss/versioning.md"
---

# Public API compatibility checks

> **This page isn't binding.** It belongs to [Versions and support](oss/versioning.md), where you find what has been decided. <!-- recall -->

CI checks every pull request for changes that would break code written against the last release, and for new exports nobody meant to publish. This guide says what each check does, and what to do when one fails. The promise these checks protect, and the reasons behind their design, are in [ADR 336](architecture%20docs/adrs/ADR%20336%20-%20CI%20finds%20breaking%20and%20accidental%20API%20changes%20against%20the%20last%20release.md).

## The checks

| What you see fail | Job | What it checks |
| --- | --- | --- |
| [`api.txt` is out of date](#apitxt-is-out-of-date) | `Lint` (`pnpm api:check`) | Each published package's committed `api.txt` matches the build |
| [A set of values is neither open nor declared](#sets-of-values) | `Lint` (`pnpm api:sets`) | Every exported set of values is open, or declared in `packages/9-public/value-sets.json` as closed, an input or a type parameter |
| [A published name says "internal"](#a-published-name-says-internal) | `Lint` (`pnpm api:internal-names`) | No published import path, exported name or member of an exported declaration contains "internal" |
| [A GA signature names a type below GA](#an-api-that-may-still-change) | `Lint` (`pnpm api:signature-levels`) | No GA export or member with no level in its name names a type whose name starts with a level word |
| [The description does not name a change](#the-description-does-not-name-a-change) | `API changes named` | A pull request that changes an `api.txt` names each changed export in its description, with a reason |
| [A break against the last release](#a-break-against-the-last-release) | `API compatibility` (`pnpm api:compat`) | Code written against the last release still compiles against the build |
| [The last release's example apps fail](#the-last-releases-example-apps-fail) | `API compatibility` (`pnpm api:compat:examples`) | The example apps, as they were at the last release, compile against the build |
| [An error code is no longer in the published code](#an-error-code-is-no-longer-in-the-published-code) | `API compatibility` (`pnpm api:compat:error-codes`) | Every error code that appears in the last release's published code still appears in the build's |

Each of them fails the job. The last release is the newest release tag at or below the version in the root `package.json` of the branch your pull request merges into, not whatever the registry tags as `latest`. Each package is compared with its version at that release's tag, read from its `package.json` there. A package's version can differ from the root version: at tag `v8.0.1` an Early Access package is `8.0.1-ea.0`. The report names the package's version beside it where it differs. A break is allowed only when you [record it](#recording-a-break-you-mean) as deliberate. A check that could not compare at all, for example because the registry was unreachable, also fails.

## `api.txt` is out of date

Each package under `packages/9-public/@prisma/` has a generated `api.txt` beside its `package.json`. It lists everything a user can import: one line for each export of each import path, and one for each member.

```text
./config: function defineConfig(options: PostgresConfigOptions): PrismaConfig<'sql', 'postgres'>
./config: interface PostgresConfigOptions, readonly optional property output?: string
./orm-client: everything from @prisma/orm-family-sql/orm-client
(not exported) interface EnumMember_2<Name extends string, Value>
```

A line `everything from X` means the path forwards every export of `X`; `everything from X, as types` means it forwards them with `export type *`, so a user can use them only as types.

To fix the failure, run `pnpm build`, then `pnpm api:update`, and commit the changed lists. Never edit an `api.txt` by hand. After a merge conflict in one, rebuild and run `pnpm api:update` again; do not merge the file by hand.

If `pnpm api:update` changes nothing on your machine and CI still fails, the usual cause is a stale local build. If a clean build gives the same lists, the scripts have a bug: download the `api-lists` artifact from the failed run and compare it with your files.

Some lines change although the API did not:

- A type that is not exported, but appears in a signature, is listed as `(not exported)`. When two such types share a name, the later ones get a number (`EnumMember_2`), so adding one can renumber others.
- A declaration exported under several names is referred to by the name that sorts first.
- A third-party type whose name the package also exports is written with its package, such as `mongodb.MongoClient`. Adding an export can therefore add that prefix on other lines.

## The description does not name a change

When your pull request changes an `api.txt`, a comment appears on it with the added and removed lines. On a pull request from a fork there is no comment, and the same text is in the job's summary.

````markdown
## Public API changes

This pull request changes the `api.txt` list of 1 package. Its description needs a section headed `## API changes` that names each export below, in backticks, on a line that says why it changes. …

```markdown
## API changes

- `@prisma/orm-extension-middleware-cache: createCacheMiddleware`:
```
````

The `API changes named` job fails until the description has that section, with a reason after each name:

```markdown
## API changes

- `@prisma/orm-extension-middleware-cache: createCacheMiddleware`: options are required, because a cache always needs a store.
- `@prisma/orm-family-sql`: regenerated after the TypeScript upgrade; no API change.
```

The second line shows the short form: a package name covers every change in that package. Use it for a change that touches many lines without changing the API, such as a tool upgrade. The failure message lists the names that are still missing. Editing the description runs the job again.

Reviewers read this section to decide whether each addition is one we want to keep until the next major version. Their criteria are in [`packages/9-public/AGENTS.md`](../packages/9-public/AGENTS.md).

## A break against the last release

The `API compatibility` job installs the last release of each package beside your build. For each export of the last release, it asks TypeScript whether your version can be used wherever the old one could. When it cannot, the job reports a break:

```text
@prisma/orm-extension-middleware-cache: 16 exports on 1 paths; 16 comparisons, and 0 forwarded names checked only for existence (they are compared in the package that declares them); breaks 1, undecided 0, not compared 0, recorded 0; 0.9 s, 588 MB — FAILS
  break  @prisma/orm-extension-middleware-cache: createCacheMiddleware (value): Type 'undefined' is not assignable to type 'CacheMiddlewareOptions<TMeta>'.
    to record it: {"path":".","export":"createCacheMiddleware","test":"value","kind":"break","lastRelease":"8.1.0","fingerprint":"b0e322358c4a297e","reason":"…"}
    the fingerprint is taken from the package’s api.txt as it is on disk: run pnpm build and pnpm api:update first, or it will not match
```

The break line names the package and import path, the export, the test that failed in brackets, and TypeScript's message.

Each export gets one or more of these tests:

| Test | What it compares |
| --- | --- |
| `type` | The type itself |
| `value` | The function, constant or class as a value. It also fails when a value becomes a type-only export |
| `constructor` | The parameters of a class's constructor |
| `abstract` | What a subclass of an abstract class must implement |
| `augments` | A member the package adds to another package's interface with `declare module` |
| `exists` | A name re-exported from another of our packages is still exported |
| `path` | An import path is still there |

TypeScript's message can contain names the check itself writes. `MembersNew<…>` and `MembersOld<…>` wrap your type and the last release's. A key such as `"private @prisma/orm-family-sql:Pool"`, `"protected name"` or `"unique symbol @prisma/orm-family-sql:brand"` stands for a private member, a protected member or a unique symbol.

What is a break:

- Removing an export, narrowing a parameter, making an optional parameter required, or widening a return type is a break.
- Adding an optional parameter or an optional property is not.
- A new member on an interface that users implement is a break unless it is optional. A new member on a type users only receive is not.

If you did not mean the break, change the code. If you did, [record it](#recording-a-break-you-mean).

### Running it yourself

Run `pnpm build`, then check the one package you changed:

```bash
pnpm api:compat --only @prisma/orm-extension-middleware-cache
```

Do not run it over all packages on your machine: by default it compares three packages at a time, and the largest need about 6 GB of memory each. CI does that run.

### The other entries in the report

Besides breaks, the report lists these entries. Only `problem` fails the job.

**`problem`** means the check could not do its work, or a record no longer matches a break and must be removed. It always fails the job.

**`undecided`** means TypeScript could not settle the comparison, so it neither passed nor failed. The word in brackets says where it stopped:

| | Why it is undecided |
| --- | --- |
| `undecided (native)` | The type is too deep for TypeScript to compare, or it came after such a type and there was no time to compile it again |
| `undecided (structural)` | TypeScript cannot relate two copies of this type, and the check's fallback, called the structural comparison, could not settle it either: it passed, which proves nothing, or it was too deep, or the time for it ran out, or it failed between the last release and a copy of it too. The type cannot be compared member by member (it is a function, a union or a generic type alias), or one of its members cannot be related |
| `undecided (member)` | Its members passed one by one, but it also has call, construct or index signatures or symbol keys, which that comparison leaves out. Or a member was too deep, or the package's ten minutes ran out |
| `undecided (shared marker)` | The export uses one of two classes or unique symbols that have the same name in one package, which the check cannot tell apart. Renaming one of the two restores the comparison |

The job has not checked an undecided export. If your change touches one, check it yourself: add a type test that asserts the type you expect to the example app that uses it, or compile a small file that uses the export as a user would.

**`not compared`** means the test would pass whatever the export is. Most often it is a generic type that evaluates to `never` when its type parameters are filled with `never`, which is how the check fills a parameter with no default.

**`decided member by member`** is a pass. TypeScript could not compare the whole type across the two copies, so each member was compared, and all passed.

**`recorded break`** and **`recorded allowed change`** are breaks that a record covers.

**`Further values of input sets`** comes once, at the end of the report in the terminal and at the top of the job summary. It names each [input set](#a-further-value-of-an-input-set) that has gained a value, and how many comparisons would be breaks without this rule. Check that users really only pass the set's values to us.

**`removable record`** is a record made against an earlier release. It no longer applies and does not fail; delete it.

A closing line, `Not checked, no release <version>: …`, names packages that have never been released, so there is nothing to compare them with.

In a package's first line, "forwarded names" are names the package re-exports from another of our packages, such as `Collection` in `@prisma/orm-postgres`. They only get the `exists` test; their types are compared in the package that declares them.

## An API that may still change

An API that may still change starts its name with its [maturity level](oss/versioning.md#maturity-levels): `ea_` (Early Access), `preview_` or `rc_` (Release Candidate). On a type or class the word is capitalised, as in `Ea_Search`. A break in such an export is listed as `break (maturity level, does not fail)` and does not fail the job, with two exceptions: an old name kept after a promotion (below), and a name in [`packages/9-public/kept-level-names.json`](../packages/9-public/kept-level-names.json). An extension of ours uses each of those and accepts later releases with a caret, so they keep working until the next major version ([ADR 330](architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md#which-versions-of-each-other-our-packages-accept)): add beside them and deprecate them. When an extension of ours starts using a name below GA, add it to the list; `scripts/public-api/kept-level-names.test.mjs` fails otherwise. When it stops using one, leave the name on the list: earlier releases of the extension still use it, so a name leaves the list only in a new major version.

When you promote an API, keep the old name as a deprecated second name for the same thing, until the next major version. Code written against the old name must keep working. From the release that has both names, the check treats the old name like any other export, so removing it fails. Write the old name in one of the three forms the check recognises:

```ts
export function search(query: string): Result[] { … }

/** @deprecated Use `search`. */
export { search as ea_search };                        // the same declaration under two names

/** @deprecated Use `search`. */
export const preview_search: typeof search = search;   // a constant typed as the original

/** @deprecated Use `Options`. */
export type Ea_Options<T> = Options<T>;                // an alias that passes its type parameters through
```

Keep the `typeof` annotation on a constant. Without it, TypeScript writes out the value's type for an object or a primitive, and the check can no longer see that the two names are one thing. An `interface Ea_Options extends Options {}` is not recognised either.

A level on a member, such as a method named `preview_run` on a class, is not read: the member is checked like its class. Its break is permitted, so record it as `allowed`, unless `kept-level-names.json` lists the member. A record covers the whole class, so check that no listed member broke in the same commit. The same holds for a member keyed by a symbol whose name carries a level, such as `SqlRuntimeBase`'s `[ea_preparedStatementQuery]`. An `allowed` record covers the whole export and test it names, so check that nothing GA in that export changed in the same commit. A GA signature does not name a type below GA: a change to that type would break the GA export's users ([ADR 330](architecture%20docs/adrs/ADR%20330%20-%20A%20maturity%20level%20is%20written%20in%20a%20package's%20version%20and%20an%20API's%20name.md)). `pnpm api:signature-levels` fails when one does: give the API the same level in its name, or keep the type out of its signature.

## Sets of values

An exported type that lists the values of something is a set of values: a union of error codes, a union of objects told apart by a literal `kind` or by another property, or a property whose type is written as such a union. Each set is one of four kinds:

- **Open:** we may add a value in any 8.x release. Its type carries a catch-all member, so a user's `never` exhaustiveness check does not compile and a new value falls to their default branch.
- **Closed:** it changes only in a major version.
- **Input:** users only pass its values to us, such as an option or a codec's `jsonType`. Adding a value never breaks them ([unless they must supply every value](#a-further-value-of-an-input-set)), and a catch-all member would remove their spelling check, so it stays a plain union.
- **Type parameter:** it keys other types, such as the built-in kinds that key a contract view's entries. It stays a plain union.

Which way the values flow decides the kind. A set users receive from us and may switch over is open or closed: error and refusal codes are open, and so is any set an extension can add to.

A set that flows both ways, written by a target, an extension or the application and received by someone outside our packages who may switch over it, is open. The writer loses the compiler's check of its spelling; that is the accepted cost, and we do not export a second, closed type for the writer. A set that the implementer of one of our interfaces returns and that only our own code reads, such as the cause an implementation of `explainMismatch()` gives, is an input for that implementer.

A set users receive is closed, not open, when one of these holds:

- It is complete by its nature: no value can be added without changing what the set describes, such as the two answers to a yes-or-no question or the ways a to-one relation's nullability can contradict itself.
- Another tool's protocol fixes it, such as an error's severity, which `@prisma/cli-engine`'s protocol types as a closed union.
- A decision record fixes its values, for a reason it states, and its entry names the record: `CodecTrait` (ADR 214).
- Its values are fixed by something outside the release, such as SQL's sort directions.
- Every implementation of one of our interfaces must do something specific for each value, such as a visitor or a target's renderer, and a refusal in a default branch would fail in the user's running application. The binary operators (`BinaryOp`) are the exception: this repository builds an operator only for a target whose renderer writes it, and an operator the SQL family adds must be added together with the renderers of this repository, so the set is open; a renderer refuses an operator it has no token for ([ADR 341](architecture%20docs/adrs/ADR%20341%20-%20A%20set%20of%20values%20that%20may%20grow%20is%20open%2C%20and%20its%20type%20says%20so.md)).

A set is not closed only because adding a value would be our own change: a release may add a feature at any time. A set read from a stored format, such as a migration's change strategy or a column default, is open: a release may add a value as long as a later release still reads what an earlier one stored.

The catch-all member of an open union of strings or of objects is written with `NonExhaustive`, from `@prisma/orm-framework/utils/types` (`@internal/utils/types` inside the repository). Every entry of a facade or an extension re-exports `NonExhaustive` and `FutureCase` as types, so an application names them through the entry it imports (ADR 341). A union of codes under a prefix, or of numbers, writes its catch-all member itself:

- A union of strings is `NonExhaustive<'a' | 'b'>`, which adds `(string & {})` and keeps the named values in editor completion. This form takes only strings.
- A union of objects is `NonExhaustive<A | B, 'kind'>`, which adds a member whose `kind` is a `FutureCase`, so narrowing on `kind` keeps working. Name the property that tells the members apart, as `DatabasePolicyDifference` names `setting`. Where a second property tells the members of one `kind` apart, such as a migration statement's `entity`, wrap those members as well, in one wrap for one kind or for several: `NonExhaustive<NonExhaustive<RenameA | RenameB, 'entity', 'kind'> | Convert, 'kind', 'entity'>`.
- A type written with `NonExhaustive` keeps its own name in hovers, error messages and emitted declarations, because the helper is a union, not a conditional type.
- A union of codes under a prefix keeps a template with an unbounded placeholder, such as `` (`MIGRATION.${string}` & {}) ``, and a union of numbers keeps `(number & {})`.

The member for a later value:

- Carries the properties every member has, typed as the members type them, such as `key`, so code that reads them still compiles. When a later member may lack one of them, name the ones it keeps as a third argument, as PostGIS's `Geometry` keeps only `srid` (`NonExhaustive<…, 'type', 'srid'>`), or `never` for none. These properties are part of what we publish, so choose them when the union is first published: adding a member that lacks one of them is a breaking change.
- Cannot be built: `FutureCase` is a string at run time, the new value's own name, but no value of any release, so it is not offered in completion and neither users nor our own code can write it. A test that needs a later value casts a new string: `'later' as unknown as FutureCase`.
- Suits a union users receive, including one that flows both ways. On a union users only pass in, it would let them pass a value that cannot exist.
- On a union of classes it carries the public methods the classes share. The unions of syntax-tree classes are closed because of their visitors, not because of their methods; that a union is made of classes is not a ground for closing it.
- Where our own code switches over an open set of objects, its default branch assigns the value to `FutureCase` (`const later: FutureCase = refusal.kind`), so a kind we add without a case still fails to compile. Our code checks the values it knows, never the later one, which it cannot name. For an open set of strings or numbers no such check is possible.

`pnpm api:sets` reads the `api.txt` lists and fails on a set that has no catch-all member and is not in `packages/9-public/value-sets.json`. It reads exported types and also types that are not exported (the lines that start `(not exported)`): such a type reaches users when an exported type refers to it, as a target's operation details or the PSL parser's argument types do. It also reads a union of literals on a property of one member of a union told apart by `kind`, such as the `reason` of `InstalledSpacePosition`'s `unreachable` member. `NonExhaustive<…>` is read as the union it stands for, with its catch-all member. Each entry names its package and its type, `Type.property` for a property, or `Type.kind.property` for a property of the members of one `kind` (the values of all of them together, open when one of them is `FutureCase`; a property that tells several members of one `kind` apart, such as a migration statement's `entity`, is such a set, so it needs `NonExhaustive` or an entry), with a reason and one of three statuses: `closed`, `input` or `type-parameter`.

A union of objects whose members do not all have a literal `kind` is read by the property that tells them apart. A member may be written inline, be a named class, interface or object-type alias (with the properties it inherits through `extends`), or name another such union, whose members count as the union's own. A property is a candidate when every member has it, written as a literal, a union of literals or `FutureCase`. Each candidate whose values do not overlap between members is read, each as a set of its own. So a union of two classes that each fix a constant property gives a set for that property as well, and its entry says the property is a constant of each class. When no candidate's values are free of overlap, the check takes the candidate whose shared values are each the whole value of every member that has them (several members may give the single literal `'conflict'`, while a member that gives `'created' | 'unchanged'` shares neither value with another member), the one with the most values; if two tie, each is read. Such a set is named `Type.property`, such as `DatabasePolicyDifference.setting`. A union of literals on another property of the inline members of one value is named `Type.value.property`, such as `TaggedLiteralCanonicalization.false.reason`, the values of every such member together; a named member's properties are read under its own name. A property whose values are exactly `true` and `false` answers a yes-or-no question, so it is complete by its nature and is not reported, but the sets on the members of each answer are. The check reads nothing, and reports nothing, for a union with a member it cannot read as an object (such as `string`, or a member written with a type operator such as `Exclude<…>`), a union whose candidates' values overlap other than as above, and a union whose discriminating property is typed through a type parameter; `AppliedStatementReport` and the control API's `DbSignSpaceOutcome` are not checked for the first reason.

The check also fails on:

- an entry that names no such set;
- an entry that names an open set;
- two entries for one set;
- a catch-all member written by hand, `(string & {})` or a member with a property typed `FutureCase`, on a union of strings or of objects, outside `NonExhaustive`;
- an entry with a key other than `package`, `type`, `status` and `reason`;
- a set without a catch-all member on a type with a numbered name, such as `ForeignKeyOptions_2`. The bundler numbers a type that is not exported when another declaration in the package has the same name, and may number it differently in the next build, so no entry can name it. Give the type a name of its own, or type the property with a declared set, as the contract builder's foreign key options use `ReferentialAction`.

### A further value of an input set

You may add a value to an input set in any release, and need no record for it. `pnpm api:compat` recognises it and names it once in its report:

```text
Further values of input sets (listed as `input` in value-sets.json), which need no record (ADR 341):
  @prisma/orm-framework: NodeMismatchExplanation.cause gains "in-progress", the only difference in 361 comparisons of 14 packages
```

If it reports breaks for such a value all the same, read the note below the break, and look for one of these causes:

- **Something else changed too.** The message then names that change.
- **The value breaks users in that place:** they have to supply every value, as in a parameter of type `Record<OrderByDirection, string>`, or the set decides a conditional type, or another type is now written with the set, as in `type Direction = OrderByDirection`.
- **The value also changes another listed set that isn't an input,** because the last release already wrote that set with this one. The note names that set, and nothing is excused until the next release. Give the other set its own values, so that it doesn't grow, and [record](#recording-a-break-you-mean) the breaks that remain.
- **The check can't find the values of another listed set** in the last release. It then excuses nothing, and a `problem` line names that set. Report it as a fault of the check.
- **The set wasn't an input at the last release.** Changing its entry in `value-sets.json` helps only from the next release on.
- **The set lost a value** in the same change. A renamed value is a break.
- **The check can't read the set.** It reads a union of string or number literals. It doesn't read a union of objects, or a set made from a constant. If the value is safe for users, [record it](#recording-a-break-you-mean) as `allowed`.

How the check decides this is in [ADR 336](architecture%20docs/adrs/ADR%20336%20-%20CI%20finds%20breaking%20and%20accidental%20API%20changes%20against%20the%20last%20release.md#a-further-value-of-an-input-set).

## A published name says "internal"

To a user, "internal" says "not for you", but every published name is promised until the next major version like any other. So `pnpm api:internal-names` fails on an import path, an exported name or a member of an exported declaration whose name contains the word. It reads each package's `package.json` and committed `api.txt`. It does not read parameter names, string literal types, declarations that are not exported, or the properties of an object type written in a type alias: a user cannot import any of those by its name.

Give the export a name that says what it is, such as `InvariantError` for the error a broken invariant throws, or stop publishing it.

## Recording a break you mean

A deliberate break needs a reason a user would accept, and the release notes must name it.

1. Run `pnpm build` and `pnpm api:update`, so that the fingerprint in the printed record is taken from the lists you will commit.
2. Copy the record the job prints under the break (`to record it: …`) into the package's `api-breaks.json`, which is a JSON array beside its `api.txt`.
3. Replace the `…` in `reason` with one line that says why. If the policy permits the change, change `kind` to `allowed`. When two changes break the same export in the same way (the record's `test`), as after merging a branch that changed it too, write one record whose reason names both: the release notes list each record as one break, and the check refuses a second record of the same break. Breaks of one export under different tests each keep their own record.
4. Name the package in your description's `## API changes` section. The `API changes named` job treats a changed record as an API change.

```json
[{"path":".","export":"createCacheMiddleware","test":"value","kind":"break","lastRelease":"8.1.0","fingerprint":"b0e322358c4a297e","reason":"A cache always needs a store; see the release notes."}]
```

`kind` is `break` for a deliberate break. It is `allowed` for a change the policy permits and the check reports anyway. There are two such cases:

- The change is safe for users. The check cannot know whether users implement a type or only receive it, so it tests both. A wider return type on a method of an interface that users only implement is safe for them, and is still reported.
- The change breaks only an API with a level that the check cannot recognise as one, such as a member named `preview_run` or a member keyed by the symbol `ea_preparedStatementQuery`.

A record covers the export only as it is now. `fingerprint` is taken from the export's lines in `api.txt` and from the types of the same package those lines use. When any of them changes, the record stops applying, and the break is reported again for you to judge afresh. Some changes that are not API changes also change a fingerprint: a renumbered `(not exported)` type, or an upgrade of TypeScript or API Extractor. After one of those, paste the printed record again.

When merging the base branch conflicts in an `api-breaks.json`, start from the base branch's records. `git diff $(git merge-base HEAD <base>) <base> -- <file>` shows the records the base branch added and deleted since your branch began. Add your branch's records for breaks the base branch does not record. Where both record the same break, keep one record whose reason names both changes, as step 3 says. Leave out records the base branch deleted: keeping both sides of the conflict brings them back, and keeps your branch's old fingerprints. Then run `pnpm build` and `pnpm api:update`. Paste again each record the job prints, keeping the old record's reason, since a printed record has `…` in its place. A printed record's `kind` is always `break`: keep the old record's `allowed` only after judging that the change it now covers is still one the policy permits.

Two other things are recorded the same way, each with the record the job prints: a published package that is deleted, in `packages/9-public/removed-packages.json`, and an example app's error, described next.

## The last release's example apps fail

`pnpm api:compat:examples` takes each app under `examples/` as it was at the last release's git tag, puts it in a folder of its own (`.api-examples/`), and compiles it against your build. Your own app folders are not touched. An error there is one a user would see after upgrading:

```text
prisma-8-demo: 1 error in 1 file (recorded: 0 allowed, 0 breaks); 3.3 s — FAILS
  test/codec-id-ergonomics.types.test-d.ts: 1
    test/codec-id-ergonomics.types.test-d.ts(14,55): TS2344 Type '"pg/timestamptz-temporal@1"' does not satisfy the constraint '"Expected: literal string: pg/timestamptz-temporal@1, Actual: string"'.
      to record it: {"app":"prisma-8-demo","file":"test/codec-id-ergonomics.types.test-d.ts","line":14,"code":"TS2344","message":"…","kind":"break","lastRelease":"8.1.0","reason":"…"}
```

(The `message` field holds the whole error message; it is shortened here.)

To check one app yourself, run `pnpm api:compat:examples --only prisma-8-demo`.

The apps' type tests assert exact types, so they also fail on a change that is safe for users, such as a new optional property on a result row. To accept an error, copy the printed record into `examples/last-release-errors.json`, write the reason, and set `kind` to `allowed` for a change that is safe for users or `break` for a real break. Name it in the description as `examples/<app>`.

A record matches errors by app, file, line, code and message, and covers exactly `count` of them, or one when it has no `count`. When several errors share all five, the job prints one record for them with their `count`. Unlike a break record it has no fingerprint, so it keeps matching while the error's place and text stay the same. If the message changes, the record matches nothing, which fails the job, and the job prints a new record to replace it.

## An error code is no longer in the published code

Users match on error codes such as `ORM.ARGUMENT_INVALID`, so a code that disappears breaks their handling of it without any compile error. `pnpm api:compat:error-codes` collects the codes written as text in the JavaScript of each package's `dist` folder: for the last release, from its tarballs on the registry, and for your build, from each package folder. A code that appears in the release's published code and not in your build's fails the job:

```text
api:compat:error-codes: 421 error codes appear in the published code of the last release 8.1.0, and 420 in this build's; a code that no longer appears fails unless recorded in packages/9-public/removed-error-codes.json
  no longer appears  DRIVER.PREPARE_FAILED (@prisma/orm-family-sql)
    to record it: {"code":"DRIVER.PREPARE_FAILED","lastRelease":"8.1.0","replacedBy":null,"reason":"…"}
```

The check finds a code wherever its text appears, which includes places that only compare a code, such as a `case 'MIGRATION.REF_NOT_RESOLVABLE':` in the command-line tool. So if you delete the place that raises a code while a comparison with it remains, the check still passes. Codes form one space across all packages, so a code that moves from one package to another passes too.

Within a major version, removing or renaming a code that something GA raises is a breaking change, which the [compatibility policy](oss/versioning.md#what-stays-compatible) does not allow, even in a security fix. If you did not mean to remove the code, put it back. The record exists for a deliberate break, as `api-breaks.json` does: in a new major version, or of a code that only something below GA raises, such as one only MongoDB raises. To record one, copy the printed record into `packages/9-public/removed-error-codes.json`, a JSON array, and replace the `…` in `reason` with why. Set `replacedBy` to the code that takes its place, or leave it `null` when no code replaces it. Name the code in your description's `## API changes` section, as the `API changes named` job requires, and in the release notes.

A record fails the job when:

- the build's published code still contains its code;
- the last release's published code does not contain its code;
- its `replacedBy` names a code that does not appear in the build's published code;
- another record is for the same code;
- its `lastRelease` is later than the last release.

A record made against an earlier release no longer applies; the job lists it as removable, and you delete it.

When `packages/9-public/removed-packages.json` records a package as removed, the job does not read that package's codes, so they need no records of their own. A code that another package still contains is checked as usual.

To run it yourself, run `pnpm build`, then `pnpm api:compat:error-codes`. It downloads one tarball per package, and needs no install.

## What the checks do not see

The checks compare declarations, and which error codes appear in the published code, so a reviewer is the only check for other behaviour: runtime results, which failure raises which code, command output and file formats. They also miss a break inside an undecided comparison, a result type no example app uses, and a few kinds of type change. The full list is in the decision record, under "What the checks do not see".
