# ADR 210 — Index-type registry

> **Decision (in one sentence):** Index types live in a per-contract registry assembled from the contract's target and extension packs; each entry names a `type` literal, a validator for its `options` (a Standard Schema, such as an `arktype` type) and the access method an index of the type is created with (by default the literal itself); the type and validator are what the authoring DSL narrows against, what the lowering validates against, and what the framework-owned Postgres renderer reads from when emitting `CREATE INDEX … USING <method> WITH (…)` (for a type whose access method is not its literal, such as Postgres's `fullText`, through the target's contract-to-schema conversion).

## A grounding example

Postgres has more than one kind of index. The default is a B-tree, but there's also `gin` (good for full-text search and array containment), `gist` (geometric and range types), `hash`, `brin`, `spgist`. Extensions add more — for example, the `paradedb` extension contributes a `bm25` index built on top of Tantivy for ranked text search.

Each index method takes its own set of *storage parameters* — passed as `WITH (key = value, …)` in DDL. `gin` accepts `fastupdate` (a boolean). `bm25` accepts `key_field` (a column name) and a few other knobs. Treating "what storage parameters does this method accept?" as a property of the method itself — and asking each method to describe that shape once — is what this ADR is about.

A pack contributes an index type by declaring it once, alongside an `arktype` validator describing its `options`:

```ts
// The ParadeDB extension, maintained in its own repository (prisma/orm-extension-paradedb).
// In this repository, the test-only pack in test/integration/test/pack-fixture/ registers an index type the same way.
import { defineIndexTypes } from '@prisma/orm-family-sql/contract/index-types';
import { type } from 'arktype';

export const paradedbIndexTypes = defineIndexTypes().add('bm25', {
  options: type({
    '+': 'reject',         // reject any extra option keys (registrant opt-in)
    key_field: 'string',
  }),
});
```

A pack publishes that registration on its descriptor under `indexTypes:`. A contract that attaches the pack can then author indexes against `bm25` and the authoring surface narrows on it:

```ts
// In a contract that has paradedbPack attached as an extension pack:
const Item = model('Item', {
  fields: { id: field.column(int4Column).id(), body: field.column(textColumn) },
}).sql(({ cols, constraints }) => ({
  table: 'item',
  indexes: [
    constraints.index([cols.body], {
      type: 'bm25',
      options: { key_field: 'id' },     // arktype-validated against bm25's shape
    }),
  ],
}));
```

The same authoring surface in PSL:

```prisma
model Item {
  id   Int    @id
  body String
  @@index([body], type: "bm25", options: { key_field: "id" })
}
```

Three classes of mistake are caught at the boundary closest to the author:

```ts
// Compile error: 'made-up' is not a key in the merged registry
constraints.index([cols.body], { type: 'made-up', options: {} });

// Compile error (from arktype's TS narrowing): 'tokenizer' isn't in bm25's shape;
// at runtime, validation also fails because the registrant opted into '+': 'reject'
constraints.index([cols.body], { type: 'bm25', options: { tokenizer: 'std' } });

// Runtime error at lowering: missing required key_field
constraints.index([cols.body], { type: 'bm25', options: {} });
```

The rest of this document is the vocabulary, the lifecycle, and the layering rules behind that example.

## What this is solving

Without a central concept of *what index types exist and what their options look like*, three things happen:

- **Authors put any string in the type slot and any object in the options slot** with no feedback until DDL apply time, where Postgres returns an opaque error or — worse — silently accepts an unknown storage parameter that does nothing.
- **Extension authors duplicate type-and-validation work per index type**, and have no shared discipline about how strictness, dialect-neutral naming, and renderer safety interact.
- **There is no extension point for end users** to add their own index types without forking the schema validator.

The registry resolves all three by giving the system one place that knows which `type` values are legal in a contract, what each type's `options` shape is, and how to render the result safely. Once that single source of truth exists, the authoring DSL, the lowering, the migration planner, the schema verifier, and the DDL renderer all consult it instead of each carrying their own lookup.

## The registry primitive

An entry names a `type` literal and carries a validator describing the entry's `options`. It may also name the access method an index of the type is created with, traits that the codec of every column an index of the type covers must carry, and whether an index of the type keeps its columns in an order.

```ts
type IndexTypeEntry<TOptions> = {
  readonly type: string;
  readonly options: StandardSchemaV1<TOptions, unknown>;
  readonly accessMethod?: string;
  readonly columnTraits?: readonly string[];
  readonly ordered?: boolean;
};
```

The contract build checks `columnTraits` through the contract's codec lookup, beside the options, and refuses an index over a column whose codec lacks one with `CONTRACT.INDEX_INVALID`. A column whose codec the contract's codec lookup does not know never reaches this check: the build refuses it earlier, with `CONTRACT.CODEC_DESCRIPTOR_MISSING`. Postgres's `fullText` type requires `textual`, so a full-text index written through the general index API cannot cover a number column.

`ordered: true` says the type's access method keeps the index's columns in an order, so a column of an index of the type may carry a `direction` or a `nulls` placement. A type without it is unordered.

- The contract build refuses, with `CONTRACT.INDEX_INVALID`, an index of an unordered type that has a column with a `direction` or a `nulls` placement, naming the index, the type and the column, because the database would refuse the index.
- An index without `type` is not checked by this rule.
- Of Postgres's types only `btree` sets `ordered`; `hash`, `gin`, `gist`, `spgist`, `brin` and `fullText` do not.
- A `fullText` index with an ordered column is refused earlier, by the target's own full-text check. The index is built over a search document rendered from its weight groups, so a direction or a `nulls` placement on a column would be dropped.
- The Postgres Prisma 7 binding reads the same flag: `sort` in a Prisma 7 schema is refused on an index type that does not set it.

### Access methods and the types a target converts

Most entries are access methods: the `type` literal is what follows `USING`, and introspection reads the same value back from `pg_am.amname`. Such an entry leaves `accessMethod` out, and it defaults to the literal. An entry whose `accessMethod` differs from its literal is a kind of index the target turns into an index of that access method, with a body rendered from the options. Postgres's `fullText` is one: its `accessMethod` is `gin`, and the target's contract-to-schema conversion reads it from the entry and renders the search document from the options. Only the target provides that conversion, so an extension pack's index type must be an access method: when `indexTypeRegistryOf` assembles the registry, it refuses an extension pack's entry whose `accessMethod` differs from its literal, with `CONTRACT.PACK_CONTRIBUTION_INVALID`, and accepts such an entry only from the target. Without the refusal the DDL would name the type literal after `USING`, and Postgres would fail the migration. An extension pack can register such a type once the framework has a hook for the conversion.

Because such a type's body is rendered rather than written by the author, an exact-named (`map:`) index of the type raises the same `PN_EXACT_NAME_BODY_COMPARISON` warning as an expression index, from either authoring surface: `db verify` compares the rendered text with what Postgres prints back.

The rules of `fullText` itself (one to four weight groups, none empty, each column once, text columns only, not unique) are stated once, in `fullTextIndexProblems` beside the entry's declaration, and every check calls it: the options validator, `@@fullTextIndex`, `fullTextIndex`, the `fullTextDocument` helper that builds a query document by hand, and the target's check of a loaded contract, which also requires `columns` to equal the weight groups read flat.

Entries are produced by a small fluent builder. The builder is the only way an entry comes into existence; there is no other constructor:

```ts
defineIndexTypes()
  .add('bm25',  { options: type({ '+': 'reject', key_field: 'string' }) })
  .add('vector', { options: type({ '+': 'reject', m: 'number', ef_construction: 'number' }) });
```

`defineIndexTypes()` returns a value carrying both the runtime entry list and a TypeScript-only phantom map of `type` literal → `options` shape. The same value is what a pack stores on its descriptor; both halves stay in lockstep automatically because both come from the same builder call. Drift between the runtime shape and the TS shape becomes a TypeScript error at the `.add(…)` call site, not a runtime surprise downstream.

Calling `.add(name, …)` twice with the same `name` is a builder-time error naming the duplicate. The builder is immutable — every `.add(…)` returns a new builder — so the resulting registration is safe to share across contracts that attach the same pack.

## How packs and contracts compose

Index-type composition is **per-contract**, not workspace-global. Two contracts in the same workspace that attach different packs see different valid `type` sets. This is intentional: a contract's vocabulary is a function of its own pack list and nothing else.

A pack publishes its registration on its descriptor under a single field (`indexTypes`). The pack stores the value verbatim — there is no copy, no transformation. The contract-definition pipeline reads each pack's `indexTypes`, intersects the per-pack maps at the type level, and builds a fresh per-contract registry at the runtime level:

| Layer    | What composes                                                                                                                                                                                                                                              |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Type** | The contract's authoring DSL accepts `IndexTypes = TargetIndexTypes & PackAIndexTypes & PackBIndexTypes & …`. `constraints.index(cols, { type, options })` discriminates on `type`; `options` narrows to the entry's shape; an unknown `type` is a compile error. |
| **Runtime** | `indexTypeRegistryOf(target, extensions)` builds a fresh registry from the target and the contract's extension packs. The contract build calls it and passes the registry on to the checks that need it, such as `assertStorageSemantics`. It refuses a `type` literal registered twice, naming the type, and an extension pack's entry whose `accessMethod` differs from its type literal, because only the target converts such a type into an index of its access method. Both refusals are `CONTRACT.PACK_CONTRIBUTION_INVALID`. |

No `declare module` augmentation is used. A global module augmentation would mean every contract in the workspace saw every loaded pack's index types — wrong by composition: a contract that didn't attach `paradedb` shouldn't see `bm25`. The per-pack registration value avoids this entirely.

## Where validation runs

The validation seam is the lowering function that turns a `ContractDefinition` (the in-memory IR produced by either authoring chain) into a final `Contract<SqlStorage>`. Both authoring surfaces converge on this seam:

- **TS chain**: `defineContract({…})` → `buildContractFromDsl` → `buildSqlContractFromDefinition`.
- **PSL chain**: `interpretPslDocumentToSqlContract` constructs a `ContractDefinition` from the PSL AST and calls the same lowering. Its pack list is the config's extensions: a SQL target's `defineConfig` hands them to the Prisma schema source as `composedExtensionPackRefs`. A `prismaContract(…)` built by hand and given to the config ready-made must be given them the same way, or it sees only each extension's id and none of its index types.

At the seam, the lowering builds the per-contract registry from the definition's pack list, walks every index in the storage IR, and rejects:

- Unregistered `type` literals.
- `options` that fail the registered validator (missing required keys, wrong types, extra keys *if* the registrant opted into `'+': 'reject'`).
- `options` set without `type`.
- A column with a `direction` or a `nulls` placement on an index whose type does not set `ordered`.

Errors fire at authoring time — at the line that wrote the offending model — not when a downstream consumer loads the emitted `contract.json`.

The lowering asks the validator through the Standard Schema interface (`validator['~standard'].validate(options)`), never by testing the result's class. An extension can be installed with its own copy of arktype, and an error from another copy is not an instance of this copy's `type.errors`, so a class test would let invalid options through. That is also why the registry types the validator as `StandardSchemaV1<TOptions, unknown>` rather than as an arktype `Type`: a `Type` from another version of arktype is not assignable to this version's, and the input type is inferred apart from the output, so a validator that transforms what PSL wrote (a morph, a default, a pipe) still registers. A validator must answer synchronously; one that returns a promise is refused with `CONTRACT.PACK_CONTRIBUTION_INVALID`.

### Index-type validation is authoring-time, not JSON-loading-time

`validateContract` (called by runtime drivers when loading `contract.json`) does **structural and referential** validation only: it checks shape, internal references between named objects, codec default decoding — things that depend only on the loaded JSON. It deliberately does **not** consult an index-type registry, because the registry isn't part of the JSON. The registry is a function of the *packs attached to the contract definition*, which exist at design time and are gone by the time the JSON is loaded.

This split is load-bearing:

- The runtime path stays simple — `validateContract` doesn't need a registry, and a driver loading a contract doesn't need to know about packs.
- A contract that reaches a driver has, by construction, already been validated against its pack-derived registry at the lowering seam.
- A contract authored by a tool that bypasses the lowering will not be checked against any registry — that is the explicit trade-off the layering makes. The expected fix for such a tool is to *use* the lowering, not to teach `validateContract` about packs.

A target may still check its own index types when it loads a contract, because it knows them without a registry. The Postgres target does so for `fullText`: loading a `contract.json` refuses a full-text index that breaks its rules, including one over a column whose codec the target does not know to be `textual`.

The validator that runs at the lowering seam lives in `packages/2-sql-family/1-core/contract/src/index-type-validation.ts`, separate from the JSON-internal-consistency validators in `validators.ts`. The file boundary signals the layering.

## Strictness is a registrant choice

`arktype` is loose-by-default: an `options` object with extra keys passes validation unless the validator explicitly rejects them. The framework does not impose a strictness policy on top.

A registrant opts into strict-key rejection by including `'+': 'reject'` in their option shape (as `bm25` does in the grounding example). The recommendation is to do so: an entry's option shape is a contract between the registrant and the renderer, and an unrecognised key is far more likely to be a typo than a genuine extension point. Silently dropping it at validate time would mask it from authors and produce surprising DDL.

The choice belongs to the registrant because the registrant is the one who knows whether their option set is closed (everything that's accepted is enumerated) or genuinely open (e.g. forward-compat with new method-specific knobs).

## Rendering: framework-owned, single path

The Postgres adapter's `createIndex` reads `type` and `options` directly from the validated IR and renders:

```sql
CREATE INDEX <name> ON <table> USING <type> (<columns>) WITH (<key> = <literal>, …)
```

There is **no per-entry rendering hook**. A single universal renderer formats `options` as `key = literal, …`, using the adapter's existing scalar quoting and escaping helpers for strings, numbers, and booleans. `null` and `NaN` are rejected at the renderer.

The renderer receives `type` and `options` from the target's schema node for the index, not from the contract entry directly. For every access method the two are the same. A target may also register an index type that is not an access method, whose `options` are the index's definition rather than storage parameters. The Postgres target's `fullText` type is one: its options are `{ weightGroups, language }`, the weight groups of a full-text search document as column names and its text-search configuration, validated with `'+': 'reject'`. The target's contract-to-schema conversion turns such an index into the node the renderer reads: for `fullText`, an index of its entry's access method, `gin`, whose element list is the search document rendered from the definition, with no storage options. The renderer itself is unchanged, and the conversion is not a per-entry rendering hook: the entry carries no rendering function, the definition is turned into SQL by target code with the target's own quoting, and the conversion runs once for the schema node that migrations, verification and DDL all read.

Two consequences are worth naming:

- **The universal renderer is sufficient because the options it renders are scalars.** Every access method's options are storage parameters with scalar values; the structured options of a type such as `fullText` are consumed by the target's conversion and never reach `WITH (…)`.
- **SQL-injection risk is bounded to framework-owned helpers.** An extension author cannot accidentally introduce an unsafe rendering path; the only path that produces SQL string fragments from extension data is the one the framework controls and tests.

## Index identity and migration semantics

The schema differ pairs indexes by their full physical name (name-identified — see the index extension noted in [ADR 234](ADR%20234%20-%20Content-addressed%20wire%20names%20for%20Postgres-normalized%20objects.md); at this ADR's writing the pairing key was the column tuple). What is compared is the schema node the target builds from the contract index, not the contract index itself. For an access method the two carry the same `type` and `options`; a `fullText` index's node is a `gin` index over its rendered search document, with no options, and it compares with the live index as that. A paired index's `unique`, `columns` (or expression), `type`, and `options` are then compared as attributes, and so are its operator classes, by the rule in [ADR 243](ADR%20243%20-%20Name-identified%20indexes%20and%20exact-name%20adoption.md#equivalence-matrix): a node whose `type` differs from the live database's index — or whose `options` differ — is a real mismatch and is reported as one. Option comparison is *loose* for scalar values (string-coerced both sides) to absorb the fact that `pg_class.reloptions` stores values as text regardless of the original literal type, so a contract `fillfactor: 70` matches a Postgres `'70'`. Array and object values are compared as JSON, so `fullText` weight groups `[[title, body]]` and `[[title], [body]]` stay different.

The contract build's duplicate-index pass ([ADR 161](ADR%20161%20-%20Explicit%20foreign%20key%20constraint%20and%20index%20configuration.md#a-foreign-key-names-its-backing-index)) uses the same comparison the planner does, over the contract index as written. Two `fullText` indexes are identical only when their weight groups and language match. A `fullText` index is never identical to a plain index on the same columns, so it never stands in for a foreign key's backing index. A relation cannot name one either: the build refuses `index: "<name>"` naming an index whose type the target converts (its `accessMethod` differs from its literal), because its `columns` are not the index's key and it does not serve the foreign key's lookups, and the Postgres target refuses a loaded contract whose foreign key names a `fullText` index. Nor is it identical to a hand-written `gin` expression index that renders the same SQL: the pass compares what the contract states, not the rendered body.

Any change to `columns`, `type`, or `options` is rendered by the migration planner as `DROP INDEX` followed by `CREATE INDEX`. Postgres has no `ALTER INDEX … SET METHOD` for changing the index method, and option changes are inconsistent across `WITH` keys, so `ALTER` is the wrong primitive for these fields uniformly. The DROP+CREATE shape is a property of how Postgres handles index method and storage-parameter changes, not a choice this design imposes.

Postgres introspection populates `SqlIndexIR.type` from `pg_am.amname` and `SqlIndexIR.options` from `pg_class.reloptions`, with one asymmetry: when `pg_am.amname` is `'btree'` (the Postgres default), the introspected `type` is dropped to `undefined`. Without that, a contract index without an explicit `type` would never match a default-method index in the live database, and every plan against an unchanged DB would force DROP+CREATE.

## Authoring surfaces: TS and PSL

Both surfaces reach the same lowering and therefore the same registry. They differ in what they accept syntactically:

- **TS authoring** is unconstrained by the validator's expressiveness. `arktype` validators can describe any leaf type, so TS callers can write `options: { fastupdate: false }` against a hypothetical `gin` registration that accepts boolean leaves.
- **PSL grammar** carries `options` as an object literal whose values are string leaves. PSL authors can write `options: { key_field: "id" }`, but `options: { fastupdate: false }` does not parse — the diagnostic explicitly says so and points at the TS surface for non-string options. This is a property of the PSL grammar, not the registry.

Postgres's `fullText` is written with `@@fullTextIndex` in PSL and `fullTextIndex` in TypeScript, which take model fields and resolve them to storage columns. The general TypeScript index API also accepts `type: 'fullText'`, but its options name storage columns, so it needs `options` written as a function of the resolved columns; `@@index(type: "fullText")` in PSL cannot write its nested options at all.

A contract authored half-and-half (some models in PSL, some in TS, against the same pack list) is consistent because both surfaces flow through the same `assertStorageSemantics` call.

## Consequences

### Positive

- **Adding an access method is a single declaration.** A pack writes one `defineIndexTypes()….add(…)` call and stores the value on its descriptor. Authoring narrowing, runtime validation, and DDL rendering all light up without touching framework code. Only a target can register a type whose access method is not its literal, because the type needs the target's conversion (see [Access methods and the types a target converts](#access-methods-and-the-types-a-target-converts)).
- **Errors fire at the call site.** Unknown types and bad option shapes are compile errors at the line that wrote them, or runtime errors at the lowering with the model name attached. Neither manifests as surprise DDL.
- **The IR vocabulary is dialect-neutral.** `type` and `options` are free of Postgres-specific keywords (`USING`, `WITH`). A contract is portable across SQL adapters even though only the Postgres renderer exists.
- **Composition is per-contract.** Two contracts that attach different packs see different valid `type` sets. The vocabulary follows the pack list; nothing leaks across contracts.

### Negative

- **The renderer is Postgres-shaped.** Other SQL adapters that want to read `type`/`options` need their own rendering path. The IR vocabulary is neutral; the rendering is per-adapter by design, but the cost of a new adapter going through these fields is real.
- **PSL accepts only string-leaf options.** Until the PSL grammar is extended for non-string leaves, registrants whose options shape needs booleans or numbers must document that PSL authoring is not supported and direct authors at the TS surface. A registrant whose options are numbers can avoid this by also accepting a number written as a digit string, so PSL can write it: pgvector's `hnsw` and `ivfflat` do this. The name hash and the verifier's option comparison treat `16` and `"16"` alike.
- **Tools that bypass the lowering bypass the registry check.** A tool that produces `contract.json` directly — without going through `defineContract` or PSL interpretation — does not get index-type validation. This is consistent with the layering (the registry isn't part of the JSON), but it is a real limit on JSON-as-an-API-surface.

## Non-goals

- **`ALTER INDEX` rendering paths for `type`/`options` changes.** Always `DROP` + `CREATE`. Postgres has no clean `ALTER` primitive for index method or for the heterogeneous space of `WITH` keys.
- **Per-column index options.** `options` is a single record on the index node, not per-column. Per-column operator classes (e.g. for `gist` and `gin`) live in their own design space, not in `options`. See [the amendment](#amendment-december-24-2026--operator-classes-are-a-record-beside-the-columns).
- **Capability gating per index type.** Capabilities are what a contract requires of its database and its connection. The registry is the *design-time* vocabulary — it answers "can this contract name `bm25`?", not "does the database have ParadeDB installed?". The latter surfaces as a Postgres DDL error at apply time, which is the correct boundary.
- **Built-in registry entries seeded by the framework.** The registry is open by design; there is no fixed list of "official" types. Default-method (B-tree) indexes are expressed by *omitting* `type` entirely, which is consistent with the introspection rule that drops `'btree'` to `undefined`.

## Amendment (December 24, 2026) — operator classes are a record beside the columns

This record used to say that an operator class would attach to the column reference. Instead, the index carries its classes, keyed by column name:

```json
{ "columns": ["tags"], "opclasses": { "tags": "jsonb_path_ops" } }
```

- Every key is a column of the index, by its name in the database. The record is absent when no column states a class. An expression index has none, because its expression names the class.
- Keying by name loses nothing only because a contract refuses an index that lists a column twice. PostgreSQL accepts `(a, a text_pattern_ops)`, which this record cannot hold, so whoever relaxes that check has to change this shape first.
- A value stays a string for the whole major version. Parameters of a class would come as another record beside this one.

**Rejected: the class on the column,** `{ "name": "tags", "opclass": "jsonb_path_ops" }`. In `8.0`, every column written as an object has a direction or a nulls placement. Code that relies on that would stop compiling, which [the versioning policy](../../oss/versioning.md#what-stays-compatible) rules out within a major, or would misread the column as an ordered one.

Rails also keys operator classes by column name. SQLAlchemy keys them by the mapped column key or an expression's label, which can differ from the database's name, and Django's `opclasses` is a list by position.

This is the stored shape. It does not decide how Prisma 8's schema will write a class; the plan is a per-column form, like `sort()`. So far only the Prisma 7 contract source writes `opclasses` ([ADR 252](ADR%20252%20-%20An%20earlier%20Prisma%20version's%20schema%20is%20a%20contract%20source.md)).

## Alternatives considered

### Per-entry rendering hooks

Let each registered entry carry a function that turns its `options` into a SQL fragment. Rejected on uniformity and security grounds. The framework already exposes safe scalar quoting helpers; an extension authoring its own renderer would either duplicate them or, worse, build SQL by string concatenation. The universal renderer is sufficient because the options it renders are storage parameters with scalar values. An index type whose options are a definition, such as Postgres's `fullText`, is turned into an index element list by its target's contract-to-schema conversion, which is target code with the target's own quoting, not a function an entry carries.

### `declare module` augmentation for index types

A common TypeScript pattern: each pack augments a global type to add its entries. Rejected because it does not compose with per-contract pack lists — every contract in the workspace would see the union of all packs ever loaded, not just its own. Storing the registration on the pack value keeps the merged set scoped to each contract's `defineContract` call.

### Capability gating per index type

The capability system ([ADR 335](ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md)) records what a contract requires of its database and connection. It is not the right vocabulary for a *design-time* decision about whether a contract can name a given `type` value. A registered entry asserts a vocabulary, not a runtime property. If the database lacks the underlying server-side extension, Postgres surfaces that as a DDL error at apply time — the correct layer for a runtime failure.

### Closed-set identifier syntax in PSL (`type: BTree`)

Prisma's stable PSL uses identifier values for `@@index(type:)`. Rejected because the registry is open-ended by design: extension packs contribute new types, and a closed-set grammar would either need to be regenerated per workspace or fall through to a string-typed argument anyway. PSL accepts a string-quoted `type` value, validated downstream against the merged registry exactly the same way the TS surface is.

## References

- [ADR 335 — A contract lists the capabilities it requires](ADR%20335%20-%20A%20contract%20lists%20the%20capabilities%20it%20requires.md). The orthogonal mechanism that index types are *not*: capabilities are what a contract requires of the database and connection, the registry describes the design-time vocabulary.
- [ADR 161 — Explicit foreign key constraint and index configuration](ADR%20161%20-%20Explicit%20foreign%20key%20constraint%20and%20index%20configuration.md). Neighbouring decision in the index/constraint area; same model of explicit, contract-visible configuration with per-node fields.
