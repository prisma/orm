# @internal/mongo

MongoDB setup for Prisma 8, published as `@prisma/orm-mongo`. An application installs it beside the platform packages it names as peer dependencies (`@prisma/orm-framework`, `@prisma/orm-family-mongo`, `@prisma/orm-target-mongo` and `@prisma/orm-toolchain`, at the same version), and gets config, runtime, contract authoring, control-plane access, and BSON value constructors from it — no reach-ins to internal packages required.

> **Breaking change:** the top-level `@internal/mongo` barrel (`import { ObjectId } from '@internal/mongo'`) has been removed. Move BSON constructor imports to `@internal/mongo/bson`:
>
> ```diff
> - import { ObjectId } from '@internal/mongo';
> + import { ObjectId } from '@internal/mongo/bson';
> ```

## Package Classification

- **Domain**: extensions
- **Layer**: adapters
- **Planes**: shared (config, contract-builder, bson, family, target), migration (control), runtime (runtime)

## Quick Start

```typescript
// prisma.config.ts
import { defineConfig } from '@internal/mongo/config';

export default defineConfig({
  contract: './prisma/contract.prisma',
  db: { connection: process.env['MONGODB_URL']! },
});
```

```typescript
// prisma/contract.ts
import { defineContract, field, model, type } from '@internal/mongo/contract-builder';

export default defineContract({
  models: {
    User: model('User', { fields: { id: field.scalar(type.ObjectId()) } }),
  },
});
```

## Exports

### `@internal/mongo/config`

Simplified `defineConfig` that pre-wires all MongoDB internals (family, target, adapter, driver, contract providers). Pass a contract path (`.prisma` or `.ts`) or a ready `ContractConfig`, and optional `db`, `extensions`, `migrations.dir`, and `formatter` (the indent and line endings `contract format` and the language server use for PSL files).

```typescript
import { defineConfig } from '@internal/mongo/config';

export default defineConfig({
  contract: './prisma/contract.prisma',
  db: { connection: process.env['MONGODB_URL']! },
  migrations: { dir: 'migrations/app' },
});
```

#### `prisma6Schema(path)`: adopt a Prisma 6 MongoDB schema during the transition

`prisma6Schema` reads a Prisma 6 MongoDB `schema.prisma` as the contract source, so a project that still runs Prisma 6 can adopt Prisma 8 without a second schema file. It accepts one file or a directory of `.prisma` files (every file under it, nested directories included, as Prisma 6 reads a schema directory). `contract emit` writes `contract.json` and `contract.d.ts` into the directory that holds the schema file or the schema directory: `prisma6Schema('prisma/schema.prisma')` and `prisma6Schema('prisma/schema')` both write `prisma/contract.json` and `prisma/contract.d.ts`. The `output` directory on `defineConfig` overrides that, as for every other source.

`prisma contract format` treats this source as PSL: when `prisma6Schema` names one file, the command rewrites that file in place with the Prisma 8 formatter. To keep Prisma 6's own formatting, do not run `prisma contract format`; format the schema with Prisma 6's `prisma format` instead.

```typescript
// prisma.config.ts
import 'dotenv/config';
import { definePrismaConfig } from 'prisma/config';
import { defineConfig as ormConfig, prisma6Schema } from '@prisma/orm-mongo/config';

export default definePrismaConfig({
  orm: ormConfig({
    contract: prisma6Schema('prisma/schema.prisma'),
    db: { connection: process.env['DATABASE_URL']! },
  }),
});
```

`prisma/config` is the published `prisma` package re-exporting `definePrismaConfig` from `@prisma/cli-engine`. Inside this repository, the workspace stand-in for the published package, `@repo/prisma-bin`, exports the same `prisma/config`. Most example apps have not been moved to list the stand-in as `prisma` yet, so they still import `definePrismaConfig` from `@prisma/cli-engine`; an example that lists the stand-in as `prisma` imports `prisma/config`. Contributors import the facade from `@internal/mongo/config`; the forms are the same functions. The Prisma 8 CLI does not load `.env` by itself, hence the `dotenv/config` import.

What the project needs around that file:

- `db.connection` is the database URL Prisma 6 reads from its `datasource` block, usually the same `DATABASE_URL` variable. The schema keeps `url` in the `datasource` block as Prisma 6 wants it; this source reads only `provider`, which must be `"mongodb"`.
- The schema uses only what Prisma 8 supports on MongoDB. A construct it does not support (a list relation, a `@default` other than `now()` on a `DateTime`, a referential action, a `view`, and so on) fails `contract emit` with one `PSL.PRISMA6_MONGO_*` diagnostic per construct and writes nothing. A `PSL.PRISMA6_MONGO_*` message names the edit, and what it does to the app that still runs Prisma 6, or that Prisma 6 refuses the construct too. The codes are listed in the [error reference](../../../../docs/reference/error-reference.md).
- Both CLIs installed side by side, as the next section describes. `contract emit` reads the nearest `package.json` to decide which package names `contract.d.ts` imports.

The contract carries no `$jsonSchema` validators, because a Prisma 6 database has none. The contract gives each index the name Prisma 6 gave it (`Post_authorId_idx`, `User_email_key`), so none needs a change.

##### Running the Prisma 6 and Prisma 8 CLIs in one project

Both CLIs are published as `prisma`, so one package name cannot resolve to both. Keep Prisma 8 as `prisma` (`prisma.config.ts` imports its `prisma/config`) and install the Prisma 6 CLI under an npm alias, `prisma6`, at the version of your `@prisma/client` (6.19.3 here). Give every `@prisma/orm-*` package the same version, `<version>`: the release the `prisma` CLI you install runs, which is the version of `@prisma/orm-toolchain` that `prisma` depends on. With `prisma@latest`, as below, that is the latest release (`pnpm view prisma@latest dependencies` names it). For an older release, install the `prisma` version that depends on it instead of `prisma@latest`:

```sh
pnpm add @prisma/orm-mongo@<version> @prisma/orm-framework@<version> @prisma/orm-family-mongo@<version> @prisma/orm-target-mongo@<version> @prisma/orm-toolchain@<version>
pnpm add dotenv "mongodb@^7.0.0"
pnpm add -D prisma@latest prisma6@npm:prisma@6.19.3
```

Then add a script that runs the aliased Prisma 6 CLI:

```json
{
  "scripts": {
    "prisma6": "node node_modules/prisma6/build/index.js --config prisma6.config.ts"
  }
}
```

```typescript
// prisma6.config.ts, read by the Prisma 6 CLI only
import 'dotenv/config';
import { defineConfig } from 'prisma6/config';

export default defineConfig({ schema: 'prisma/schema.prisma' });
```

- The alias installs no `prisma6` binary: the package's binary is still called `prisma`, and `node_modules/.bin/prisma` is the Prisma 8 CLI. Run Prisma 6 through the `prisma6` script instead (`pnpm prisma6 db push`, `npm run prisma6 -- db push`), and change every existing script that runs a Prisma 6 command (`prisma generate`, `prisma db push`) to use it.
- The Prisma 6 CLI reads `prisma.config.ts` whenever that file exists, and it is now Prisma 8's, so the script passes `--config prisma6.config.ts`. A project that already has a Prisma 6 `prisma.config.ts` renames it to `prisma6.config.ts` and imports `defineConfig` from `prisma6/config` in it.
- With a config file, neither CLI loads `.env` by itself, so both config files import `dotenv/config`.
- `@prisma/client` stays at the Prisma 6 CLI's version, and `prisma6 generate` generates it as before.
- A fresh install, such as a CI run or a new clone, no longer generates the Prisma 6 client, because `@prisma/client` looks for a Prisma 6 CLI named `prisma`. Add a `postinstall` script that generates it, and skips generation when `prisma6` is not installed, as in an install without dev dependencies: `"postinstall": "node -e \"if (require('fs').existsSync('node_modules/prisma6')) require('child_process').execSync('pnpm prisma6 generate', { stdio: 'inherit' })\""`. If `package.json` already has a `postinstall`, add this command to it with `&&`.
- `mongodb` 7 is a peer dependency of `@prisma/orm-mongo`. Declare it: a package manager does not always add it for you (pnpm leaves it out when another package asks for a different major).
- pnpm 10 runs no dependency install scripts until you approve them. Run `pnpm approve-builds` and approve `prisma`, `@prisma/engines` and `@prisma/client`: their scripts download the Prisma 6 engines and generate the Prisma 6 client.
- `prisma orm init` in a Prisma 6 MongoDB project prints these steps instead of scaffolding (`CLI.INIT_PRISMA6_SCHEMA_FOUND`).

This setup was run with pnpm 10.27 and Prisma 6.19.3 against a MongoDB replica set: `prisma6 db push` and `prisma6 generate`, a write through the generated Prisma 6 client, then `prisma contract emit`, `prisma db sign` and `prisma db verify`.

##### Keeping Prisma 8 in step with Prisma 6

During the transition Prisma 6 keeps owning the database: Prisma 6's `db push` creates collections and indexes. Prisma 8 reads the schema and verifies it against what Prisma 6 built; it does not migrate. After every schema change, run Prisma 6's `db push` (`pnpm prisma6 db push`), then `prisma contract emit`. Before you sign, look at what changed in `contract.json`. If a stored field changed, such as one that got another `@map`, check that the stored documents fit: `db push` doesn't change them, and `prisma db sign` and `prisma db verify` don't look at them. [`CONTRACT.SIGNATURE_MISMATCH`](../../../../docs/reference/error-reference.md#contractsignature_mismatch) has the steps. Then run `prisma db sign`, so the recorded contract matches the database again. When `db verify` or `db sign` finds the database behind the contract, apply the change with Prisma 6's `db push` rather than the `prisma db update` the CLI suggests, and make the same check before you sign again.

`db sign` also records the signed contract in the project, as it does in every Prisma 8 project: it writes `migrations/app/refs/db.json` (the `db` ref, set to the signed contract's hash) and a snapshot of the contract under `migrations/snapshots/<hash>/` (`contract.json` and `contract.d.ts`). These are what Prisma 8 migrations plan from once the project moves off Prisma 6, so commit them. A project, or a CI or deployment step, that only reads the Prisma 6 schema can pass `--no-advance-ref`, which signs the database without writing either.

##### What changes for Prisma 6 application code

Code that moves from the Prisma 6 client to the Prisma 8 client reads the same documents with these differences:

- **The id keeps its name and, but for `Bytes @db.ObjectId`, its type.** `id String @id @default(auto()) @map("_id") @db.ObjectId` is `id` in Prisma 8 too, a hex string. What to know:
  - An id of another type, such as `id Int @id @map("_id")`, is read and written as that type, and must be passed to `create`, as in Prisma 6. A `Bytes @db.ObjectId` id is a hex string in Prisma 8, as described below.
  - An id with `@default(now())` can be left out of a `create` of one document; `now()` gives all documents of one operation the same value, so a `createAll` or `createAndCount` of several must pass the ids.
  - If another program stored UUIDs in a `Bytes` id, reading one fails with `RUNTIME.DECODE_FAILED`, also through an `include`. A filter for an equal id gives no error and finds nothing, so an `upsert` inserts a second document. Keep that model on Prisma 6, or use `db.raw`, until the project moves to a Prisma 8 schema, where the id can be a `Uuid`.
- **`Unsupported("...")` fields are visible.** The Prisma 6 client hides such a field; the Prisma 8 client types it as `BsonValue`, any BSON value. A `create` must pass a required one. What to know:
  - A row read without `select` now holds the value, so use `select` where a row leaves the application, such as in an API response (it takes whole top-level fields, so remove a field inside an embedded document from the object yourself), and don't pass a request body straight to `create`.
  - A stored 64-bit integer in the safe-integer range, or a whole double, reads as a plain number. Writing that number back stores a 32-bit integer when it fits in one, and a double otherwise, so the stored type can change. So leave the field out of updates.
  - If you have to write the value itself, wrap the number in `Long` from `@prisma/orm-mongo/bson` or in `Double` from the `mongodb` driver.
  - A composite value is written as a whole, with every key, and one written without the field deletes the stored value.
  - To change another key of a composite value, update that key by its path, which leaves the rest as stored: `.updateFirst((u) => [u('reading.label').set('x')])`, or `.inc(1)` for a number. Use a path only where the embedded value exists: MongoDB refuses the update where it is null, and where it is missing it stores a value with that key alone. There, write the whole value.
  - The text inside `Unsupported("...")` is not kept, because it has no meaning on MongoDB.
- **Models are reached by collection name.** `model User { @@map("users") }` is `db.orm.users`, where Prisma 6 has `prisma.user`.
- **Enum values are the stored values.** A member with `@map` is read and written as its stored value: `ADMIN @map("admin")` is `'admin'` in Prisma 8, where the Prisma 6 client exposes `'ADMIN'`.
- **Optional fields.** An optional field is typed `T | null`. Prisma 6 leaves an unset optional field out of the document, and it reads as `null`, as in Prisma 6.
- **A list that Prisma 6 left out reads as `[]`,** as in Prisma 6. Inside a composite value, Prisma 6 returns `null` for it, and Prisma 8 `[]`. The list isn't stored, so `where({ tags: [] })` doesn't find the document. With a Prisma 8 schema the read fails, so write these lists before you move to one.
- **A document that doesn't fit the schema fails the read** with `RUNTIME.DECODE_FAILED`, which names the field, and the document if the read fetched its `_id`. Prisma 6 fails in most of the same cases. [A few reads aren't checked yet](../../../../docs/architecture%20docs/adrs/ADR%20356%20-%20A%20MongoDB%20read%20returns%20a%20value%20of%20the%20field's%20type,%20or%20fails.md#not-reached-yet).
- **`Bytes` is a `Uint8Array`**, as in Prisma 6. Write a `Uint8Array`, not a driver `Binary`. A value another program stored as a UUID, or as binary data of any other subtype but 0, fails to read with `RUNTIME.DECODE_FAILED`: leave the field out with `select`, load related documents with a query of their own, because an `include` takes no `select`, and read the field with `db.raw`. Don't declare it `Unsupported("...")` while Prisma 6 code uses the field: Prisma 8 would read it as `Bson`, which holds every subtype, but the Prisma 6 client would hide it.
- **`BigInt` is a `bigint`**, as in Prisma 6, with no precision lost above 2^53.
- **`Int` stays a `number`.** Prisma 6 stores a plain `Int` (and `Int @db.Long`) as a BSON long and presents it as a `number`. Prisma 8 does the same through `BigInt(as: number)`, the `Int64Number` type (`mongo/int64Number@1`): it reads a stored long as a `number` and writes a `number` back as a long. A value outside ±(2^53 − 1), or a stored fractional number, fails with `RUNTIME.DECODE_FAILED` or `RUNTIME.ENCODE_FAILED` instead of being rounded. `Int @db.Int` is a BSON int (`Int32`), also a `number`.
- **Native types are read as what they store.** Every native type Prisma 6 accepts on MongoDB gives the field the codec for the BSON type Prisma 6 stores, and most of them store what the plain field stores (`@db.String`, `@db.Bool`, `@db.Double`, `@db.Date`, `@db.BinData`, `@db.Json`, `@db.Long` on `BigInt`). `DateTime @db.Timestamp` is refused: Prisma 8 has no type that reads a BSON timestamp as a DateTime.
- **`Bytes @db.ObjectId` is a hex string.** The field holds an ObjectId, so Prisma 8 reads it as its 24-digit hex string and takes only a hex string (or an ObjectId) when writing it; a 12-byte `Buffer` or `Uint8Array`, which the Prisma 6 client uses, is refused. Convert at the boundary: `Buffer.from(hex, 'hex')` turns the hex string into the 12 bytes, and `bytes.toString('hex')` (or `Buffer.from(bytes).toString('hex')` for a `Uint8Array`) turns the bytes into the hex string.
- **`Decimal` is a `BigNumber`** in Prisma 8, and `Decimal(as: string)` the decimal's text such as `"12.50"`. Prisma 6 refuses `Decimal` on MongoDB, so a schema Prisma 6 accepts has no `Decimal` field.
- **`Json` holds JSON values only.** A `Json` value that contains a BSON type JSON cannot represent (a date, an ObjectId, a long above 2^53, and so on), written by other code or by an older Prisma, fails to read in Prisma 8 with `RUNTIME.DECODE_FAILED`.

### `@internal/mongo/contract-builder`

TypeScript contract authoring DSL (`defineContract`, `field`, `model`, `rel`, `index`, `valueObject`, …). The `defineContract` facade pre-binds `family` and `target` — callers do not pass those fields. Pass `extensions: { [id]: pack }` with the extension packs whose codecs the contract uses, as the Postgres `defineContract` takes them; the contract records them, and `mongo()` requires their runtime descriptors.

```typescript
import { defineContract, field, model, type } from '@internal/mongo/contract-builder';

export default defineContract({
  models: {
    User: model('User', { fields: { id: field.scalar(type.ObjectId()) } }),
  },
});
```

### `@internal/mongo/control`

Control-plane client factory. Collapses the family + target + adapter + driver wiring into a single call.

```typescript
import { createMongoControlClient } from '@internal/mongo/control';
import contract from './src/prisma/contract.json' with { type: 'json' };

const control = createMongoControlClient({
  connection: process.env['MONGODB_URL']!,
});
await control.dbUpdate({
  contract,
  mode: 'apply',
  migrationsDir: 'migrations',
  // Where the commands an error's advice prints are run from, and the --config and --db they repeat.
  invocation: { cwd: process.cwd(), configPath: undefined, dbGiven: false },
  answerQuestions: async (questions) => {
    if (questions.length > 0) throw new Error('db update would lose data or widen access');
    return [];
  },
});
```

### `@internal/mongo/bson`

BSON value constructors for use in seed scripts, fixtures, and tests.

```typescript
import { ObjectId } from '@internal/mongo/bson';

const id = new ObjectId();
```

Exports: `BigNumber`, `Binary`, `BSONRegExp`, `BSONSymbol`, `Code`, `Decimal128`, `Double`, `Int32`, `Long`, `MaxKey`, `MinKey`, `MongoClient`, `ObjectId`, `Timestamp`, `UUID`.

The query builder (`db.query`) and `db.raw` send values as given, so compare a `Uuid` field there with `new UUID(text)`, as an `ObjectId` field with `new ObjectId(hex)`. Text matches nothing, without an error. The ORM takes the text.

### `@internal/mongo/runtime`

The default export is `mongo({ contract, ... })`, a lazy MongoDB client. It builds an execution stack from the MongoDB target, adapter and runtime driver descriptor (`@internal/driver-mongo/runtime`), as `postgres()` does. On the first query or `connect()` it creates the driver with `stack.driver.create()` and connects it to the binding resolved from `url`, `uri` + `dbName`, `mongoClient` + `dbName` or `binding`. `close()` closes the driver: a `MongoClient` the driver created from a URL is closed, and a `mongoClient` the caller passed stays open. Of the options of a `mongoClient` the caller passed, Prisma overrides two for its own commands. `forceServerObjectId`: the driver makes the `_id` of each document that `create()`, `createAll()` or another insert sends without one, so that the insert can return it. `promoteBuffers`: binary data always arrives as the driver's `Binary`, never as a `Buffer`, which has lost the subtype that tells a UUID from plain bytes, so rows of `db.raw`, and of the query builder after a stage such as `group` or `lookup`, hold a `Binary`. Prisma overrides both also when they are set in the connection URL. The caller's own use of the client is unchanged.

Options besides the binding:

- `extensions`: the runtime descriptors of the extension packs the contract was built with, as `postgres()` takes them. Their codecs encode and decode the fields that use them. A contract that requires a pack missing from `extensions` fails the factory call with `RUNTIME.MISSING_EXTENSION_PACK`. `mongoStatic()` takes the same option.
- `middleware`: a middleware chain applied to every MongoDB execution.
- `mode`: the runtime mode.
- `log`: an object with `info`, `warn`, `error` and an optional `debug` method, each taking one event object; `console` works, and the type is `MongoOptions<Contract>['log']` from `@prisma/orm-mongo/runtime`. It receives:
  - the errors a middleware hook throws that the runtime logs and swallows instead of failing the call: an `activityEnded` error after the activity has already failed, and any `activityFinalized` error (an `activityEnded` error on an activity that succeeded fails the call instead);
  - debug events, such as a middleware intercepting a statement, if `log` has a `debug` method.

  Without `log`, the runtime logs to the console: errors to `console.error` and warnings to `console.warn`, which in Node write to standard error, info events to `console.info`, and debug events nowhere. To silence it, pass `log: { info() {}, warn() {}, error() {} }`.

`db.prepare(declaration, callback)` builds a prepared statement: the callback runs once with one placeholder per declared parameter and returns a query-builder plan or an ORM read (`db.orm.users.where({ email: p.email }).prepared.first()`), whose plan is lowered once. It opens no connection, so a client with no binding can prepare; a closed client rejects with `DRIVER.NOT_CONNECTED`. Run the handle against the runtime: `await ps.query(await db.runtime(), params).toArray()`, or `ps.execute(...)` for an update or delete. A prepared ORM read's `query` returns what the ad-hoc read returns: a row stream for `.prepared.all()`, a promise for `.prepared.first()` and `.prepared.firstOrThrow()`. Declarations are checked against the contract's codec ids. See [ADR 318](../../../../docs/architecture%20docs/adrs/ADR%20318%20-%20MongoDB%20prepared%20statements.md).

#### Writing a MongoDB extension

A MongoDB extension declares each codec once, as a codec descriptor, and its pack and its runtime descriptor share that declaration:

```ts
import { mongoCodec, mongoCodecDescriptor } from '@prisma/orm-family-mongo/codec';
import { mongoDataType } from '@prisma/orm-family-mongo/contract/data-type';
import { structuredError } from '@prisma/orm-framework/utils/structured-error';
import type { MongoRuntimeExtensionDescriptor } from '@prisma/orm-mongo/family-runtime';

const shoutText = mongoDataType('shout/text', { bsonTypes: ['string'], read: (json) => json });

const shoutCodec = mongoCodec({
  typeId: 'shout/text@1',
  dataType: shoutText,
  toWire: (value: string) => value.toUpperCase(),
  fromWire: (wire: unknown) => {
    if (typeof wire !== 'string') {
      throw structuredError('RUNTIME.DECODE_FAILED', `expected a string, received ${typeof wire}`);
    }
    return wire.toLowerCase();
  },
  fromDataTypeValue: (value) => String(value.value),
});

const shoutMeta = {
  kind: 'extension',
  id: 'shout',
  familyId: 'mongo',
  targetId: 'mongo',
  version: '0.0.1',
  dataTypes: [shoutText],
  types: { codecTypes: { codecDescriptors: [mongoCodecDescriptor(shoutCodec, { traits: ['equality'] })] } },
} as const;

export const shoutPack: typeof shoutMeta & {
  readonly __codecTypes?: { readonly 'shout/text@1': { readonly input: string; readonly output: string } };
} = shoutMeta;

export const shoutRuntime: MongoRuntimeExtensionDescriptor<'mongo'> = {
  ...shoutMeta,
  create: () => ({ familyId: 'mongo', targetId: 'mongo' }),
};
```

- `dataTypes`: the data types the extension's codecs represent, built with `mongoDataType`, which names the BSON types a value is stored as.
- `types.codecTypes.codecDescriptors`: one `mongoCodecDescriptor(codec, { traits })` per codec. Contract authoring reads the metadata; the runtime and the migration runner take the codec from it, to encode writes and decode reads. A codec whose data type has parameters is registered once, as its descriptor builds it without parameters, so it never sees a field's parameters; per-field parameterised codecs are follow-up work (Linear TML-3793).
- `__codecTypes`: a type-only field that gives each codec id its TypeScript input and output types, so fields that use the codec are typed in the contract and in `db.orm` results.
- The pack goes in `defineContract({ extensions: { shout: shoutPack } })`, and the runtime descriptor in `mongo({ extensions: [shoutRuntime] })` and `mongoStatic({ extensions: [shoutRuntime] })`. The control descriptor for `extensions` in `prisma.config.ts` spreads the same metadata and adds `create()`, as the runtime descriptor does.

Also exports the `MongoBinding`, `MongoBindingInput`, `MongoClient`, `MongoOptions` and `MongoTargetId` types.

### `@internal/mongo/migration`

Re-exports everything from `@internal/target-mongo/migration`: what a MongoDB `migration.ts` imports. `defineConfig` names this module in `migrations.module`. Published as `@prisma/orm-mongo/migration`.

### `@internal/mongo/contract-types`

Re-exports, as types only, the framework contract types, the MongoDB family contract types and the MongoDB codec types: everything a generated `contract.d.ts` imports. `defineConfig` names this module in `contract.typesModule`. Published as `@prisma/orm-mongo/contract-types`.

### `@internal/mongo/family`

Re-exports the MongoDB family pack (only needed when using the low-level API; `defineContract` pre-binds this for you).

### `@internal/mongo/target`

Re-exports the MongoDB target pack (only needed when using the low-level API; `defineContract` pre-binds this for you).

### `@internal/mongo/init`

The init contribution `prisma orm init` loads after installing the package: its default export is an `InitContribution` (from `@internal/cli/init-contribution`) holding the PSL and TypeScript starter contracts, `db.ts`, the `.env.example` body, the quick reference and README (the `init-*.md` files in `src/init/`, copied into `dist/`), `mongodb` as the driver package init installs, the minimum server version from `@internal/target-mongo/server-version`, and the `--probe-db` probe, which reads `buildInfo` through `mongodb` and answers `version-unreadable` when it holds no version. It has no Prisma 7 quick reference, and `@internal/mongo/config` exports no `prisma7Schema`: Prisma 7 has no MongoDB support. Every module it names is this package's own published name. It imports no framework code that runs. Published as `@prisma/orm-mongo/init`.

## Related Docs

- Architecture: `docs/Architecture Overview.md`
- Subsystem: `docs/architecture docs/subsystems/5. Adapters & Targets.md`
