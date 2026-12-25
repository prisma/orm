# @internal/mongo-value

Primitive value types and parameter references for the MongoDB family.

## Responsibilities

- **Value types**: `MongoValue`, `LiteralValue`, `MongoDocument`, `MongoArray`, `MongoExpr`, `MongoUpdateDocument`, `RawPipeline`, and `Document` — the shared vocabulary for all MongoDB expression and document types
- **Parameter references**: `MongoParamRef` — an immutable tagged reference carrying a runtime value, optional name, and codec ID for parameter binding during query lowering
- **Comparing BSON scalars**: `bsonScalarKey` gives text that two scalars share exactly when they are the same value, and `compareBsonScalars` orders two scalars of the same type as MongoDB does. `bsonClassTag` and `bsonTypeTag` recognise the classes of `bson` by their tag, and `documentEntries` gives a `DBRef` as the document it was read from. None of them loads a BSON library.
- **Collation**: `MongoCollation` — a collation as MongoDB takes and reports it. Contract authoring takes the narrower `MongoCollationOptionsInput` from `@internal/mongo-contract`, which checks the spelling of the values

## `@internal/mongo-value/extended-json`

How `ops.json`, and the filter of an index in `contract.json`, hold BSON values ([ADR 188 § BSON values](../../../../docs/architecture%20docs/adrs/ADR%20188%20-%20MongoDB%20migration%20operation%20model.md#bson-values)). `toExtendedJson` writes a document, `checkExtendedJson` checks that a stored one has exactly the form `toExtendedJson` writes, and both return a refusal with the path of what they do not take. `mongoshText` prints a value, or a document in stored form, as `mongosh` takes it, and `typescriptScalarText` prints one value as TypeScript that builds it. `fromExtendedJson` runs the check and builds the values with the BSON library its caller passes. This package loads none.

## `@internal/mongo-value/stored-values`

Helpers for values in stored form that only the packages of this family use, so no published package exports them. `typescriptText` prints a stored value as TypeScript, `rightExtendedJson` gives the stored form of a value that is spelled in another way, and `storedScalarKey` is `bsonScalarKey` for stored values.
