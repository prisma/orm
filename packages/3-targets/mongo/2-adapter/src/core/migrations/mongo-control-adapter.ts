import { createHash } from 'node:crypto';
import type { ContractSignatureRecord, LedgerEntryRecord } from '@internal/contract/types';
import {
  errorDatabasePoliciesReadFailed,
  withLedgerReadErrorHandling,
  withSignatureReadErrorHandling,
} from '@internal/errors/execution';
import {
  errorPrismaCollectionsMissing,
  unfinishedMigrationSummary,
} from '@internal/family-mongo/control';
import type {
  CollectionIdentity,
  FinishedOperation,
  LedgerEntryInsert,
  MongoControlAdapter,
  MongoRunnerDependencies,
  SignatureExpectation,
  SignatureWithRecordOwner,
  UnfinishedMigration,
  UnfinishedMigrationRead,
} from '@internal/family-mongo/control-adapter';
import {
  APP_SPACE_ID,
  type ContractSignatureInsert,
  type ControlDriverInstance,
  compareDatabasePolicies,
  DATA_PROTECTION_KEYS,
  DATABASE_POLICIES_KEYS,
  type DatabaseConfigRecord,
  type DatabasePolicies,
  DEFAULT_DATABASE_POLICIES,
  storedDatabasePolicies,
} from '@internal/framework-components/control';
import { ledgerOriginFromStored } from '@internal/migration-tools/ledger-origin';
import type { MongoCodecRegistry } from '@internal/mongo-codec';
import type { MongoAdapter, MongoQueryable } from '@internal/mongo-lowering';
import type { AnyMongoDdlCommand } from '@internal/mongo-query-ast/control';
import {
  AggregateCommand,
  type AnyMongoCommand,
  MongoAggCond,
  type MongoAggExpr,
  MongoAggFieldRef,
  MongoAggLiteral,
  MongoAggMap,
  MongoAggOperator,
  MongoExprFilter,
  MongoProjectStage,
  type MongoQueryPlan,
} from '@internal/mongo-query-ast/execution';
import { fn } from '@internal/mongo-query-builder';
import { collection } from '@internal/mongo-query-builder/contract-free';
import type { MongoSchemaIR, UnfinishedMigrationSummary } from '@internal/mongo-schema-ir';
import { MongoParamRef, type MongoValue } from '@internal/mongo-value';
import {
  PRISMA_COLLECTION_NAMES,
  PRISMA_COLLECTIONS_LOCATIONS,
  PRISMA_CONFIG_DOCUMENT_ID,
} from '@internal/target-mongo/prisma-collections';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { isStructuredError } from '@internal/utils/structured-error';
import { type Document, MongoServerError, ObjectId } from 'mongodb';
import { createMongoAdapter } from '../../mongo-adapter';
import { introspectSchema } from '../introspect-schema';
import type {
  ConfigDocShape,
  LedgerDocShape,
  SignatureDocShape,
} from '../prisma-collection-documents';
import { ensurePrismaContractSpaceNotBehind } from '../prisma-collections-state';
import {
  MONGO_DATABASE_CONFIG_LOCATION,
  MONGO_LEDGER_COLLECTION,
  MONGO_SIGNATURE_COLLECTION,
  parseMongoSignatureDocSafely,
  parseUnfinishedMigration,
  recordOwnerOf,
  UNFINISHED_MIGRATION_FORM,
} from '../signature-ledger';
import { MongoInspectionExecutor } from './inspection-executor';
import { extractDb, requireMongoControlDriver } from './mongo-control-driver';

function policiesDocument(policies: DatabasePolicies): MongoValue {
  const stored = storedDatabasePolicies(policies);
  return { change: stored.change, dataProtection: { ...stored.dataProtection } };
}

const POLICIES_PATH = 'policies';

const DUPLICATE_KEY = 11000;

function isDuplicateKeyError(error: unknown): boolean {
  return error instanceof MongoServerError && error.code === DUPLICATE_KEY;
}

function typeOf(path: string): MongoAggExpr {
  return MongoAggOperator.of('$type', MongoAggFieldRef.of(path));
}

/**
 * Holds while `path` is missing, or is an object carrying no key outside `keys`: the framework parser
 * rejects any other key, so a signature with one does not hold the checked policies.
 */
function missingOrObjectOf(path: string, keys: readonly string[]): MongoAggExpr {
  const keysAtPath = MongoAggMap.of(
    MongoAggOperator.of('$objectToArray', MongoAggFieldRef.of(path)),
    MongoAggFieldRef.of('$entry.k'),
    'entry',
  );
  return MongoAggCond.of(
    MongoAggOperator.of('$eq', [typeOf(path), MongoAggLiteral.of('object')]),
    MongoAggOperator.of('$setIsSubset', [keysAtPath, MongoAggLiteral.of([...keys])]),
    MongoAggOperator.of('$eq', [typeOf(path), MongoAggLiteral.of('missing')]),
  );
}

function missingWhenDefault(path: string, isDefault: boolean): MongoAggExpr {
  return isDefault
    ? MongoAggOperator.of('$eq', [typeOf(path), MongoAggLiteral.of('missing')])
    : MongoAggLiteral.of(false);
}

function settingHolds(path: string, value: string, defaultValue: string): MongoAggExpr {
  return MongoAggOperator.of('$or', [
    MongoAggOperator.of('$eq', [MongoAggFieldRef.of(path), MongoAggLiteral.of(value)]),
    missingWhenDefault(path, value === defaultValue),
  ]);
}

function sameStrategies(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((strategy) => right.has(strategy));
}

/**
 * An aggregation predicate that holds while the config document's `policies` reads as `checkedPolicies`,
 * however it is stored. It follows the framework parser and its defaults: no key outside
 * {@link DATABASE_POLICIES_KEYS} and {@link DATA_PROTECTION_KEYS}, `change` compared as a set, each
 * data protection setting by value, and an absent setting matching only its default.
 */
function policiesHoldExpr(checkedPolicies: DatabasePolicies): MongoAggExpr {
  const changePath = `${POLICIES_PATH}.change`;
  const dataProtectionPath = `${POLICIES_PATH}.dataProtection`;
  const defaults = DEFAULT_DATABASE_POLICIES;
  const { change, dataProtection } = checkedPolicies;
  return MongoAggOperator.of('$and', [
    missingOrObjectOf(POLICIES_PATH, DATABASE_POLICIES_KEYS),
    MongoAggCond.of(
      MongoAggOperator.of('$isArray', MongoAggFieldRef.of(changePath)),
      MongoAggOperator.of('$setEquals', [
        MongoAggFieldRef.of(changePath),
        MongoAggLiteral.of([...change]),
      ]),
      missingWhenDefault(changePath, sameStrategies(change, defaults.change)),
    ),
    missingOrObjectOf(dataProtectionPath, DATA_PROTECTION_KEYS),
    ...DATA_PROTECTION_KEYS.map((key) =>
      settingHolds(
        `${dataProtectionPath}.${key}`,
        dataProtection[key],
        defaults.dataProtection[key],
      ),
    ),
  ]);
}

/**
 * Mongo control adapter for control-plane operations like introspection and the reads and writes of Prisma's own collections. Implements the family-level `MongoControlAdapter` SPI. Every read and write of a document builds a canonical command inline via the contract-free fluent builder and dispatches it through the family adapter's lowering path (`createMongoAdapter().lower(plan, {})`) onto the Mongo wire transport (`driver.execute(wireCommand)`), the same route SQL signature and ledger operations take through `adapter.lower()` → `driver.query()`. Listing collections, which the builder has no command for, goes to the driver's database directly, as introspection does.
 */
/** The `_id` of a ledger entry, the same for every write of the same migration from the same starting point after the same ledger entry. */
function ledgerEntryId(parts: readonly string[]): ObjectId {
  return new ObjectId(createHash('sha256').update(parts.join('\0')).digest('hex').slice(0, 24));
}

const RECORD = 'unfinishedMigration';

const SIGNATURE_FIELDS = {
  _id: 1,
  storageHash: 1,
  profileHash: 1,
  invariants: 1,
  updatedAt: 1,
} as const;

/** `command` with only `fields` in its documents: no read of a signature brings the record along unasked. */
function withFields(
  { collection: name, pipeline }: AggregateCommand,
  fields: Readonly<Record<string, 1>>,
): AggregateCommand {
  return new AggregateCommand(name, [...pipeline, new MongoProjectStage({ ...fields })]);
}

/** Holds while the document's record of an unfinished migration belongs to `owner`, or, for `null`, while it has none in force. */
function recordBelongsTo(owner: string | null): MongoAggExpr {
  const inForce = MongoAggOperator.of('$eq', [
    MongoAggFieldRef.of(`${RECORD}.signedAt`),
    MongoAggFieldRef.of('updatedAt'),
  ]);
  return owner === null
    ? MongoAggOperator.of('$not', [inForce])
    : MongoAggOperator.of('$and', [
        inForce,
        MongoAggOperator.of('$eq', [
          MongoAggFieldRef.of(`${RECORD}.run`),
          MongoAggLiteral.of(owner),
        ]),
      ]);
}

/** The record as it is stored. `undefined` fields are left out, since MongoDB would store them as `null`. */
function storedRecord(unfinished: UnfinishedMigration): Readonly<Record<string, MongoValue>> {
  const { run, migration, operations, collections } = unfinished;
  return {
    form: UNFINISHED_MIGRATION_FORM,
    run,
    migration: { name: migration.name, from: migration.from, to: migration.to },
    operations: operations.map(storedOperation),
    collections: collections.map(({ name, uuid }) => ({ name, uuid })),
  };
}

function storedOperation({ id, hash, commands, unchecked }: FinishedOperation): MongoValue {
  return {
    id,
    hash,
    commands: commands.map(({ kind, collection, to, copiesInto }) => ({
      kind,
      ...ifDefined('collection', collection),
      ...ifDefined('to', to),
      ...ifDefined(
        'copiesInto',
        copiesInto && {
          stage: copiesInto.stage,
          collection: copiesInto.collection,
          ...ifDefined('database', copiesInto.database),
        },
      ),
    })),
    unchecked,
  };
}

const MONGO_UNAUTHORIZED = 13;
const ATLAS_ERROR = 8000;

/** Whether the server refused a read because the user has no right to it. Atlas answers many errors with one code, and says it in the text. */
function isReadRefused(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code: unknown = Reflect.get(error, 'code');
  return (
    code === MONGO_UNAUTHORIZED ||
    (code === ATLAS_ERROR && /not (allowed|authorized)/i.test(error.message))
  );
}

export class MongoControlAdapterImpl implements MongoControlAdapter<'mongo'> {
  readonly familyId = 'mongo' as const;
  readonly targetId = 'mongo' as const;
  readonly signatureLocation: string = MONGO_SIGNATURE_COLLECTION;
  readonly databaseConfigLocation: string = MONGO_DATABASE_CONFIG_LOCATION;
  readonly #adapter: MongoAdapter;
  readonly #signatures = collection<SignatureDocShape>(PRISMA_COLLECTION_NAMES.signatures);
  readonly #config = collection<ConfigDocShape>(PRISMA_COLLECTION_NAMES.config);
  readonly #ledger = collection<LedgerDocShape>(PRISMA_COLLECTION_NAMES.ledger);
  /** When this adapter last wrote a ledger entry: each entry it writes is later, so entries one run writes keep their order when the ledger is read by time. */
  #lastAppliedAt = 0;

  constructor(codecs?: MongoCodecRegistry) {
    this.#adapter = createMongoAdapter(codecs);
  }

  async #execute(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    command: AnyMongoCommand,
  ): Promise<Document[]> {
    const plan: MongoQueryPlan = {
      collection: command.collection,
      command,
      meta: { target: 'mongo', targetFamily: 'mongo', storageHash: '', lane: 'control' },
    };
    const wireCommand = await this.#adapter.lower(plan, {});
    const rows: Document[] = [];
    for await (const row of requireMongoControlDriver(driver).execute<Document>(wireCommand)) {
      rows.push(row);
    }
    return rows;
  }

  async executeDdl(driver: MongoQueryable, command: AnyMongoDdlCommand): Promise<void> {
    const wire = await this.#adapter.lower({ command }, {});
    await driver.run(wire);
  }

  /**
   * Server-side invariant-merge aggregation expression:
   * `$sortArray({ input: $setUnion([$ifNull('$invariants', []), incoming]), sortBy: 1 })`.
   *
   * Built through the typed agg-expr layer — `fn.setUnion` plus the generic
   * `MongoAggOperator` for `$ifNull` / `$sortArray` (neither has a named `fn`
   * helper). Returns a `MongoAggOperator` that is passed directly to
   * `f.stage.set({ invariants: ... })` in the update pipeline.
   */
  #invariantMergeExpr(incoming: readonly string[]): MongoAggOperator {
    const existingOrEmpty = MongoAggOperator.of('$ifNull', [
      MongoAggFieldRef.of('invariants'),
      MongoAggLiteral.of([]),
    ]);
    const merged = fn.setUnion(
      { _field: { codecId: 'mongo/array@1', nullable: false }, node: existingOrEmpty },
      {
        _field: { codecId: 'mongo/array@1', nullable: false },
        node: MongoAggLiteral.of([...incoming]),
      },
    );
    return MongoAggOperator.of('$sortArray', { input: merged.node, sortBy: MongoAggLiteral.of(1) });
  }

  async missingPrismaCollections(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
  ): Promise<readonly string[]> {
    const names = Object.values(PRISMA_COLLECTION_NAMES);
    const listed = await extractDb(driver)
      .listCollections({ name: { $in: names } }, { nameOnly: true })
      .toArray();
    const present = new Set(listed.map(({ name }) => name));
    return names.filter((name) => !present.has(name));
  }

  async readSignature(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    space: string,
  ): Promise<ContractSignatureRecord | null> {
    const doc = await this.#readSignatureDocument(driver, space);
    return doc === undefined ? null : parseMongoSignatureDocSafely(doc, space);
  }

  async #readSignatureDocument(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    space: string,
    further: Readonly<Record<string, 1>> = {},
  ): Promise<Document | undefined> {
    const [doc] = await withSignatureReadErrorHandling(
      async () => {
        await ensurePrismaContractSpaceNotBehind(extractDb(driver), space);
        return this.#execute(
          driver,
          withFields(
            this.#signatures
              .aggregate()
              .match((f) => f._id.eq(space))
              .limit(1)
              .build(),
            { ...SIGNATURE_FIELDS, ...further },
          ),
        );
      },
      { space, signatureLocation: MONGO_SIGNATURE_COLLECTION },
    );
    return doc;
  }

  async readDatabaseConfig(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
  ): Promise<DatabaseConfigRecord> {
    try {
      await ensurePrismaContractSpaceNotBehind(extractDb(driver), undefined);
      const [doc] = await this.#readConfig(driver);
      return { policies: doc?.['policies'] };
    } catch (error) {
      if (isStructuredError(error)) throw error;
      throw errorDatabasePoliciesReadFailed({
        why: error instanceof Error ? error.message : String(error),
        databaseConfigLocation: MONGO_DATABASE_CONFIG_LOCATION,
        cause: error,
      });
    }
  }

  #readConfig(driver: ControlDriverInstance<'mongo', 'mongo'>): Promise<Document[]> {
    return this.#execute(
      driver,
      this.#config
        .aggregate()
        .match((f) => f._id.eq(PRISMA_CONFIG_DOCUMENT_ID))
        .limit(1)
        .build(),
    );
  }

  async readAllSignatures(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
  ): Promise<ReadonlyMap<string, ContractSignatureRecord>> {
    const docs = await withSignatureReadErrorHandling(
      async () => {
        await ensurePrismaContractSpaceNotBehind(extractDb(driver), undefined);
        return this.#execute(
          driver,
          withFields(
            this.#signatures
              .aggregate()
              .match((f) => f._id.type('string'))
              .build(),
            SIGNATURE_FIELDS,
          ),
        );
      },
      { space: APP_SPACE_ID, signatureLocation: MONGO_SIGNATURE_COLLECTION },
    );
    const out = new Map<string, ContractSignatureRecord>();
    for (const doc of docs) {
      const space = String(doc['_id']);
      out.set(space, parseMongoSignatureDocSafely(doc, space));
    }
    return out;
  }

  async initSignature(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    space: string,
    destination: ContractSignatureInsert,
  ): Promise<boolean> {
    const document: Record<string, MongoValue> = {
      _id: space,
      storageHash: destination.storageHash,
      profileHash: destination.profileHash,
      invariants: [...(destination.invariants ?? [])],
      updatedAt: new Date(),
    };
    const missing = await this.missingPrismaCollections(driver);
    if (missing.length > 0) {
      throw errorPrismaCollectionsMissing({
        missing,
        locations: PRISMA_COLLECTIONS_LOCATIONS,
        signatureLocation: this.signatureLocation,
      });
    }
    try {
      await this.#execute(driver, this.#signatures.insertOne(document));
      return true;
    } catch (error) {
      if (isDuplicateKeyError(error)) return false;
      throw error;
    }
  }

  async updateSignature(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    space: string,
    expected: SignatureExpectation,
    destination: ContractSignatureInsert,
  ): Promise<boolean> {
    const { invariants } = destination;
    const fields: Record<string, MongoAggExpr> = {
      storageHash: MongoAggLiteral.of(destination.storageHash),
      profileHash: MongoAggLiteral.of(destination.profileHash),
      updatedAt: MongoAggLiteral.of(new Date()),
      ...ifDefined(
        'invariants',
        invariants === undefined ? undefined : this.#invariantMergeExpr(invariants),
      ),
    };
    const { profileHash, recordOwner } = expected;
    const atHash = this.#signatures
      .match((f) => f._id.eq(space))
      .match((f) => f.storageHash.eq(expected.storageHash));
    const atHashes =
      profileHash === undefined ? atHash : atHash.match((f) => f.profileHash.eq(profileHash));
    const atExpected =
      recordOwner === undefined
        ? atHashes
        : atHashes.match(() => MongoExprFilter.of(recordBelongsTo(recordOwner)));
    const docs = await this.#execute(
      driver,
      atExpected.findOneAndUpdate((f) => [f.stage.set(fields), f.stage.unset(RECORD)], {
        upsert: false,
      }),
    );
    return docs.length > 0;
  }

  async readSignatureWithRecordOwner(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    space: string,
  ): Promise<SignatureWithRecordOwner> {
    const doc = await this.#readSignatureDocument(driver, space, {
      [`${RECORD}.run`]: 1,
      [`${RECORD}.signedAt`]: 1,
    });
    return {
      signature: doc === undefined ? null : parseMongoSignatureDocSafely(doc, space),
      recordOwner: recordOwnerOf(doc),
    };
  }

  async readUnfinishedMigration(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    space: string,
  ): Promise<UnfinishedMigrationRead> {
    return parseUnfinishedMigration(
      await this.#readSignatureDocument(driver, space, { [RECORD]: 1 }),
    );
  }

  async initUnfinishedMigration(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    space: string,
    unfinished: UnfinishedMigration,
    profileHash: string,
  ): Promise<boolean> {
    const updatedAt = new Date();
    try {
      await this.#execute(
        driver,
        this.#signatures.insertOne({
          _id: space,
          storageHash: unfinished.migration.from,
          profileHash,
          invariants: [],
          updatedAt,
          [RECORD]: { ...storedRecord(unfinished), signedAt: updatedAt },
        }),
      );
      return true;
    } catch (error) {
      if (isDuplicateKeyError(error)) return false;
      throw error;
    }
  }

  async writeUnfinishedMigration(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    space: string,
    expected: { readonly storageHash: string; readonly recordOwner: string | null },
    unfinished: UnfinishedMigration,
  ): Promise<boolean> {
    const docs = await this.#execute(
      driver,
      this.#signatures
        .match((f) => f._id.eq(space))
        .match((f) => f.storageHash.eq(expected.storageHash))
        .match(() => MongoExprFilter.of(recordBelongsTo(expected.recordOwner)))
        .findOneAndUpdate(
          (f) => [
            f.stage.set({ [RECORD]: MongoAggLiteral.of(storedRecord(unfinished)) }),
            f.stage.set({ [`${RECORD}.signedAt`]: MongoAggFieldRef.of('updatedAt') }),
          ],
          { upsert: false },
        ),
    );
    return docs.length > 0;
  }

  async addFinishedOperation(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    space: string,
    expected: { readonly storageHash: string; readonly recordOwner: string },
    operation: FinishedOperation,
    collections: readonly CollectionIdentity[],
  ): Promise<boolean> {
    const docs = await this.#execute(
      driver,
      this.#signatures
        .match((f) => f._id.eq(space))
        .match((f) => f.storageHash.eq(expected.storageHash))
        .match(() => MongoExprFilter.of(recordBelongsTo(expected.recordOwner)))
        .findOneAndUpdate(
          (f) => [
            f.stage.set({
              [`${RECORD}.operations`]: MongoAggOperator.of('$concatArrays', [
                MongoAggFieldRef.of(`${RECORD}.operations`),
                MongoAggLiteral.of([storedOperation(operation)]),
              ]),
              [`${RECORD}.collections`]: MongoAggLiteral.of(
                collections.map(({ name, uuid }) => ({ name, uuid })),
              ),
            }),
          ],
          { upsert: false },
        ),
    );
    return docs.length > 0;
  }

  async takeOverUnfinishedMigration(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    space: string,
    from: string,
    run: string,
  ): Promise<UnfinishedMigrationRead> {
    const [doc] = await this.#execute(
      driver,
      this.#signatures
        .match((f) => f._id.eq(space))
        .match(() => MongoExprFilter.of(recordBelongsTo(from)))
        .findOneAndUpdate((f) => [f.stage.set({ [`${RECORD}.run`]: MongoAggLiteral.of(run) })], {
          upsert: false,
        }),
    );
    return parseUnfinishedMigration(doc);
  }

  async deleteSignature(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    space: string,
    storageHash: string,
  ): Promise<boolean> {
    const [result] = await this.#execute(
      driver,
      this.#signatures
        .match((f) => f._id.eq(space))
        .match((f) => f.storageHash.eq(storageHash))
        .match(() => MongoExprFilter.of(recordBelongsTo(null)))
        .deleteOne(),
    );
    return result?.['deletedCount'] === 1;
  }

  async recordDatabasePolicies(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    policies: DatabasePolicies,
    checkedPolicies: DatabasePolicies | undefined,
  ): Promise<boolean> {
    const stored = MongoAggLiteral.of(policiesDocument(policies));
    const atConfig = this.#config.match((f) => f._id.eq(PRISMA_CONFIG_DOCUMENT_ID));
    if (checkedPolicies === undefined) {
      await this.#execute(
        driver,
        atConfig.findOneAndUpdate((f) => [f.stage.set({ [POLICIES_PATH]: stored })], {
          upsert: true,
        }),
      );
      return true;
    }
    const swapped = await this.#execute(
      driver,
      atConfig
        .match(() => MongoExprFilter.of(policiesHoldExpr(checkedPolicies)))
        .findOneAndUpdate((f) => [f.stage.set({ [POLICIES_PATH]: stored })], { upsert: false }),
    );
    if (swapped.length > 0) return true;
    if ((await this.#readConfig(driver)).length > 0) return false;
    if (compareDatabasePolicies({ policies: undefined }, checkedPolicies).kind !== 'held') {
      return false;
    }
    try {
      await this.#execute(
        driver,
        this.#config.insertOne({
          _id: PRISMA_CONFIG_DOCUMENT_ID,
          policies: policiesDocument(policies),
        }),
      );
      return true;
    } catch (error) {
      if (isDuplicateKeyError(error)) return false;
      throw error;
    }
  }

  async writeLedgerEntries(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    space: string,
    startedFrom: string | null,
    entries: readonly LedgerEntryInsert[],
  ): Promise<void> {
    const reachedStart = await this.#latestLedgerEntryReaching(driver, space, startedFrom);
    for (const entry of entries) {
      const document: Record<string, MongoValue> = {
        _id: MongoParamRef.of(
          ledgerEntryId([
            space,
            reachedStart,
            startedFrom ?? 'none',
            entry.from,
            entry.to,
            entry.migrationHash,
          ]),
        ),
        space,
        from: entry.from,
        to: entry.to,
        migrationName: entry.migrationName,
        migrationHash: entry.migrationHash,
        operations: blindCast<ReadonlyArray<MongoValue>, 'ledger operation docs are BSON values'>(
          entry.operations,
        ),
        appliedAt: this.#nextAppliedAt(),
      };
      try {
        await this.#execute(driver, this.#ledger.insertOne(document));
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
      }
    }
  }

  /** The `_id` of the latest ledger entry of `space` that arrives at `storageHash` from elsewhere, or `none`: the entry that recorded reaching where a run starts, which a later run from the same signature finds again. A self-edge's entry starts where it ends, so it is not an arrival: a run retried after its self-edge's signature write failed finds the same arrival as before. */
  async #latestLedgerEntryReaching(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    space: string,
    storageHash: string | null,
  ): Promise<string> {
    if (storageHash === null) return 'none';
    const [latest] = await this.#execute(
      driver,
      this.#ledger
        .aggregate()
        .match((f) => f.space.eq(space))
        .match((f) => f.to.eq(storageHash))
        .match((f) => f.from.ne(storageHash))
        .sort({ appliedAt: -1, _id: -1 })
        .limit(1)
        .build(),
    );
    return latest === undefined ? 'none' : String(latest['_id']);
  }

  #nextAppliedAt(): Date {
    this.#lastAppliedAt = Math.max(Date.now(), this.#lastAppliedAt + 1);
    return new Date(this.#lastAppliedAt);
  }

  async readLedger(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    space?: string,
  ): Promise<readonly LedgerEntryRecord[]> {
    const chain = this.#ledger.aggregate();
    const command =
      space === undefined
        ? chain.sort({ appliedAt: 1, _id: 1 }).build()
        : chain
            .match((f) => f.space.eq(space))
            .sort({ appliedAt: 1, _id: 1 })
            .build();
    const docs = await withLedgerReadErrorHandling(
      async () => {
        await ensurePrismaContractSpaceNotBehind(extractDb(driver), space);
        return this.#execute(driver, command);
      },
      { space, ledgerLocation: MONGO_LEDGER_COLLECTION },
    );

    const entries: LedgerEntryRecord[] = [];
    for (const doc of docs) {
      const migrationName = doc['migrationName'];
      const migrationHash = doc['migrationHash'];
      const from = doc['from'];
      const to = doc['to'];
      const docSpace = doc['space'];
      if (typeof migrationName !== 'string' || typeof migrationHash !== 'string') {
        continue;
      }
      if (typeof from !== 'string' || typeof to !== 'string') {
        continue;
      }
      if (typeof docSpace !== 'string') {
        continue;
      }
      const appliedAt = doc['appliedAt'];
      const appliedAtDate =
        appliedAt instanceof Date
          ? appliedAt
          : appliedAt !== undefined
            ? new Date(String(appliedAt))
            : new Date();
      const operations = doc['operations'];
      const opList = Array.isArray(operations) ? operations : [];
      entries.push({
        space: docSpace,
        migrationName,
        migrationHash,
        from: ledgerOriginFromStored(from),
        to,
        appliedAt: appliedAtDate,
        operationCount: opList.length,
      });
    }
    return entries;
  }

  /** The unfinished migrations of every contract space. A record that cannot be read is one, too. None when the server refuses the read: `contract infer` and `db schema` work without the right to it, and a command that changes or signs the database reads the signatures itself, and fails there. */
  async #unfinishedMigrations(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
  ): Promise<readonly UnfinishedMigrationSummary[]> {
    const docs = await this.#execute(
      driver,
      withFields(
        this.#signatures
          .aggregate()
          .match((f) => f._id.type('string'))
          .build(),
        { _id: 1, updatedAt: 1, [RECORD]: 1 },
      ),
    ).catch((error: unknown) => {
      if (isReadRefused(error)) return [];
      throw error;
    });
    return docs.flatMap((doc): readonly UnfinishedMigrationSummary[] => {
      if (recordOwnerOf(doc) === null) return [];
      const space = String(doc['_id']);
      try {
        const summary = unfinishedMigrationSummary(space, parseUnfinishedMigration(doc));
        return summary === undefined ? [] : [summary];
      } catch (error) {
        if (!isStructuredError(error)) throw error;
        return [{ space, damaged: true, finishedOperations: [] }];
      }
    });
  }

  async introspectSchema(driver: ControlDriverInstance<'mongo', 'mongo'>): Promise<MongoSchemaIR> {
    return introspectSchema(extractDb(driver), await this.#unfinishedMigrations(driver));
  }

  createRunnerDependencies(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
  ): MongoRunnerDependencies {
    const controlDriver = requireMongoControlDriver(driver);
    return {
      inspectionExecutor: new MongoInspectionExecutor(controlDriver.db),
      adapter: this.#adapter,
      driver: controlDriver,
      executeDdl: (command) => this.executeDdl(controlDriver, command),
      prismaCollectionOps: {
        signatureLocation: this.signatureLocation,
        databaseConfigLocation: this.databaseConfigLocation,
        missingPrismaCollections: () => this.missingPrismaCollections(controlDriver),
        readSignature: (space) => this.readSignature(controlDriver, space),
        readDatabaseConfig: () => this.readDatabaseConfig(controlDriver),
        initSignature: (space, destination) =>
          this.initSignature(controlDriver, space, destination),
        updateSignature: (space, expected, destination) =>
          this.updateSignature(controlDriver, space, expected, destination),
        readSignatureWithRecordOwner: (space) =>
          this.readSignatureWithRecordOwner(controlDriver, space),
        readUnfinishedMigration: (space) => this.readUnfinishedMigration(controlDriver, space),
        initUnfinishedMigration: (space, unfinished, profileHash) =>
          this.initUnfinishedMigration(controlDriver, space, unfinished, profileHash),
        writeUnfinishedMigration: (space, expected, unfinished) =>
          this.writeUnfinishedMigration(controlDriver, space, expected, unfinished),
        addFinishedOperation: (space, expected, operation, collections) =>
          this.addFinishedOperation(controlDriver, space, expected, operation, collections),
        takeOverUnfinishedMigration: (space, from, run) =>
          this.takeOverUnfinishedMigration(controlDriver, space, from, run),
        deleteSignature: (space, storageHash) =>
          this.deleteSignature(controlDriver, space, storageHash),
        recordDatabasePolicies: (policies, checkedPolicies) =>
          this.recordDatabasePolicies(controlDriver, policies, checkedPolicies),
        writeLedgerEntries: (space, startedFrom, entries) =>
          this.writeLedgerEntries(controlDriver, space, startedFrom, entries),
      },
      introspectSchema: () => this.introspectSchema(controlDriver),
    };
  }
}
