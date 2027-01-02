---
type: ADR
title: "Declarative attribute specifications: composable argument combinators with typed inference"
description: "Which arguments an attribute of the Prisma schema language takes is declared once, as an `AttributeSpec` built from shared combinators and never parsed by hand. A family defines an argument type of its own for something that only it has. The type of the result follows from it. Values of a data type are read with `dataTypeValue`, and names, flags and references by their shape. Lists and objects are native literals; only Mongo's index filter is JSON in a string."
x-belongs-to: "/design/subjects/data-contract/prisma-schema-language.md"
---

# ADR 231 — Declarative attribute specifications: composable argument combinators with typed inference

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Prisma schema language](../../design/subjects/data-contract/prisma-schema-language.md). <!-- recall -->

**Status:** Accepted. Amended 2026-09-22: top-level extension-block member values are declared through this same combinator kit via block specs (`structBlock` / `mapBlock`), and the shared `jsonValue()` rule reads native JSON-compatible literals from the AST — see [ADR 262 — Block specs bind top-level block values](ADR%20262%20-%20Block%20specs%20bind%20top-level%20block%20values.md). Central spec discovery and language-server consumption, listed below as follow-up, are delivered by [ADR 249 — Central attribute-spec registry](ADR%20249%20-%20Central%20attribute-spec%20registry.md). Amended 2026-09-30: `dataTypeValue` types the arguments that take raw SQL (`@@index(where:)`, `@@index(expression:)`, `@@fullTextIndex(where:)`, `@@check(expression:)` and a policy's `using` and `withCheck`) — see [ADR 268 — Raw SQL is a value of the data type `sql/expression`](ADR%20268%20-%20Raw%20SQL%20is%20a%20value%20of%20the%20data%20type%20sql-expression.md). Amended 2026-10-20: a type-constructor argument that is a value, such as the length in `VarChar(255)`, is a database value, read by the same function as `dataTypeValue` — see ADR 254. Amended 2026-10-22: in both families an enum member is read with `enumMemberValue()` and a `@@base` value with `writtenScalar(str())`, and both are read into their codec by the cast rule — see the section "Enum members and discriminator values" of [ADR 254](ADR%20254%20-%20Data%20types%20and%20casts.md#enum-members-and-discriminator-values). Amended 2027-01-02: a family may define an argument type of its own — see [Argument types of a family](#argument-types-of-a-family).
Amended by [ADR 275](ADR%20275%20-%20Client%20generators%20are%20field%20attributes%2C%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md): `@default` offers only the functions that lower to a database default, and `@onCreate(fn())` and `@onUpdate(fn())` are specs whose `funcCall` arms are the generator functions bound to the field's codec.
**Date:** 2026-06-29
**Accepted:** 2026-08-27

---

## At a glance

A PSL attribute carries positional and named arguments whose grammar must be validated before the family interpreter can lower them into a contract. That grammar is declared once as an `AttributeSpec`:

```ts
const sqlRelation = fieldAttribute('relation', {
  documentation: 'Defines a relation and its foreign-key fields.',
  positional: [{ key: 'name', type: optional(str()), documentation: 'The relation name used to pair both sides.' }],
  named: {
    name: { type: optional(str()), documentation: 'The relation name, supplied by name instead of position.' },
    fields: { type: optional(list(fieldRef(), { allowEmpty: false })), documentation: 'The ordered local foreign-key fields.' },
    references: { type: optional(list(referencedFieldRef(), { allowEmpty: false })), documentation: 'The corresponding fields on the referenced model.' },
    map: { type: optional(str()), documentation: 'The database foreign-key constraint name.' },
    onDelete: {
      documentation: 'The referential action when the referenced row is deleted.',
      type: optional(
        oneOf(
          identifier('NoAction'),
          identifier('Restrict'),
          identifier('Cascade'),
          identifier('SetNull'),
          identifier('SetDefault'),
        ),
      ),
    },
  },
  refine: relationInvariants,
});
```

`interpretAttribute(node, sqlRelation, ctx)` parses the attribute's existing `ExpressionAst` nodes and returns either a value whose shape is inferred from the spec or structured diagnostics. The interpreter consumes the inferred value without maintaining a second argument-shape interface.

The same declarative shape is intended to become the source for language-tooling features. That second consumer is follow-up work: the accepted implementation establishes interpreter-owned specs and the typed parsing substrate, but does not yet provide central registration or a fully traversable combinator graph for the language server.

---

## Decision

Field- and model-level PSL attributes are described by family-owned declarative `AttributeSpec` values composed from a shared kit of argument combinators in `psl-parser`, and from argument types a family defines itself for what only it has. A shared `interpretAttribute` engine binds positional and named arguments, invokes each combinator against the parser's existing AST, applies optional defaults and cross-argument refinement, and returns a spec-derived output value or diagnostics.

The SQL and Mongo family interpreters are the first consumers. They define their built-in specs locally and pass them explicitly to `interpretAttribute`; contributed SQL model attributes may provide their own specs through the existing contribution mechanism. A central registry for all built-in specs and language-server consumption are not part of this implementation.

The kit consumes `ExpressionAst` directly. No intermediate argument representation is introduced, and no combinator reparses flattened source text except `json()`, the deliberate quoted-JSON-object exception.

Attributes are a PSL authoring concern, so the kit is in `psl-parser` rather than framework core. Field, model, and block attributes are all constructed through it. A block descriptor declares which attributes its block accepts. Symbol-table construction collects declarations without interpreting blocks; consumers then bind references and interpret block values and attributes against the complete snapshot, as described in ADR 262.

---

## Design principles

1. **The spec is the argument grammar.** A migrated attribute has one declarative description of its accepted positional and named arguments. Hand-written parsing for the same shape is removed.
2. **The spec derives the output type.** Constructors compute the output object from their positional and named parameters, and `InferAttr<S>` extracts it. Validation and the interpreter-facing type therefore evolve together.
3. **Compose instead of adding domain-specific leaves.** Native collections, alternatives, references, pinned literals, and typed function calls compose richer grammars such as defaults and Mongo index elements.
4. **Use native PSL literals for known structure.** Lists and records use `[…]` and `{…}`. A quoted string survives only for an arbitrary JSON object that the framework deliberately treats as opaque.
5. **Keep leaf parsing diagnostic-pure.** Every combinator returns a `Result`; it does not mutate a shared diagnostic sink. `oneOf` can therefore discard failed branches safely.
6. **Keep semantics at the right level.** A rule spanning arguments of one attribute belongs in `refine`. A rule spanning several attributes or entities remains in family-level semantic aggregation.
7. **Preserve future inspectability without claiming it already exists.** Specs expose their top-level argument structure and combinator kinds. Language tooling will require child combinators, function signatures, and reference metadata to become fully traversable.

---

## Core types

An argument combinator parses one `ExpressionAst` into `T`:

```ts
interface ArgType<T, Ctx extends AttributeCtx> {
  readonly kind: string;
  readonly label: string;
  readonly _out?: T;
  readonly parse: (arg: ExpressionAst, ctx: Ctx) => Result<T, readonly PslDiagnostic[]>;
}
```

A combinator declares what it reads. The contexts nest by what the site being parsed actually has, so a spec cannot demand facts its level never carries.

```ts
interface AttributeCtx {
  readonly sources: PslSources;
  readonly symbols: SymbolTable;
  readonly binder: Binder;
}

interface ModelAttributeCtx extends AttributeCtx {
  readonly selfModel: ModelSymbol;
}

interface FieldAttributeCtx extends ModelAttributeCtx {
  readonly field: FieldSymbol;
}
```

A block has no model, so a block attribute is parsed without a model context. A combinator is usable at any level that carries the facts it declares, and rejected where those facts do not exist. Checked references read committed resolutions through `ctx.binder.symbolForNode`, rather than deriving scope from expression ancestry. The binder must use the same symbol table, sources, and registries as interpretation. It owns unresolved-reference diagnostics; combinators own expression-shape and entity-selector diagnostics and fail without additional diagnostics for absent or unresolved bindings.

A spec fixes the attribute level and name, declares its arguments, and may refine the parsed result:

```ts
interface Param<T, Ctx extends AttributeCtx> {
  readonly type: ArgType<T, Ctx>;
  readonly documentation: string;
}

interface PositionalParam<T, Ctx extends AttributeCtx> extends Param<T, Ctx> {
  readonly key: string;
}

interface AttributeSpec<Out, Ctx extends AttributeCtx> {
  readonly documentation: string;
  readonly level: 'field' | 'model' | 'block';
  readonly name: string;
  readonly positional: readonly PositionalParam<unknown, Ctx>[];
  readonly named: Readonly<Record<string, Param<unknown, Ctx>>>;
  readonly refine?: (parsed: Out, ctx: Ctx, attributeNode: AstNode) => readonly PslDiagnostic[];
}
```

Each constructor fixes the context its level carries and infers `AttributeOut<Pos, Named>` when constructing a spec. `InferAttr<S>` extracts that `Out` type. Parameter declarations carry required Markdown `documentation` alongside their reusable `type`. Attribute configurations and returned specs require documentation too. Optionality stays on the argument type: use `{ type: optional(type, defaultValue), documentation }` for a named parameter, or add `key` for a positional parameter. The engine inspects the wrapped type when finalizing absent arguments, and documentation never enters the parsed output.

Positionals are fixed slots with an output key. Variadic positionals are not supported. Positional and named parameters may intentionally share a key, which supports the relation-name alias while allowing the engine to diagnose conflicting duplicate values.

---

## The combinator kit

An attribute argument is one of two kinds, and the kit has a set of combinators for each.

- **A database value** is a value of a data type ([ADR 254](ADR%20254%20-%20Data%20types%20and%20casts.md)): a value a column holds, such as the value of `@default(...)`, an expression the database evaluates, such as the raw SQL of `@@index(where:)`, a type-constructor argument, such as the `pg/int4` length in `VarChar(255)`, or a client generator's argument, such as the `8` in `nanoid(8)`, a value of the target's integer type followed by the function's own check. Its question is not "is this a string" but "which data type is this value, and does the receiving type take it", and the answer is the cast rule. `dataTypeValue(T)` reads a database value.
- **Grammar** is everything else: a name (`@@map("users")`), a flag (`unique: true`), a keyword (`onDelete: Cascade`), a reference (`fields: [a, b]`), an index weight, and lists and records of these. Grammar is typed by its shape. A name reaches the database in DDL, but it is not a value of any data type, so the cast rule has nothing to say about it.

| Kind | Combinators |
| --- | --- |
| Grammar | `str`, `num`, `int`, `bool`, `identifier`, `fieldRef`, `referencedFieldRef`, `entityRef`, `list`, `record`, `oneOf`, `funcCall`, `json` |
| Database value | `dataTypeValue`; and the grammar-shaped readers `numLiteral`, `taggedLiteral` and `jsonValue`, which read a database value's syntax for the positions listed next and leave the type check to their interpreter |

A table name is never `pg/text`, and asking which type casts into it would tie the family's grammar to a target's type registry; a column default is never "a string", because `"8"` and `8` are different values with different types. The two sets of combinators keep the two questions apart. Four database positions are still read through grammar-shaped readers, each for a reason: `@default`, because its receiving type comes from the column and the spec factory does not know it (see [SQL defaults](#sql-defaults)); a `@@base` value (`writtenScalar(str())`), in both families, for the same reason, which the interpreter then reads into the discriminator field's codec by the cast rule; an enum member's value (`enumMemberValue()`), in both families, because the receiving type is the enum codec's, which the spec factory does not know, and the member is then read into that codec by the cast rule; and Mongo's partial index filter (`json()`), because the Mongo family registers no data type for a filter expression.

### Scalars and pinned literals

- `str()` parses any string literal; `str(value)` matches one exact string and preserves its literal type.
- `num()` parses any number literal as a JavaScript number; `num(value)` matches one exact number and preserves its literal type.
- `numLiteral()` parses any number literal and keeps its source text, for consumers that must not round it through a JavaScript number.
- `int({ min, max })` parses an integer with optional inclusive bounds.
- `bool()` parses a boolean literal.
- `identifier()` accepts any bare identifier and returns its name as a string.
- `identifier(name)` matches one exact bare identifier and preserves its literal type.

There is no enum-specific combinator. A fixed vocabulary is a `oneOf` over pinned matchers, making the source spelling explicit:

```ts
oneOf(
  num(1),
  num(-1),
  str('text'),
  str('2dsphere'),
  str('2d'),
  str('hashed'),
)
```

These leaves perform direct AST checks. They do not wrap arktype schemas.

### References

`fieldRef()` parses a field-name identifier and validates it against the declaring model, so it is available to model and field attributes alike. `referencedFieldRef()` validates against the relation target, which only a field can resolve; cross-space references may defer the existence check when no referenced model is locally available. Both return the authored field name as a string.

`entityRef(expected)` checks that the referenced declaration exists and has the expected kind: `{ kind: 'model' }`, `{ kind: 'compositeType' }`, `{ kind: 'namedType' }`, or `{ kind: 'block', keyword }`. It returns the selected declaration plus its lexical namespace (undefined at top level). Resolution prefers the containing namespace's declaration, then top level, never a sibling namespace; forward references are allowed, and missing or wrong-kind targets produce source-anchored expression diagnostics.

```ts
const baseSpec = modelAttribute('base', {
  documentation: 'Declares the base model.',
  positional: [
    { key: 'base', type: entityRef({ kind: 'model' }), documentation: 'The model to inherit from.' },
  ],
});
```

`oneOf(entityRef(expected), identifier())` prefers a checked identity and otherwise returns an unchecked name, without leaking failed-alternative diagnostics.

The kit has no combinator for a path into a document, because only MongoDB has such paths: the Mongo family defines that argument type itself. It has none for a reference to a codec either.

### Argument types of a family

A family defines an argument type of its own, by the `ArgType` interface, for something that only this family has. It stays in the family's package, and the kit doesn't change for it. It reads the parser's AST and reports diagnostics as a combinator of the kit does, so the engine, `oneOf` and `funcCall` take it like any other. Its `kind` is one that the framework has, and the binder and the editor treat it as that kind: `indexFieldRef` has the kind `fieldRef`, so they complete and check a field name there. A family can't add a kind.

- **MongoDB:** `indexFieldRef` and `wildcardScope` read a path into an embedded document, such as `address.city` in `@@index([address.city])`. They extend `fieldRef` and `identifier`.
- **SQL:** `nullLiteral` reads a written `null` as a default or a list element, and keeps its place in the schema. Its kind is `null`.

Something that more than one family needs belongs in the kit.

### Native collections

`list(of, { allowEmpty: false, unique: true })` parses a native array literal, applies the element combinator to every item, and may enforce non-emptiness and uniqueness.

`record(of)` parses a native object literal into `Record<string, T>`, rejects duplicate keys, and applies `of` to each value. Keys are strings; the kit does not currently provide a generic `map(key, value)` combinator.

Mongo text-index weights demonstrate the shipped record shape:

```ts
record(int({ min: 1, max: 99_999 }))
```

### Quoted JSON object

`json()` accepts a quoted JSON string only when it decodes to a non-null, non-array object. It returns `Record<string, unknown>`.

This is intentionally narrower than an arbitrary JSON value. Its shipped use is Mongo's partial index filter, whose nested document is passed through rather than interpreted as a typed PSL record.

### Tagged literals and JSON values

`taggedLiteral(tags, { documentation })` reads a tagged literal (`` tag`...` ``, `tag"..."` or `tag'...'`) and returns its tag, its canonicalization and its span. It accepts any tag; `tags` and `documentation` describe the registered tags for completion. `@default` uses it, wrapped in `writtenScalar`, for its tagged-literal arms, and lowering reads the tag through the stack's authoring entries ([ADR 129](ADR%20129%20-%20Template-Tagged%20Literals%20for%20Extensions.md)).

`jsonValue()` reads a native JSON-compatible literal (a string, a finite number, a boolean, `null`, a list or a record of such values) and returns it as JSON. Block specs use it for members whose value is arbitrary JSON ([ADR 262](ADR%20262%20-%20Block%20specs%20bind%20top-level%20block%20values.md)).

### Values of a data type

`dataTypeValue(dataType, support)` takes a value of one data type ([ADR 254](ADR%20254%20-%20Data%20types%20and%20casts.md)). It applies the ADR 254 cast rule while parsing: it reads the written literal (a quoted string, a number, a boolean or a tagged literal) into a typed value through the stack's authoring entries, and admits it when that type is `dataType` or a type `dataType` casts from. It returns the canonical value with the type id and the span, so the interpreter stores it without a check of its own. It reports every refusal at the written value, with the general codes: `PSL_INVALID_ATTRIBUTE_SYNTAX` for an expression that is not a literal; `PSL_TAGGED_LITERAL_NUL` and `PSL_TAGGED_LITERAL_TOO_LARGE` for a tagged literal it cannot canonicalize; and `PSL_UNKNOWN_LITERAL_TAG`, `PSL_VALUE_TYPE_INCOMPATIBLE` and `PSL_INVALID_LITERAL` from the cast rule, worded by the framework's `describeRefusal`. A refusal starts with what to write, as in `Expected a number`; it names the receiving type and the value's type only when a value of an admitted form is still refused, as in `Expected a number that pg/int4 can hold; got pg/int8`. A quoted string refused by a type that has a tag also gets the literal to write, as in ``Expected sql`...`; write sql`now()` ``, when that literal reads back as the same text and the receiving type takes it. The label of a type with a tag is its tag, as in ``sql`...` ``; the label of a type without one is the forms it admits, as in `a number`. `support` is the spec context's `dataTypes` ([ADR 249](ADR%20249%20-%20Central%20attribute-spec%20registry.md)). An optional third argument, `{ suggestions, label }`, lists values the language server offers at the position and replaces the default label shown in hover and signature help, as in `uuid((4 | 7)?)`. `refineArg(arm, refine)` adds a check after the value is read, such as a generator's limit, keeping the argument type's details; unlike `mapArg`, its check can refuse.

The body of `dataTypeValue` is `readExpressionAs(support, dataType, expression)`, and a type constructor's value arguments use the same function ([ADR 254](ADR%20254%20-%20Data%20types%20and%20casts.md), amendment 2026-10-20), so `VarChar(3000000000)` is refused with the same message as `nanoid(3000000000)`: `Expected a number that pg/int4 can hold; got pg/int8`.

Building the argument never throws, because the language server builds every spec, including on stacks that lack the type. Parsing throws an internal error when the stack does not register `dataType`, or registers it with no written form: a spec that names a type its stack lacks, or one nothing writes, is a pack bug. The argument carries `tags` and `documentation` for completion.

`dataTypeValue` is used as a named attribute argument, such as `@@index(where:)`, as a block parameter, such as a policy's `using`, or as a parameter in a `funcCall` signature. It is never a bare arm of `oneOf`, whose aggregate diagnostic would hide the message that says how to write the value; `oneOf` throws an `InvariantError` when given one. The places that take raw SQL receive `sql/expression` through it, so only a `sql` literal is admitted there ([ADR 268 — Raw SQL is a value of the data type `sql/expression`](ADR%20268%20-%20Raw%20SQL%20is%20a%20value%20of%20the%20data%20type%20sql-expression.md)). It is not a replacement for `str()`, `num()` or `bool()`, and a position whose value is not of a data type keeps those.

`writtenScalar(arm)` wraps a literal arm and yields the literal as a written scalar with its span; `writtenList(of)` does the same for a list of them. They are the reading step that `dataTypeValue` performs before it casts, for a position whose receiving type is known only at lowering, such as `@default`, which receives the column's type. They leave a tagged literal that cannot be canonicalized for lowering to report, because a parse failure inside `oneOf` would be replaced by `Expected one of: …`. Both are built on `mapArg(arm, map)`, which passes the value an arm parses through `map` and keeps the arm's `kind` and metadata, which describe the syntax it accepts, for tooling. An arm that needs a different output from the same syntax, such as the `@default` function-call and enum-member arms, uses `mapArg` too.

### Alternatives

`oneOf(first, ...rest)` tries its alternatives in order and returns the first success. If every alternative fails, it discards the branch diagnostics and emits one aggregate `Expected one of: …` diagnostic assembled from the alternatives' labels. An alternative may claim an argument whose shape is its own (`ArgType.claims`). When exactly one alternative claims the argument, `oneOf` returns that alternative's result, success or failure, so its diagnostics about the argument are kept. `oneOf` knows nothing about which combinators claim; each combinator decides for its own shape. `funcCall` claims a call to its name whose callee is a plain identifier: the author named the function, so `@onCreate(nanoid("8"))` reports what is wrong with `"8"`, not the list of every default form.

This trade-off keeps the leaf contract small and allows backtracking, at the cost of less specific diagnostics for malformed input that resembles one particular branch.

### Typed function calls

`funcCall(name, signature, { label })` matches one unqualified function name and parses its positional and named arguments through the same parameter-binding engine used by attributes. `label` is the phrase its binding diagnostics use; default functions use `Default function "<name>"` and generator functions `Generator function "<name>"`, where attributes say `Attribute "<name>"`:

```ts
interface FuncCallSig {
  readonly documentation: string;
  readonly positional?: readonly PositionalParam<unknown, AttributeCtx>[];
  readonly named?: Readonly<Record<string, Param<unknown, AttributeCtx>>>;
}

interface TypedFuncCall {
  readonly fn: string;
  readonly span: PslSpan;
  readonly args: Readonly<Record<string, unknown>>;
}
```

Every function signature requires Markdown documentation, including zero-argument functions. Function parameter declarations carry their own documentation, independent of reusable argument types. Function arguments may use any combinator, including nested `funcCall` values. Namespaced names are rejected at the function-call boundary. A `funcCall` claims a call to its name (see Alternatives), so inside `oneOf` its argument diagnostics are reported instead of the alternatives list.

The result is typed as a normalized function-call envelope, not as a name-literal-discriminated or signature-derived object. `funcCallFrom` and an unpinned raw function-call combinator are not part of the design.

---

## Dynamic specifications

A spec may be assembled from context known by the owning family before interpretation. This preserves a declarative grammar while allowing the accepted alternatives to reflect registries, enum members, or model fields.

### SQL defaults

SQL constructs `@default` specs per field. Scalar fields accept flexible string, number, and boolean literals plus one arm for every active default-function registry entry, built by `defaultFunctionCall(name, entry, dataTypes)`. List fields accept a list of those scalar literals plus the registry calls. Enum fields use one pinned `identifier(member)` arm per enum member.

A registry entry's signature is either a `FuncCallSig` or a function from the stack's data types to one, because a component writes its registry before a stack exists and an argument that is a `dataTypeValue` needs the stack's types. Generator functions' signatures ([ADR 275](ADR%20275%20-%20Client%20generators%20are%20field%20attributes%2C%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md)) take the same two forms, built with `generatorFunctionCall`. `defaultFunctionCall` builds the arm from either form:

```ts
const functionArms = registryEntries.map(([name, entry]) =>
  defaultFunctionCall(name, entry, dataTypes),
);

const scalarDefault = oneOf(str(), numLiteral(), bool(), ...functionArms);
const enumDefault = oneOf(...enumMembers.map(identifier));
```

The number arm is `numLiteral()`, not `num()`. `num()` yields a JavaScript number, which rounds a literal past the safe integer range and drops trailing zeros; `numLiteral()` yields the literal's source text, so a `Decimal` or `BigInt` default keeps every digit as written. What to do with that text is the lowering concern below: the plain number goes to a codec that reads one, and the decimal text to a codec that does not.

`@default` reads a database value, but through the grammar combinators above, and applies the cast rule in lowering, because its receiving type comes from the column and the spec factory does not know it. A position whose receiving type is fixed uses `dataTypeValue` instead. Once the field spec context carries the column's resolved type, `@default` can become `dataTypeValue(columnType)` and the lowering check goes; that is follow-up work. A `matchingScalarLiteral` combinator is not implemented.

### Mongo index elements

Mongo composes the elements of an index from the kit and its own argument types for a path:

```ts
const indexFieldElement = oneOf(
  indexFieldRef(),
  funcCall('wildcard', {
    documentation: 'Indexes document fields using a MongoDB wildcard index.',
    positional: [{ key: 'scope', type: optional(wildcardScope()), documentation: 'The field path to index recursively. Omit to index all document fields.' }],
  }),
  funcCall('sort', {
    documentation: 'Selects an index field with an explicit sort direction.',
    positional: [
      { key: 'field', type: indexFieldRef(), documentation: 'The field to index.' },
      { key: 'direction', type: oneOf(identifier('Asc'), identifier('Desc')), documentation: 'The index order for this field: `Asc` or `Desc`.' },
    ],
  }),
);
```

This covers a field, a path into an embedded document, a sorted field and a wildcard without a dedicated combinator for `sort(...)` or `wildcard(...)`.

---

## Cross-argument refinement

`refine(parsed, ctx, attributeNode)` runs after every argument has parsed successfully. It handles rules that no single argument can express and may anchor diagnostics to the complete attribute node.

Examples include relation arguments that must appear together and SQL or Mongo index constraints involving several options. Rules spanning multiple attributes, such as allowing at most one Mongo text index per collection, remain in the model-level semantic aggregation above individual attribute interpretation.

---

## Surface policy: native literals with one text exception

Known structured shapes use native PSL literals so the parser owns their structure and spans:

```prisma
@@index([wildcard()], include: ["metadata", "nested.path"])
@@textIndex([title, body], weights: { title: 10, body: 5 })
```

A Mongo partial-filter expression remains quoted JSON:

```prisma
@@index([status], filter: "{\"status\": {\"$ne\": \"archived\"}}")
```

The distinction is semantic: projections and weights have a known grammar the spec can describe, while the filter is an arbitrary nested Mongo document that the interpreter passes through.

---

## Language-tooling follow-up

The interpreter implementation proves that attribute grammars can be represented as values and consumed without hand-written argument parsing. It does not yet make those values a complete language-server API.

A language-tooling consumer will require additional work:

- a central way to discover built-in and contributed specs by level and attribute name;
- traversable child metadata for `list`, `record`, `oneOf`, and `funcCall`, whose children are currently captured by parse closures;
- reference metadata and resolution results sufficient for go-to-definition and find-usages;
- completion and hover behavior over named arguments, pinned alternatives, and nested function signatures;
- diagnostics parity tests between editor and interpreter consumers.

These additions should extend the declarative values rather than create a second attribute grammar. Language-server integration remains a separate delivery scope.

---

## Removed storage-type attribute channel

Storage types are authored through type-position constructors rather than `@db.*` named-type attributes: `@db.Uuid` becomes `Uuid`, and `@db.VarChar(191)` becomes `VarChar(191)`. Because storage selection is not an attribute surface, this design requires no named-type exception. ADR 241 records the constructor channel.

---

## Consequences

SQL and Mongo attribute argument grammars now live in family-owned specs, and migrated interpreter paths consume typed values from the shared engine. Repeated parsing concerns—argument binding, optional defaults, unknown names, duplicate values, native collection traversal, alternatives, and function-call signatures—are implemented once in `psl-parser`.

The interpreter-facing output type cannot independently drift from the spec because constructors derive it from the same positional and named parameter declarations.

Dynamic composition keeps open registries and document-specific vocabularies declarative. Families build `oneOf` alternatives from the registry, enum, or model context they own instead of adding registry-specific framework combinators.

The cost is a new vocabulary and a deliberate distinction between parsing and semantic validation. Contributors must decide whether a rule belongs in one combinator, attribute-level refinement, or family-level aggregation.

The current implementation is sufficient for interpreter consumption but not yet for language tooling. Accepting this ADR commits future consumers to extend and inspect the same specs rather than re-derive attribute grammars elsewhere.

---

## Follow-up work

- Add central spec discovery and traversable combinator metadata for language-tooling consumers.
- Revisit signature-derived `TypedFuncCall` output types if downstream code needs statically discriminated call unions.
- Literal-to-type compatibility is decided: a position with a fixed receiving type uses `dataTypeValue`, and `@default`, whose receiving type comes from the column, casts in lowering.

---

## Alternatives considered

**Keep hand-written validation per attribute.** Rejected because it duplicates argument binding and parsing across families, allows output types to drift from validation, and leaves no reusable grammar value for future consumers.

**Use a dedicated enum combinator.** Rejected in favor of `oneOf` over pinned `identifier`, `str`, and `num` matchers. Composition supports homogeneous and mixed literal sets while making each member's source spelling explicit.

**Provide registry-specific function-call combinators.** Rejected because a family with a registry can build `oneOf(funcCall(name, signature), …)` directly. `funcCallFrom` would duplicate composition already available to the owner of the registry.

**Keep an unpinned raw function-call parser.** Rejected because it accepts names and argument shapes before the owning registry has described them, forcing validation back into lowering. Pinned typed calls reject unknown names and malformed arguments at the grammar boundary.

**Add a bespoke sorted-field combinator.** Rejected because a `funcCall` arm composes `sort(...)` from the existing kit.

**Read the scope of a wildcard with `identifier()` alone.** This ADR first rejected a wildcard-path combinator, because `funcCall` and `identifier()` seemed to cover `wildcard(...)`. `funcCall` still reads the call. But `identifier()` reads one name, so it refuses `wildcard(address.meta)`, and a wildcard over a field inside an embedded document has to name a path. The Mongo family's `wildcardScope` reads both, and the kit stays as it was.

**Put every argument type in the kit.** This ADR first said so: the kit was fixed, and a path into a document would have been an addition to it. Rejected because the framework would then hold the syntax of one family, which no other can use.

**Use quoted strings for lists and records.** Rejected for known structure because native literals preserve AST structure, spans, diagnostics, and future completion opportunities. Quoted JSON remains only for an opaque object.

**Provide a generic `map(key, value)` immediately.** Deferred because current consumers require only string-keyed records. A generic key combinator can be added when a concrete attribute grammar needs it.

**Express the entire spec in arktype.** Rejected because arktype validates JavaScript values rather than PSL AST nodes with source spans and interpretation context. Direct combinators own AST recognition, diagnostics, and model-aware resolution.

---

## References

- [ADR 225 — Three-layer extensibility for pack-contributed entity kinds](ADR%20225%20-%20Three-layer%20extensibility%20for%20pack-contributed%20entity%20kinds.md)
- [ADR 224 — Control Policy: framework-locked vocabulary and family-owned dispatch](ADR%20224%20-%20Control%20Policy%20—%20framework-locked%20vocabulary%20and%20family-owned%20dispatch.md)
- [ADR 221 — Contract IR: two planes with a uniform entity coordinate](ADR%20221%20-%20Contract%20IR%20two%20planes%20with%20uniform%20entity%20coordinate%20and%20pack-contributed%20entity%20kinds.md)
- [ADR 126 — PSL top-level block SPI](ADR%20126%20-%20PSL%20top-level%20block%20SPI.md)
- [ADR 241 — Scalar types use the authoring type-constructor channel](ADR%20241%20-%20Scalar%20types%20use%20the%20authoring%20type-constructor%20channel.md)
