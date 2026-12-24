# @internal/mongo-value

Primitive value types and parameter references for the MongoDB family.

## Responsibilities

- **Value types**: `MongoValue`, `LiteralValue`, `MongoDocument`, `MongoArray`, `MongoExpr`, `MongoUpdateDocument`, `RawPipeline`, and `Document` — the shared vocabulary for all MongoDB expression and document types
- **Parameter references**: `MongoParamRef` — an immutable tagged reference carrying a runtime value, optional name, and codec ID for parameter binding during query lowering
- **Comparing BSON scalars**: `bsonScalarKey` gives text that two scalars share exactly when they are the same value, and `compareNumeric` orders two numbers by value, whichever BSON class holds them. Both recognise the classes of `bson` by their tag and load no BSON library.

## `@internal/mongo-value/extended-json`

How `ops.json` holds BSON values ([ADR 188 § BSON values](../../../../docs/architecture%20docs/adrs/ADR%20188%20-%20MongoDB%20migration%20operation%20model.md#bson-values)): `toExtendedJson` and `fromExtendedJson` convert a document in either direction and return a refusal with the path of a value they do not take, and `mongoshText` prints a value as `mongosh` takes it. It has its own entry because it loads the `bson` library. Code that needs no `bson` uses the main entry, which does not load it.
