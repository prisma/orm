---
type: ADR
title: "Scalar types are named after the target on every surface"
description: "An explicit scalar type is named after what the database stores, with a suffix for the application value where several codecs read it. PSL and `type.<Name>()` use the same name. Codec ids are never renamed, and need not match it. Names such as `Int` belong to convenience types. A renamed name stays as a deprecated alias until the next major version."
x-belongs-to: "/design/subjects/types-and-values.md"
---

# ADR 257 — Scalar types are named after the target on every surface

> This ADR is binding, except where a note in it or its description says that a part no longer holds. It belongs to [Types and values](../../design/subjects/types-and-values.md). <!-- recall -->

Status: **Accepted**

**Amended 2026-10-30 (TML-3714):** the TypeScript builder's helper for a type is `type.<Name>()`, the PSL name, on every target, not `field.<token>()`. MongoDB's TypeScript builder used to hard-code one `field.<token>()` helper per type; it now builds `type.*` from the constructors the family, target and extension packs contribute, as the SQL builder does (ADR 241), and a field is `field.scalar(type.Int32())`. The MongoDB target, not its adapter, contributes those constructors. The old helpers were removed before the release candidate, with no deprecated alias, as the PostgreSQL date and time renames were: reading one, such as `field.objectId`, throws `CONTRACT.FIELD_HELPER_UNKNOWN` naming the `type.*` call to write, and an upgrade script rewrites them. The deprecated PSL names stayed PSL-only and got no `type.*` helper; after release 8.0 the section on renaming below requires a deprecated helper instead. (`Int`, `Float` and `Boolean`, the deprecated names at the time, became convenience types with helpers under ADR 322; `Int64`, deprecated after them, was removed before release 8.0.)

**Amended by [ADR 279](ADR%20279%20-%20Convenience%20types%20choose%20an%20explicit%20type%20from%20their%20arguments.md) (2026-10-22):** where a stored type has several codecs, every one of them carries a suffix naming its kind of value, not only the second (`TimestamptzTemporal`, `TimestamptzJsDate`, `TimestamptzString`). The unsuffixed name of the concept, such as `DateTime`, `Date`, `Time` and `Duration` on PostgreSQL, belongs to a convenience type, a type choice that becomes one of the suffixed types. Those renames were made before the release candidate, so the old names were removed at once, with no deprecated alias for a release line; the upgrade instructions give each rewrite. A type named before this amendment with no suffix beside a suffixed one, such as MongoDB's `Int64` beside `Int64Number` below, kept its name until it was renamed under the alias rule (MongoDB's `Int64` was renamed `Int64BigInt` by ADR 322).

**Amended by [ADR 316](ADR%20316%20-%20PostgreSQL%20scalars%20get%20convenience%20types.md) (2026-11-02):** the PSL name is the database type, plus a suffix naming the application value where the database type has several codecs, such as `Int8BigInt` and `NumericString`. The codec id is a frozen identifier and need not match the PSL name: `Int8BigInt` is `pg/int8@1`, `NumericBigInt` is `pg/unboundedint@1`. A column helper is named after the explicit type it gives, such as `int8BigIntColumn`. The token rule below holds where the names already agree.

**Amended by [ADR 316](ADR%20316%20-%20PostgreSQL%20scalars%20get%20convenience%20types.md) (2026-11-17):** a convenience type and an explicit type cannot share a name, because a type choice row names its explicit type in the same namespace. The rule is decided there and applied to PostgreSQL in that change. MongoDB, SQLite and MySQL apply it under ADR 322. Where the rule above would give an explicit type a convenience name, the explicit type takes, in this order: (a) the database's own second name for the type, where it has one, such as `INT4`, `NUMERIC` and `BOOL`, from which MySQL's explicit types `Int4`, `NumericString` and `Bool` are named; (b) the application-value suffix of ADR 315 (rule 5), where it gives a meaningful name, such as `DecimalString`, SQLite's explicit decimal type; (c) a name recorded as an exception. The exceptions are `PlainJson`, `BsonString`, MongoDB's explicit string type, and `IntegerBoolean`, SQLite's explicit boolean type. `PlainJson` is the explicit type a bare `Json` becomes. The suffix was not used for them because `JsonJson` and `StringString` say nothing. On PostgreSQL, `Json` is now a convenience type whose default is `PlainJson`, a `json` column, and the column helper `jsonColumn` is `plainJsonColumn`. Where `Json` is a convenience type, as on every target, the encoding-named explicit type described below is `PlainJson`, and `Json` is the concept that chooses it.

**Amended by [ADR 322](ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md) (2026-11-17):** MongoDB's `Int`, `BigInt`, `Float`, `Decimal`, `Boolean`, `Bytes`, `String` and `Json` are convenience types over its explicit types. `Int`, `Float` and `Boolean` are no longer deprecated aliases and have `type.*` helpers again (`type.Int()`, `type.Float()`, `type.Boolean()`); they choose `Int32`, `Double` and `Bool`, as before. The explicit `Int64` is renamed `Int64BigInt`, so both readings of a BSON `long` carry a suffix, as PostgreSQL's `Int8BigInt` and `Int8Number` do. `Int64` stayed in PSL as a deprecated alias during the release candidates and was removed before release 8.0, as the section on renaming below says; `type.Int64()` was removed at once, because a TypeScript rename fails at compile time with a rewrite the upgrade instruction applies. The explicit `String` and `Json` are renamed `BsonString` and `PlainJson`, the two exceptions above, with no alias: the bare names are now convenience types that give the same codecs. MongoDB's interpreter warns about a deprecated name wherever it is written, as the rule below says. On MySQL and MariaDB, codec ids are named after their data types, as MySQL's existing ids were, so the new `mysql/decimal@1` and `mysql/boolean@1` do not share a token with their PSL names, `NumericString` and `Bool`; the token rule below does not apply to MySQL's new codec ids.

## Decision

A scalar type's name says what the database stores, in the database's own vocabulary. Each type has one token, written exactly as its codec id writes it (`objectId` keeps its inner capital), and the three surfaces a user writes derive from it: the codec id is `<target>/<token>@<version>`, the PSL name is the token with its first letter uppercased, and the TypeScript builder helper is `type.<Name>()` with the PSL name. Where a codec id already carries a name, the codec id is the source of the token, and no codec id is renamed to fit a surface name.

Two types are named after an encoding rather than a single stored type: `Json`, the JSON-representable subset of the target's values, and, on MongoDB, `Bson`, any BSON value.

When two types store the same thing but give the application different values, the second token adds the application type as a suffix. `mongo/int64Number@1` (`Int64Number`, `type.Int64Number()`) stores a BSON `long` and reads it as a `number` in the safe-integer range, next to `mongo/int64@1`, which reads the same `long` as a `bigint`. PostgreSQL's `pg/int8number@1` and SQLite's `sqlite/bigintnumber@1` follow the same rule. The suffix names the application type because it is the only difference: the stored type is already in the first half of the token.

## The decision in code

The MongoDB target's scalar type constructors name each type after the BSON type it stores, and points it at a codec whose id carries the same token:

```ts
// packages/3-targets/mongo/1-target/src/core/authoring.ts
const mongoExplicitScalarTypes = {
  Int32: {
    kind: 'typeConstructor',
    documentation: 'A signed 32-bit integer, stored as BSON int.',
    output: { codecId: MONGO_INT32_CODEC_ID },
  },
  // …
  PlainJson: {
    kind: 'typeConstructor',
    documentation:
      'A JSON value, stored as BSON object, array, string, double, int, long, bool or null; the collection validator admits only those types at the top level, and the codec refuses anything else at any depth.',
    output: { codecId: MONGO_JSON_CODEC_ID },
  },
  Bson: {
    kind: 'typeConstructor',
    documentation:
      'Any BSON value, read as BsonValue; the collection validator does not constrain it.',
    output: { codecId: MONGO_BSON_CODEC_ID },
  },
  // …
};
```

`MONGO_INT32_CODEC_ID` is `mongo/int32@1`, so the PSL name `Int32`, the TypeScript helper `type.Int32()` and the codec id all carry the token `int32`. The same holds for `bson`:

```ts
const contract = defineContract({}, ({ field, model, type }) => ({
  models: {
    Event: model('Event', {
      collection: 'events',
      fields: {
        _id: field.scalar(type.ObjectId()),
        payload: field.scalar(type.Json()),
        raw: field.scalar(type.Bson()),
      },
    }),
  },
}));
```

## Why

A name is the one piece of a type a user reads every time they write a schema, so it must not lie. `Int` meant a 4-byte integer on PostgreSQL, a 32-bit BSON `int` on MongoDB and a 64-bit `INTEGER` on SQLite; a user moving between targets, or reading a schema without knowing its target, could not tell which. Naming each type after what the target stores means no name is shared by types of different width, and a name is always correct for the target it is written against.

The target owns its codecs, so it owns their names. A codec id already names the stored type (`mongo/int32@1`, `pg/int8@1`, `sqlite/blob@1`), which makes it the natural source of the token: the PSL name and the TypeScript helper follow the codec id, never the reverse. A codec id is recorded in every emitted `contract.json`, feeds the storage and execution hashes, and appears in signed contract signatures and migration snapshots, so renaming one would re-hash every contract that uses it. Surface names can change freely; codec ids do not.

Symmetry across targets is symmetry of rule and grammar, not of spelling. Bare PascalCase scalar names, namespaced type aliases (`temporal.CreatedAt`; amended 2026-10-22, field presets such as `temporal.createdAt()` were removed by [ADR 275](ADR%20275%20-%20Client%20generators%20are%20field%20attributes%2C%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md)), the shared attribute set and `type.<Name>()` are the same everywhere; the tokens are each target's own. A reader moving between targets uses one table that maps concepts across targets, not a shared spelling that hides the differences.

## `Json` and `Bson`

`Json` means a JSON value, no more. On MongoDB its data type `mongo/json`, which the codec `mongo/json@1` represents, declares the JSON-representable BSON types (`object`, `array`, `string`, `double`, `int`, `long`, `bool`, `null`), so its collection validator lists them. Encode accepts exactly a plain JSON value and refuses anything else at any depth; decode accepts a stored value made only of those BSON types, with a `long` in the safe-integer range read as a `number`, and refuses the rest. Both name the value's path inside the field:

```text
mongo/json@1 wire value contains a non-JSON BSON date at events.0.at
```

`Bson` (`mongo/bson@1`) is any BSON value, the only MongoDB type whose validator does not constrain the field. Its application type `BsonValue` is structural (a `_bsontype` tag plus methods), because values come from the driver's own copy of the `bson` library. Its JSON form is canonical Extended JSON v2. The split is the same decision seen from both sides: a field typed `Json` holds what JSON can represent and is validated as such, and a field that must hold dates, identifiers or 64-bit integers inside it is typed `Bson`.

The check that a value is plain JSON lives in `@internal/type-implementations/json`, value logic shared by several targets' codecs ([ADR 314](ADR%20314%20-%20Code%20shared%20by%20several%20targets'%20type%20implementations%20lives%20in%20one%20package.md)). MongoDB's `mongo/json@1` and MySQL's `mysql/json@1` use it and refuse a value that is not plain JSON on write, naming its path. On PostgreSQL and SQLite, `Json` columns store JSON text, so what is stored is always JSON, but their codecs do not yet refuse a non-JSON value on write: they pass it to `JSON.stringify`, which stores a `Date` as text, drops `undefined` members and stores `null` for `NaN`. No `Bson` counterpart exists on the SQL targets.

## Renaming a surface name

A renamed surface name stays available until the next major version, as the [compatibility policy](../../oss/versioning.md#what-stays-compatible) requires of every GA name it replaces. The old PSL name stays as a deprecated alias of the new one, and the old `type.*` helper stays too, marked deprecated, so an editor shows it struck through, names the replacement, and the call keeps compiling. This holds on every target.

A deprecated alias resolves to the same codec as its replacement, so the contract does not change. A type constructor marks itself with `deprecated: { replacement }` on its `AuthoringTypeConstructorDescriptor`, and the PSL interpreter reports `PSL_DEPRECATED_SCALAR_NAME` at the type's span wherever the deprecated name is written: bare or with arguments, as the type of a field, of a value object member, or of a `types {}` alias. The warning goes through the contract source's warning channel: a `ContractSourceDiagnostic` with `severity: 'warning'`, delivered to `ContractSourceContext.reportWarning`. `contract emit` prints it and still emits; the language server shows it as a warning and lists the deprecated names last in completion, struck through. The SQL family's interpreter and MongoDB's follow this rule.

The TypeScript builders do not meet the rule for helpers yet. The MongoDB builder gives a deprecated name no `type.*` helper: TypeScript refuses the call, and a JavaScript caller gets `CONTRACT.FIELD_HELPER_UNKNOWN` naming the replacement. The SQL builder keeps the helper, but nothing marks it deprecated, so an editor shows it as a current name. Both builders must change before the first rename after release 8.0. No type Prisma provides is deprecated today, so only a deprecated type constructor an extension contributes meets either gap; on MongoDB its helper is missing, as the [error reference](../../reference/error-reference.md) describes for `CONTRACT.FIELD_HELPER_UNKNOWN`.

Before release 8.0 the rule was weaker. A name renamed during the release candidates was kept as a deprecated alias for a while, and every such alias was removed before release 8.0, so the release starts with one name for each type. The date and time renames of ADR 279 and ADR 315 removed their old names at once. A removed name is refused like any name that does not exist, and the upgrade instructions rewrite it.

A codec id is never renamed under this decision. If one ever has to change, the reserved mechanism is: the codec registry registers the same codec under both ids, the emitter always writes the new id, the contract validator accepts both, `CodecTypes` carries both keys mapped to the same type, and an upgrade instruction tells users to re-emit and re-sign; after one release line the old id is removed with an error naming the new one.

## Consequences

- Every target follows the same rule and the same deprecation path for a renamed PSL name. The current per-target names and the cross-target concept table are listed in [Scalar types](../../reference/scalar-types.md); other docs link there instead of repeating them.
- Readers of Prisma 6 and Prisma 7 schemas map the old names to codec ids through their target bindings and are unaffected by PSL names.
- An extension that contributes a codec names its PSL type and TypeScript helper after the codec id's token, and declares every BSON type its codec stores in the `bsonTypes` of the codec's data type; the MongoDB validator derivation reads the whole list.

## Alternatives considered

**Keep the Prisma 6 and Prisma 7 names on every target.** The spelling is symmetric and familiar, and nothing needs renaming. Rejected: the shared names are wrong about storage. The same `Int` is three different widths, and `DateTime` is a timezone-aware instant on one target and a text column on another, so the name cannot be trusted without knowing the target.

**Adopt MongoDB's query-language aliases (`int`, `long`, `decimal`, `binData`) and rename the codec ids to match.** Every surface would share one vocabulary with the database's own operators. Rejected: renaming codec ids changes every emitted contract and every hash derived from it, means every database must be signed again, and invalidates every migration snapshot, for no change in behaviour. Taking the token from the existing codec id gives the same honesty with none of that churn.
