import type { ContractMarkerRecord, LedgerEntryRecord } from '@internal/contract/types';
import { withMarkerReadErrorHandling } from '@internal/errors/execution';
import type {
  MongoControlAdapter,
  MongoRunnerDependencies,
} from '@internal/family-mongo/control-adapter';
import {
  APP_SPACE_ID,
  type ControlDriverInstance,
  DATA_PROTECTION_KEYS,
  DATABASE_POLICIES_KEYS,
  DATABASE_POLICIES_META_KEY,
  type DatabaseConfigRecord,
  type DatabasePolicies,
  DEFAULT_DATABASE_POLICIES,
  type MarkerDestination,
  storedDatabasePolicies,
} from '@internal/framework-components/control';
import { ledgerOriginFromStored } from '@internal/migration-tools/ledger-origin';
import type { MongoCodecRegistry } from '@internal/mongo-codec';
import type { MongoAdapter, MongoQueryable } from '@internal/mongo-lowering';
import type { AnyMongoDdlCommand } from '@internal/mongo-query-ast/control';
import {
  type AnyMongoCommand,
  MongoAggCond,
  type MongoAggExpr,
  MongoAggFieldRef,
  MongoAggLiteral,
  MongoAggMap,
  MongoAggOperator,
  MongoExprFilter,
  type MongoQueryPlan,
} from '@internal/mongo-query-ast/execution';
import { expr, fn } from '@internal/mongo-query-builder';
import { collection } from '@internal/mongo-query-builder/contract-free';
import type { MongoSchemaIR } from '@internal/mongo-schema-ir';
import type { MongoValue } from '@internal/mongo-value';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import type { Document } from 'mongodb';
import { createMongoAdapter } from '../../mongo-adapter';
import { describeReceivedValue, mongoAdapterError } from '../errors';
import { introspectSchema } from '../introspect-schema';
import {
  MONGO_LEDGER_COLLECTION,
  MONGO_MARKER_COLLECTION,
  parseMongoMarkerDocSafely,
} from '../marker-ledger';
import { MARKER_LEDGER_COLLECTION, type MarkerLedgerDocShape } from '../marker-ledger-collection';
import { MongoInspectionExecutor } from './inspection-executor';
import { extractDb, isMongoControlDriver, requireMongoControlDriver } from './mongo-control-driver';

function policiesDocument(policies: DatabasePolicies): MongoValue {
  const stored = storedDatabasePolicies(policies);
  return { change: stored.change, dataProtection: { ...stored.dataProtection } };
}

const POLICIES_PATH = `meta.${DATABASE_POLICIES_META_KEY}`;

function typeOf(path: string): MongoAggExpr {
  return MongoAggOperator.of('$type', MongoAggFieldRef.of(path));
}

/**
 * Holds while `path` is missing, or is an object carrying no key outside `keys`: the framework parser
 * rejects any other key, so a marker with one does not hold the checked policies.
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
 * An aggregation predicate that holds while the marker's `meta.policies` reads as `checkedPolicies`,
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
 * Mongo control adapter for control-plane operations like introspection
 * and marker-ledger CAS. Implements the family-level `MongoControlAdapter`
 * SPI. Every marker/ledger operation builds a canonical command inline via
 * the contract-free fluent builder and dispatches it through the family
 * adapter's lowering path (`createMongoAdapter().lower(plan, {})`) onto the
 * Mongo wire transport (`driver.execute(wireCommand)`) — the same route SQL
 * marker/ledger ops take through `adapter.lower()` → `driver.query()`.
 */
export class MongoControlAdapterImpl implements MongoControlAdapter<'mongo'> {
  readonly familyId = 'mongo' as const;
  readonly targetId = 'mongo' as const;
  readonly markerLocation = MONGO_MARKER_COLLECTION;
  readonly databaseConfigLocation = `the application space's marker in ${MONGO_MARKER_COLLECTION}`;
  readonly #adapter: MongoAdapter;
  readonly #markerLedgerCollection = collection<MarkerLedgerDocShape>(MARKER_LEDGER_COLLECTION);

  constructor(codecs?: MongoCodecRegistry) {
    this.#adapter = createMongoAdapter(codecs);
  }

  async #execute(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    command: AnyMongoCommand,
  ): Promise<Document[]> {
    const plan: MongoQueryPlan = {
      collection: MARKER_LEDGER_COLLECTION,
      command,
      meta: { target: 'mongo', targetFamily: 'mongo', storageHash: '', lane: 'control' },
    };
    const wireCommand = await this.#adapter.lower(plan, {});
    if (!isMongoControlDriver(driver)) {
      throw mongoAdapterError(
        'CONFIG.VALIDATION_FAILED',
        'Mongo control adapter requires a Mongo control driver with an execute() transport. ' +
          'Provide a MongoControlDriver from `@internal/driver-mongo/control`.',
        { meta: { received: describeReceivedValue(driver) } },
      );
    }
    const rows: Document[] = [];
    for await (const row of driver.execute<Document>(wireCommand)) {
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

  async readMarker(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    space: string,
  ): Promise<ContractMarkerRecord | null> {
    const markerContext = { space, markerLocation: MONGO_MARKER_COLLECTION };
    const docs = await withMarkerReadErrorHandling(
      () =>
        this.#execute(
          driver,
          this.#markerLedgerCollection
            .aggregate()
            .match((f) => f._id.eq(space))
            .match((f) => f.space.eq(space))
            .limit(1)
            .build(),
        ),
      markerContext,
    );
    const doc = docs[0];
    if (!doc) return null;
    return parseMongoMarkerDocSafely(doc, space);
  }

  async readDatabaseConfig(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
  ): Promise<DatabaseConfigRecord> {
    const marker = await this.readMarker(driver, APP_SPACE_ID);
    return { policies: marker?.meta[DATABASE_POLICIES_META_KEY] };
  }

  async readAllMarkers(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
  ): Promise<ReadonlyMap<string, ContractMarkerRecord>> {
    const markerContext = { space: APP_SPACE_ID, markerLocation: MONGO_MARKER_COLLECTION };
    const docs = await withMarkerReadErrorHandling(
      () =>
        this.#execute(
          driver,
          this.#markerLedgerCollection
            .aggregate()
            .match((f) => f._id.type('string'))
            .match((f) => f.space.type('string'))
            .match((f) => expr(fn.eq(f._id, f.space)))
            .build(),
        ),
      markerContext,
    );
    const out = new Map<string, ContractMarkerRecord>();
    for (const doc of docs) {
      const space = doc['space'];
      /* v8 ignore next -- @preserve type-narrowing guard: the $match stage above filters on `space: { $type: 'string' }`, so this branch is unreachable at runtime. The check exists so the `out.set(space, ...)` call below can accept `string`. */
      if (typeof space !== 'string') continue;
      out.set(space, parseMongoMarkerDocSafely(doc, space));
    }
    return out;
  }

  async initMarker(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    space: string,
    destination: MarkerDestination,
  ): Promise<void> {
    const { databasePolicies } = destination;
    const document: Record<string, MongoValue> = {
      _id: space,
      space,
      storageHash: destination.storageHash,
      profileHash: destination.profileHash,
      contractJson: null,
      canonicalVersion: null,
      updatedAt: new Date(),
      appTag: null,
      meta:
        databasePolicies === undefined
          ? {}
          : { [DATABASE_POLICIES_META_KEY]: policiesDocument(databasePolicies) },
      invariants: [...(destination.invariants ?? [])],
    };
    await this.#execute(driver, this.#markerLedgerCollection.insertOne(document));
  }

  async updateMarker(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    space: string,
    expectedFrom: string,
    destination: MarkerDestination,
    checkedPolicies?: DatabasePolicies,
  ): Promise<boolean> {
    const { invariants, databasePolicies } = destination;
    const fields: Record<string, MongoAggExpr> = {
      storageHash: MongoAggLiteral.of(destination.storageHash),
      profileHash: MongoAggLiteral.of(destination.profileHash),
      updatedAt: MongoAggLiteral.of(new Date()),
      ...ifDefined(
        'invariants',
        invariants === undefined ? undefined : this.#invariantMergeExpr(invariants),
      ),
      ...ifDefined(
        POLICIES_PATH,
        databasePolicies === undefined
          ? undefined
          : MongoAggLiteral.of(policiesDocument(databasePolicies)),
      ),
    };
    const atExpectedHash = this.#markerLedgerCollection
      .match((f) => f._id.eq(space))
      .match((f) => f.space.eq(space))
      .match((f) => f.storageHash.eq(expectedFrom));
    const guarded =
      checkedPolicies === undefined
        ? atExpectedHash
        : atExpectedHash.match(() => MongoExprFilter.of(policiesHoldExpr(checkedPolicies)));
    const docs = await this.#execute(
      driver,
      guarded.findOneAndUpdate((f) => [f.stage.set(fields)], { upsert: false }),
    );
    return docs.length > 0;
  }

  async writeLedgerEntry(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    space: string,
    entry: {
      readonly edgeId: string;
      readonly from: string;
      readonly to: string;
      readonly migrationName: string;
      readonly migrationHash: string;
      readonly operations: readonly unknown[];
    },
  ): Promise<void> {
    const document: Record<string, MongoValue> = {
      type: 'ledger',
      space,
      edgeId: entry.edgeId,
      from: entry.from,
      to: entry.to,
      migrationName: entry.migrationName,
      migrationHash: entry.migrationHash,
      operations: blindCast<ReadonlyArray<MongoValue>, 'ledger operation docs are BSON values'>(
        entry.operations,
      ),
      appliedAt: new Date(),
    };
    await this.#execute(driver, this.#markerLedgerCollection.insertOne(document));
  }

  async readLedger(
    driver: ControlDriverInstance<'mongo', 'mongo'>,
    space?: string,
  ): Promise<readonly LedgerEntryRecord[]> {
    const ledgerContext = { space: space ?? '*', markerLocation: MONGO_LEDGER_COLLECTION };
    const chain = this.#markerLedgerCollection.aggregate().match((f) => f.type.eq('ledger'));
    const command =
      space === undefined
        ? chain.sort({ _id: 1 }).build()
        : chain
            .match((f) => f.space.eq(space))
            .sort({ _id: 1 })
            .build();
    const docs = await withMarkerReadErrorHandling(
      () => this.#execute(driver, command),
      ledgerContext,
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

  async introspectSchema(driver: ControlDriverInstance<'mongo', 'mongo'>): Promise<MongoSchemaIR> {
    return introspectSchema(extractDb(driver));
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
      markerOps: {
        markerLocation: this.markerLocation,
        databaseConfigLocation: this.databaseConfigLocation,
        readMarker: (space) => this.readMarker(controlDriver, space),
        readDatabaseConfig: () => this.readDatabaseConfig(controlDriver),
        initMarker: (space, destination) => this.initMarker(controlDriver, space, destination),
        updateMarker: (space, expectedFrom, destination, checkedPolicies) =>
          this.updateMarker(controlDriver, space, expectedFrom, destination, checkedPolicies),
        writeLedgerEntry: (space, entry) => this.writeLedgerEntry(controlDriver, space, entry),
      },
      introspectSchema: () => this.introspectSchema(controlDriver),
    };
  }
}
