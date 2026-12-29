# @internal/mongo-value

Primitive value types and parameter references for the MongoDB family.

## Responsibilities

- **Value types**: `MongoValue`, `LiteralValue`, `MongoDocument`, `MongoArray`, `MongoExpr`, `MongoUpdateDocument`, `RawPipeline`, and `Document` — the shared vocabulary for all MongoDB expression and document types
- **Parameter references**: `MongoParamRef` — an immutable tagged reference carrying a runtime value, optional name, and codec ID for parameter binding during query lowering
- **Comparing BSON scalars**: `bsonScalarKey`, from `@internal/mongo-value/bson-scalar-key`, gives text that two scalars share exactly when they are the same value, and `compareBsonScalars` orders two scalars of the same type as MongoDB does. `bsonClassTag` and `bsonTypeTag` recognise the classes of `bson` by their tag, and `documentEntries` gives a `DBRef` as the document it was read from. None of them loads a BSON library.
- **Collation**: `MongoCollation` — a collation as MongoDB takes and reports it. Contract authoring takes the narrower `MongoCollationOptionsInput` from `@internal/mongo-contract`, which checks the spelling of the values

## `@internal/mongo-value/extended-json`

How `ops.json` holds BSON values ([ADR 188 § BSON values](../../../../docs/architecture%20docs/adrs/ADR%20188%20-%20MongoDB%20migration%20operation%20model.md#bson-values)). `toExtendedJson` writes a document. `fromExtendedJson` checks that a stored one has exactly the form `toExtendedJson` writes, and builds the values with the BSON library its caller passes. This package loads none. Both return a refusal with the path of what they do not take. `@internal/mongo-value/bson-text` prints values: `mongoshText` a value, or a document in stored form, as `mongosh` takes it, and `typescriptScalarText` one value as TypeScript that builds it.

| Value | Stored as |
| --- | --- |
| A number, an `Int32`, and a `Double` that the driver stores like the plain number, such as `new Double(1.5)` | A JSON number |
| Any other `Double`, which is a whole number that fits in 32 bits, and `NaN`, the infinities and `-0` | `{ "$numberDouble": "5.0" }` |
| A date from 1970 to 9999 | `{ "$date": "2020-01-01T00:00:00Z" }` |
| Any other date | `{ "$date": { "$numberLong": "-14182940000" } }`, in milliseconds since 1970 |
| A `bigint` that fits in 64 bits | `{ "$numberLong": "5" }` |
| Any other BSON type | Its canonical form in Extended JSON |

We walk the documents ourselves, because the `bson` library would read `{ $regex, $options }` as a regular expression, `{ $ref, $id }` as a `DBRef` and `{ "$numberInt": "abc" }` as 0. A `Bson` value in `contract.json` has another form: canonical Extended JSON throughout, numbers too.
