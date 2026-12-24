# @internal/mongo-contract

Contract types and validation for the MongoDB family.

## Responsibilities

- **Contract types**: `MongoContract`, `MongoContractWithTypeMaps`, `MongoTypeMaps`, `MongoStorageShape` (raw-JSON storage shape) — the typed contract representation for MongoDB targets
- **Storage IR**: `MongoStorage` — the in-memory storage class instantiated by the per-target contract serializer; structurally satisfies `MongoStorageShape` and additionally carries the `namespaces` map
- **Type-level extraction**: `ExtractMongoTypeMaps`, `ExtractMongoCodecTypes`, `InferModelRow` — utility types for deriving codec types and row shapes from a contract
- **Index names**: every `MongoIndex` has a required `name`, the name MongoDB stores it under. `defaultMongoIndexName(keys)` gives the name MongoDB gives an index created without one, such as `email_1`.
- **Index identity**: `MONGO_INDEX_OPTION_KEYS` lists every index option; the compiler rejects the list when an option of `MongoIndexInput` other than `name` is missing. The name is not an option, and `indexLookupKey()` leaves it out. `indexLookupKey()` turns an index into a string from its keys and those options, with an option set to `false` counting as unset; `canonicalize()` writes option values with sorted keys. Two indexes are the same when their lookup keys are equal. The contract builder merges indexes, and the planner and the verifier match indexes, by this one function.
- **Document shapes and validators**: one derivation works out the shape of the documents each collection holds, and the `$jsonSchema` validators are derived from it. `deriveCollectionValidators()` takes the parts of a contract being built, `deriveContractValidators()` a whole contract. See [`$jsonSchema` validator generation](../../../../docs/architecture%20docs/subsystems/10.%20MongoDB%20Family.md#jsonschema-validator-generation).
- **Comparing validators**: `isSameValidatorSchema()` compares two `$jsonSchema` without regard to the order of their branches, and `pairValidators()` finds the branches that describe the same documents. See [Comparing two validators without their contracts](../../../../docs/architecture%20docs/subsystems/10.%20MongoDB%20Family.md#comparing-two-validators-without-their-contracts).
- **Why a document does not fit a validator**: `documentMisfitsOf(document, jsonSchema)` returns the reasons as data. Read the document with the driver option `promoteValues: false` and pass it through `storedDocumentOf()`, because a JavaScript number does not say which BSON type is stored.
- **Structural schema + storage validation primitives**: `MongoContractSchema` (arktype envelope) and `validateMongoStorage()` — consumed by the family `ContractSerializerBase` to validate Mongo contracts at the deserializer seam. No freestanding `validateMongoContract` wrapper is exported; callers cross the seam via `familyInstance.deserializeContract(...)`.
