# System design review: name clash (branch `ga-compat-name-clash`)

Scope: `git diff origin/main...HEAD`, commits 682b4d3dff to ad4b5d19aa. Read: ADR 342 in full, the ADR 020 and ADR 259 diffs and their surrounding text, ADR 210 (the "pristine for user-defined names" sentence), ADR 272 (the `using` section), ADR 310 (the `sql.Ulid` rule), `.agents/rules/adr-writing.mdc`, the spec and plan of `projects/ga-compat-additions`, and the source of `collection.ts`, `collection-members.ts`, `fragments.ts`, `orm.ts`, the Postgres, SQLite, MySQL and Supabase facades, and the new tests.

## What the change does

1. `fragment(fields, body)` leaves `db.orm` and becomes a member of the facade's client. `db.orm` now holds only the contract's namespaces (or models, on SQLite and MySQL). This follows ADR 210, 238 and 247, which keep our conveniences on the facade and the builder objects free for user names.
2. A contributed aggregate operation is refused only when its name is on a fixed list of the members a collection has in 8.0. A member we add later goes on a second list; an operation with that name is installed over our member, so the extension keeps working.

Part 1 is sound. Part 2 is sound for public methods that nothing of ours calls, but not for the other kinds of member the second list will receive, and the ADR does not yet cover every name a user chooses on a collection.

## Findings

### F01 (high): a field added to collections after 8.0 is overwritten by a reducer, and the client then breaks

The constructor assigns every instance field and then calls `#installAggregateReducers()` (`collection.ts`, constructor). `#declaredOutsideBase` returns false for an own property, so a reducer is installed with `Object.defineProperty` over a field of the same name. The test "is reserved in 8.0 or listed as added after 8.0" reads own property names, so it requires a new public field to go on `collectionMembersAddedAfter8_0`. Collection code reads its fields through `this` about 190 times; once a reducer replaces a field, those reads get a function, and every query on that client breaks. The ADR's promise that "our new member is then not reachable there" only works for a method.

Recommendation: state in ADR 342 that state added after 8.0 goes in `#private` fields, which cannot clash, and make the test refuse an own instance property on the second list.

### F02 (high): nothing stops our own code calling a member an extension shadows

ADR 342 says "our own code does not call it through a collection". The only place that rule lives is the failure message of one test, which fires only when the member is first added, not when a later change calls it. Collection code calls its own methods on `this` and on related and cloned collections (for example inside `include`). A later call to a shadowed member would run the extension's reducer instead.

Recommendation: record a mechanism, for example that each public member added after 8.0 delegates to a `#private` implementation, and our code calls the private one. That makes the rule hold by construction.

### F03 (high): a member a user's custom collection class declares is not protected from a member we add

ADR 342 covers names an extension contributes. It does not cover a member that a user's `class PostCollection extends Collection<...>` declares, which is also a name a user chose on the same object. If we add `median()` to `CollectionBase` and a user's class already declares `median` with another signature, TypeScript refuses their class ("not assignable to the same property in base type"). ADR 259 already accepts this cost for `fragment` and `using`. At run time their method also replaces ours for any call our code makes through `this`. Upgrading within 8.x then needs code changes, which ADR 342 exists to prevent.

Related: in a three-way clash (a member added after 8.0, an operation of that name, and a custom class declaring it), `#declaredOutsideBase` finds the name on `CollectionBase.prototype` and installs the reducer over the user's method. ADR 020 says a custom class's member takes precedence over a reducer.

Recommendation: ADR 342 names custom collection classes as a shared space and says what keeps a member we add from breaking them (F02's private implementation covers the run-time half; the type half needs a decision). `#declaredOutsideBase` should check where the winning definition lives, not whether `CollectionBase` also has the name.

### F04 (medium): the type path for a non-empty second list is not exercised on the real `Collection`

`CollectionMembers` returns `Base` unchanged when the list is empty, so today's `Collection` never goes through the `Omit` branch. The type test checks a hand-written `Base` interface only. `Omit<CollectionBase<...>, K>` is a mapped type: it drops the private `contract` member and the class's nominal identity. Any parameter typed `CollectionBase<...>` may then refuse a `Collection`. The first member anyone adds would change every collection type at once, and the first test of that would be the pull request that adds it.

Recommendation: a type test that applies `CollectionMembers` to the real `CollectionBase` with a non-empty list and passes the result where a `CollectionBase` is expected; or a shape that keeps the class nominal (for example, intersect with the reducers and omit only from the reducer side where the names overlap).

### F05 (medium): one concept has three names, and one of them carries a version number

The list is `collectionMembersAddedAfter8_0`, its element type is `CollectionMembersAnOperationMayTake`, and the parameter of `CollectionMembers` is `MembersAnOperationMayTake`. The first names when a member arrived; the other two name what the list means. The pair is also not symmetric: `reservedCollectionMemberNames` is a `Set` with a `Names` suffix, the other an array without one. At 9.0 the reserved list can be re-cut, and `AddedAfter8_0` then reads wrong. `CollectionMembers` reads as "the members of a collection" when it computes "the class's members minus those a reducer takes".

Recommendation: name the pair by behaviour, for example `reservedCollectionMemberNames` and `yieldingCollectionMemberNames`, keep the version in the doc comment, and rename `CollectionMembers` to something like `MembersBesideReducers`.

### F06 (medium): ADR 020 contradicts itself after the edit

The edited paragraph is current. The next one, "A custom collection's own members take precedence over a reducer", still says the check "reads `CollectionBase` and nothing else", that "the constructor skips any name the instance already carries", and that "`Collection` is `CollectionBase & AggregateIncludeReducers<…>`". All three are no longer true: the check reads a fixed list, the constructor installs over own fields and over members added after 8.0, and `Collection` is now `CollectionMembers<…> & AggregateIncludeReducers<…>`.

### F07 (medium): ADR 342's first rule puts spaces in the wrong group, and leaves out the shared registries

Rule 1 lists "a collection's own builder methods" as a space with only our names. But the collection object also holds reducers that extensions contribute and members of custom classes, so it is the shared space that rule 2 governs, and the ADR handles it that way further down. Rule 1 also lists `using` as theirs, but per ADR 272 and the spec, our first-party packages also contribute to `using`, to aggregate operations and to column operators. Those registries still refuse two contributions with one name at start-up. So a name a first-party package adds in 8.x can refuse an extension that worked. That is the harm the "Why" section describes, and the ADR does not mention it. The spec defers it to ADR 214's prefix convention.

Recommendation: put the collection under "Where a space must stay shared". Then either state how the rule holds in the registries, or record the gap and why ADR 214's prefixes are enough.

### F08 (low): ADR wording and index placement

- "as before" (twice) and "Rejected for now" are history framing and a hedge, which `adr-writing.mdc` asks ADRs to avoid. State the alternative without history, and decide or drop "for now".
- "the reserved list cannot gain a name" holds within 8.x; say so.
- The index row for 342 sits between 259 and 261 in the Query System table, out of number order.

### No finding: where `fragment` lives

`fragment` is on every client listed in the brief, and it is static. It comes from the static context (`PostgresStaticContext`, `SqliteStaticContext`, `MysqlStaticContext`) for `db` and the driverless clients, from `buildPostgresQueryMembers` and the SQLite and MySQL transaction members for `tx` and serverless connections, and from the static context for Supabase role-bound clients and `db.supabase`. The Supabase test checks that all of them are the same function. `FragmentMember` matches its siblings `PrepareMember` and `ToSqlMember`. `fragmentMember<TContract>()` has a type parameter used only in its return type, but it returns the same generic function for every contract, so this is a sound typed handle and not a hidden cast.

## Out of scope for this pass

Wording in upgrade instructions, how easy the change is for adopters to learn, and correctness at the level of individual lines are for the code-review pass and the docs review.

## Round 2

Scope: `git diff d09f8c8cdc HEAD` (tip `7d0b55dce3`), with ADRs 020, 259 and 342 read whole. A type probe (a temporary file, removed) checked how TypeScript treats a subclass method over a member declared the way `MemberAnExtensionMayTake` asks.

### Round-1 findings

| Finding | State | Evidence |
| --- | --- | --- |
| F01, a field on the second list is overwritten | Fixed | The constructor skips any own property of the instance (`Object.hasOwn(this, operation)`), and a test refuses a second-list name that is not a method of the class. ADR 020 and 342 say a new member is a method. |
| F02, our code calling a shadowed member | Fixed as recorded rule | ADR 020, ADR 342, the list's doc comment and the test message all say: a public method that delegates to a `#private` implementation, which our code calls. Nothing checks it, which is acceptable for a rule followed once per new member. |
| F03, a user's collection class | Fixed at run time; see R2-S1 for the type side | `#declaredByCustomClass` walks from the instance's class up to `CollectionBase` and installs no reducer for a name declared on the way. Tested with a direct and a two-level subclass (8d994bd2b3). ADR 342 gains "A user's collection class". |
| F04, the type path on the real collection | Fixed | `CollectionMembers` and its `Omit` are gone. `Collection` is again `CollectionBase & AggregateIncludeReducers`, and `MemberAnExtensionMayTake` is tested on the real `Collection`, after a chain, and as still a `CollectionBase`. |
| F05, three names for one concept | Fixed | `collectionMembersExtensionsMayTake` and `MemberAnExtensionMayTake` name the behaviour; no version number in a name. |
| F06, ADR 020 contradicted itself | Fixed | Both paragraphs now describe the fixed list, the own-property and subclass rule, and `CollectionBase & AggregateIncludeReducers`. |
| F07, rule 1's grouping and the shared registries | Partly fixed | New section "Spaces that two contributions share" covers the registries. Rule 1 in "At a glance" still lists "a collection's own builder methods" as a space with only our names, and `using` as theirs, though the ADR treats the collection as shared and our packages contribute to `using`. |
| F08, wording and index | Not fixed | "Refuse a clash at start-up, as before." is still in Alternatives. "the reserved list cannot gain a name" does not say "within 8.x". The index row for 342 still sits between 259 and 261. |

### R2-S1 (medium): a user's method of the same name stops compiling whatever its type, not only when the type differs

ADR 342 says that if a user's collection class has a member with the same name as one we add later "and a different type, their class stops compiling". `MemberAnExtensionMayTake` is a property type, so our new member is declared as a property (`declare readonly median: MemberAnExtensionMayTake<…>`, or an interface member, as the type test does), with the function put on the prototype. TypeScript then refuses any subclass that declares a method of that name: "Class 'Base' defines instance member property 'later', but extended class 'UserSame' defines it as instance member function" (TS2425). The probe showed this with the user's method having exactly our signature, and with no operation of that name in the contract. So every user class with a method of that name breaks at the upgrade, not only one with a different type. A user who wrote an arrow-function field instead is not affected.

There is also no written way to declare such a member. The list's doc comment says each member "is declared with the type `MemberAnExtensionMayTake`" and is "a method of this class", but method syntax cannot carry a conditional type. The only way is a `declare` property in the class plus a definition on the prototype.

Recommendation: decide between (a) keeping `MemberAnExtensionMayTake`, and making ADR 342 say that a user's method of that name stops compiling whatever its type, which is wider than the case the policy was said to accept; and (b) declaring the new member as an ordinary method, so a user's compatible method still compiles, and accepting that where an extension takes the name the collection type offers both our signature and the reducer's. Either way, the doc comment should say how to declare the member.

### R2-S2 (low): the spec's "Done when" names ADR 272

The spec says ADRs 020, 259 and 272 are updated to the name rule; the plan says 020 and 259. Nothing moved under `using`, and ADR 272 says nothing the rule changes, so the spec line should drop 272.

### ADR consistency

ADRs 020, 259 and 342 agree with each other and with the code on: `fragment` on the facade's client and its static members; `db.orm` holding only the contract's names; the fixed reserved list; the second list and the private-implementation rule; and a custom class's member winning at any depth, also when `CollectionBase` later gains the name. The exceptions are R2-S1 (ADR 342's "different type") and round-1 F07 (rule 1's grouping).
