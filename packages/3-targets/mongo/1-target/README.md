# @internal/target-mongo

MongoDB target pack for Prisma 8.

## Responsibilities

- **Target pack assembly**: Exports the MongoDB target pack for authoring and family composition
- **Target metadata**: Defines the stable Mongo target identity (`kind`, `familyId`, `targetId`, `version`, `capabilities`)
- **Codecs**: Owns the Mongo codecs, their descriptors and ids, the data types they represent, and the `CodecTypes` map emitted `contract.d.ts` files import
- **Scalar types**: The explicit types are named after the BSON type that stores them: `Int32`, `Int64BigInt`, `Int64Number`, `Double`, `Decimal128BigNumber`, `Decimal128`, `Bool`, `Binary`, `BsonString`, `PlainJson`, `ObjectId`, `Bson` and `Vector`. The convenience types `Int`, `BigInt`, `Float`, `Decimal`, `Boolean`, `Bytes`, `String` and `Json` choose one of them with `storage:` and, for `BigInt` and `Decimal`, `as:` (`src/core/authoring.ts`, [ADR 322](../../../../docs/architecture%20docs/adrs/ADR%20322%20-%20Each%20target%20declares%20the%20scalar%20convenience%20types%20over%20its%20own%20explicit%20types.md)). `Int64`, the name `Int64BigInt` had during the release candidates, is no longer accepted.
- **Date and time types**: An instant and a calendar date are BSON dates, a calendar date at midnight UTC; `mongo/time` and `mongo/duration` are BSON strings, a time of day with three fraction digits, `09:30:00.000`, and a duration as written ([ADR 315](../../../../docs/architecture%20docs/adrs/ADR%20315%20-%20Each%20target%20declares%20the%20convenience%20date%20and%20time%20types%20over%20its%20own%20explicit%20types.md)). The explicit types `DateJsDate` (`mongo/date@1`), `DateInstant`, `DateInstantString`, `DateString`, `DateTemporal`, `TimeString`, `TimeTemporal` and `DurationString` name one codec each (`src/core/date-time-codecs.ts`); the convenience types `DateTime`, `Date`, `Time` and `Duration` choose one of them with `as:` (`src/core/authoring.ts`, ADR 279). The calendar date codecs refuse a BSON date that is not at midnight UTC on read. A write refuses digits below a millisecond rather than rounding them. The `date` tag reads a date alone as its midnight in UTC; the `time` and `duration` tags write the other two. The database-agnostic logic comes from `@internal/type-implementations`. Only the control entry sets the `Temporal` fallback; without a global `Temporal` and with no control entry loaded, the Temporal codecs, when they decode, and the `instantNow`, `plainDateNow` and `plainTimeNow` generators raise `RUNTIME.TEMPORAL_UNAVAILABLE`.
- **Generator functions**: The functions `@onCreate(...)`, `@onUpdate(...)` and `gen` take: `now()` for the date and time types, and `uuid()`, `uuid(7)`, `cuid(2)`, `ulid()`, `nanoid()`, `nanoid(n)` and `ksuid()` for `String`, of which `uuid()` and `uuid(7)` also fill a `Uuid` (`src/core/generator-functions.ts`, [ADR 275](../../../../docs/architecture%20docs/adrs/ADR%20275%20-%20Client%20generators%20are%20field%20attributes%2C%20and%20a%20type%20alias%20is%20expanded%20into%20each%20column.md)). The identifier functions repeat the SQL family's names, arguments and refusals, because this package may not depend on that family; `test/integration/test/authoring/generator-functions-by-family.test.ts` compares the two.
- **Migration operation factories**: Factory functions for MongoDB migration operations
- **Prisma's own collections**: `prisma_signatures`, `prisma_config` and `prisma_ledger` live beside the application's collections. They are the `_prisma` contract space the control target descriptor carries ([ADR 339](../../../../docs/architecture%20docs/adrs/ADR%20339%20-%20Each%20target%20has%20a%20contract%20space%20for%20Prisma%27s%20own%20tables.md)): `src/contract.prisma`, emitted to `src/contract.{json,d.ts}`, and the hand-written first migration in `migrations/`, which creates the collections with their validators, or moves a release candidate's `_prisma_migrations` into them and drops it, after checking each collection it finds. The adapter's `prisma-collections.config.ts` emits them. `src/core/prisma-collections.ts` names the collections; the planner and the runner refuse a contract of another space that declares one.
- **Runner** (`src/core/migrations/mongo-runner.ts`): MongoDB applies DDL outside transactions, so the runner applies one space at a time and verifies each space's schema before it writes the space's signature, except the `_prisma` space's, whose collections introspection hides and whose first migration checks them itself. A space other than `_prisma` is refused with `MIGRATION.PRISMA_TABLES_MISSING` until Prisma's own collections exist, because MongoDB would create a collection on the first write. A run that records policies writes them to `prisma_config` after the application space's signature, only while the config still holds the policies the run checked.

## Entrypoints

- `./pack`: pure target pack ref used by `@internal/family-mongo` and `@internal/mongo-contract-ts`. It also re-exports `CodecTypes`, `ParameterizedOutputTypesForTypeParams` and `Vector`, the types the pack metadata names, so an application that exports a contract built with this pack can emit declarations
- `./codecs`: codec descriptors (`mongoCodecDescriptors`) and `mongoDescriptorById`. A registry of the target's codecs is `assembleMongoCodecRegistry([target])` from `@internal/mongo-codec`.
- `./codec-ids`: codec id constants (`MONGO_STRING_CODEC_ID`, …)
- `./data-types`: the data types the codecs represent
- `./codec-types`: the `CodecTypes` map, the `Vector<N>` brand, and `ParameterizedOutputTypesForTypeParams`, the type function that gives a vector field with a `length` type parameter the type `Vector<N>`; both `defineContract` and the emitted `contract.d.ts` apply it
- `./migration`: factory functions (the `Migration` base class is in `@internal/family-mongo/migration`)
- `./prisma-collections`: the names of Prisma's own collections and the release candidates' `_prisma_migrations`, the fields every release reads the Prisma contract space's signature through, and `isReservedCollectionName`
- `./runtime`: the runtime target descriptor, and `mongoNowGenerators`, the `now()` generators of the date and time codecs, which the adapter registers
- `./control`: sets the fallback `Temporal` when it is loaded; `mongoTargetDescriptor` and `MongoMigrationRunner` for migration execution; the runner gets its database dependencies from the family instance (`MongoControlFamilyInstance.createRunnerDependencies`), which delegates to the control adapter on the stack
- `./schema-verify`: pure `verifyMongoSchema(...)` (no DB I/O); composes `contractToMongoSchemaIR` and `diffMongoSchemas` so the runner's post-apply verify step and `MongoFamilyInstance.schemaVerify` agree on "matches the contract" by construction

## Usage

### Contract definition

```typescript
import mongoFamily from '@internal/family-mongo/pack';
import { defineContract } from '@internal/mongo-contract-ts/contract-builder';
import mongoTarget from '@internal/target-mongo/pack';

const contract = defineContract({
  family: mongoFamily,
  target: mongoTarget,
});
```

### Migration authoring

```typescript
import { MigrationCLI } from '@internal/cli/migration-cli';
import { Migration } from '@internal/family-mongo/migration';
import { createIndex, createCollection } from '@internal/target-mongo/migration';

class UsersMigration extends Migration {
  plan() {
    return [
      createCollection("users", {
        validator: { $jsonSchema: { required: ["email"] } },
        validationLevel: "strict",
      }),
      createIndex("users", [{ field: "email", direction: 1 }], { name: "email_1", unique: true }),
    ]
  }
}

export default UsersMigration;
MigrationCLI.run(import.meta.url, UsersMigration);
```

Run `tsx migration.ts` to produce `ops.json` and `migration.json` (when `describe()` is implemented). Use `--dry-run` to preview without writing.

### Available factories

- `createIndex(collection, keys, options?)` — create the index named `options.name`, or after its keys without one; checks that neither the name nor the same keys and options are taken
- `dropIndex(collection, keys, options?)` — drop the index named `options.name`, or after its keys without one; checks its name, keys and options first, so `options` lists every option the index has, as `migration plan` writes them
- `createCollection(collection, options?)` — create a collection
- `dropCollection(collection)` — drop a collection
- `setValidation(collection, schema, options?)` — set document validation on a collection
- `validatedCollection(name, schema, indexes)` — create a collection with a JSON Schema validator and indexes
