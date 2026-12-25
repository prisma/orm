import type {
  MongoRunnerDependencies,
  PrismaCollectionOperations,
  UnfinishedMigration,
} from '@internal/family-mongo/control-adapter';
import type { CodecCallContext } from '@internal/framework-components/codec';
import type {
  MigrationOperationPolicy,
  MigrationPlan,
  MigrationRunnerExecutionChecks,
  MigrationRunnerFailure,
} from '@internal/framework-components/control';
import type { AggregateMigrationEdgeRef } from '@internal/migration-tools/aggregate';
import { buildFabricatedMigrationEdge } from '@internal/migration-tools/aggregate-planning';
import type { MongoContract } from '@internal/mongo-contract';
import type {
  MongoAdapter,
  MongoDdlPlan,
  MongoLoweredDraft,
  MongoQueryable,
} from '@internal/mongo-lowering';
import type {
  AnyMongoInspectionCommand,
  AnyMongoMigrationOperation,
  MongoInspectionCommandVisitor,
} from '@internal/mongo-query-ast/control';
import {
  AggregateCommand,
  MongoFieldFilter,
  MongoLimitStage,
  MongoMatchStage,
  type MongoQueryPlan,
  RawUpdateManyCommand,
} from '@internal/mongo-query-ast/execution';
import { MongoSchemaIR } from '@internal/mongo-schema-ir';
import type {
  AnyMongoDdlWireCommand,
  AnyMongoDmlWireCommand,
  AnyMongoWireCommand,
} from '@internal/mongo-wire';
import { ifDefined } from '@internal/utils/defined';
import { APP_UPGRADE_GUIDES_URL } from '@internal/utils/upgrade-guides';
import { serializeMongoOps } from '../src/core/migrations/mongo-ops-serializer';
import {
  MongoMigrationRunner,
  type MongoMigrationRunnerExecuteOptions,
} from '../src/core/migrations/mongo-runner';

export type Row = Record<string, unknown>;
export type WireCommand = AnyMongoWireCommand;

export const ALL_POLICY: MigrationOperationPolicy = {
  allowedOperationClasses: ['additive', 'widening', 'destructive', 'data'],
};

type RecordOps = Pick<
  PrismaCollectionOperations,
  | 'readSignatureWithRecordOwner'
  | 'readUnfinishedMigration'
  | 'initUnfinishedMigration'
  | 'writeUnfinishedMigration'
  | 'addFinishedOperation'
  | 'takeOverUnfinishedMigration'
  | 'removeUnfinishedMigration'
>;

/** The operations on the record of an unfinished migration, for a test that keeps the signature. `place` puts the document of a database without a signature in place. The record is in force while the signature is the one it was written with. */
export function recordOps(
  readSignature: PrismaCollectionOperations['readSignature'],
  place: (storageHash: string, profileHash: string) => void = () => {},
): RecordOps {
  let record: { readonly unfinished: UnfinishedMigration; readonly signature: string } | undefined;
  const inForce = async (space: string) =>
    JSON.stringify(await readSignature(space)) === record?.signature
      ? record?.unfinished
      : undefined;
  const write = async (space: string, unfinished: UnfinishedMigration) => {
    record = { unfinished, signature: JSON.stringify(await readSignature(space)) };
    return true;
  };
  const read = (unfinished: UnfinishedMigration | undefined) =>
    unfinished === undefined
      ? ({ kind: 'none' } as const)
      : ({ kind: 'found', unfinished } as const);
  return {
    readSignatureWithRecordOwner: async (space) => ({
      signature: await readSignature(space),
      recordOwner: (await inForce(space))?.run ?? null,
    }),
    readUnfinishedMigration: async (space) => read(await inForce(space)),
    initUnfinishedMigration: (space, unfinished, profileHash) => {
      place(unfinished.migration.from, profileHash);
      return write(space, unfinished);
    },
    writeUnfinishedMigration: (space, _expected, unfinished) => write(space, unfinished),
    addFinishedOperation: async (space, _expected, operation, collections) => {
      const current = await inForce(space);
      return (
        current !== undefined &&
        write(space, {
          ...current,
          operations: [...current.operations, operation],
          collections,
        })
      );
    },
    takeOverUnfinishedMigration: async (space, _from, run) => {
      const current = await inForce(space);
      if (current !== undefined) await write(space, { ...current, run });
      return read(await inForce(space));
    },
    removeUnfinishedMigration: async () => {
      record = undefined;
    },
  };
}

export const NOOP_SIGNATURE_OPS: PrismaCollectionOperations = {
  signatureLocation: 'prisma_signatures',
  databaseConfigLocation: 'the collection prisma_config',
  missingPrismaCollections: async () => [],
  readSignature: async () => null,
  readDatabaseConfig: async () => ({ policies: undefined }),
  initSignature: async () => true,
  updateSignature: async () => true,
  deleteSignature: async () => false,
  recordDatabasePolicies: async () => true,
  writeLedgerEntries: async () => {},
  ...recordOps(async () => null),
};

/** The signature operations of a database that keeps what the runner writes. */
export function rememberingSignatureOps(): PrismaCollectionOperations {
  let signature: Awaited<ReturnType<PrismaCollectionOperations['readSignature']>> = null;
  const write = async (
    destination: Parameters<PrismaCollectionOperations['initSignature']>[1],
  ): Promise<boolean> => {
    signature = {
      storageHash: destination.storageHash,
      profileHash: destination.profileHash,
      invariants: destination.invariants ?? [],
      updatedAt: new Date(0),
    };
    return true;
  };
  const readSignature = async () => signature;
  return {
    ...NOOP_SIGNATURE_OPS,
    readSignature,
    initSignature: (_space, destination) => write(destination),
    updateSignature: (_space, _expected, destination) => write(destination),
    ...recordOps(readSignature, (storageHash, profileHash) => {
      void write({ storageHash, profileHash });
    }),
  };
}

/** What a check that stops `db migrate` on a database without a signature says first. */
export const ADOPT_FIRST = `The database has no contract signature. If it was set up without db migrate and already matches the contract, adopt it with db sign, with the same --db and --config as this command. If a db migrate stopped on it, do not sign it, or the data changes that are left never run; if that was Prisma 8.0.1, first follow "mongo-recorded-migrations" in the upgrade instructions (${APP_UPGRADE_GUIDES_URL}). Otherwise go on as follows.`;

/** The same where the database's policies do not permit `db sign`. */
export const REPORT_FIRST = `The database has no contract signature. If it was set up without db migrate and already matches the contract, change nothing, and report it to whoever owns the database. If db migrate of Prisma 8.0.1 stopped on it, first follow "mongo-recorded-migrations" in the upgrade instructions (${APP_UPGRADE_GUIDES_URL}). Otherwise go on as follows.`;

export class EventLog {
  readonly entries: string[] = [];
  record(entry: string): void {
    this.entries.push(entry);
  }
}

export class StubMongoDriver implements MongoQueryable {
  readonly executeCalls: WireCommand[] = [];
  private readonly responses: Row[][] = [];
  private failure:
    | {
        readonly kind: WireCommand['kind'];
        readonly error: unknown;
        passes: number;
        readonly once: boolean;
        readonly when?: () => boolean;
      }
    | undefined;

  constructor(private readonly log?: EventLog) {}

  failUpdateManyWith(error: unknown): void {
    this.failure = { kind: 'updateMany', error, passes: 0, once: false };
  }

  /** Fails every aggregate after the first `passes`, which answer as usual. */
  failAggregateWith(error: unknown, passes = 0): void {
    this.failure = { kind: 'aggregate', error, passes, once: false };
  }

  /** Fails every aggregate whose plan, the last one `adapter` lowered, ends in `$out` or `$merge`. */
  failCopiesWith(error: unknown, adapter: StubMongoAdapter): void {
    const copying = () => {
      const command = adapter.loweredPlans.at(-1)?.command;
      const last =
        command !== undefined && 'pipeline' in command ? command.pipeline.at(-1) : undefined;
      return last !== undefined && ('$out' in last || '$merge' in last);
    };
    this.failure = { kind: 'aggregate', error, passes: 0, once: false, when: copying };
  }

  /** Fails only the next aggregate. */
  failNextAggregateWith(error: unknown): void {
    this.failure = { kind: 'aggregate', error, passes: 0, once: true };
  }

  queueResponse(rows: Row[]): void {
    this.responses.push(rows);
  }

  execute<R>(wireCommand: WireCommand): AsyncIterable<R> {
    this.executeCalls.push(wireCommand);
    this.log?.record(`dml:${wireCommand.kind}:${wireCommand.collection}`);
    let failure: unknown;
    if (
      this.failure !== undefined &&
      wireCommand.kind === this.failure.kind &&
      (this.failure.when?.() ?? true)
    ) {
      if (this.failure.passes > 0) this.failure.passes -= 1;
      else {
        failure = this.failure.error;
        if (this.failure.once) this.failure = undefined;
      }
    }
    const rows = failure === undefined ? (this.responses.shift() ?? []) : [];
    return (async function* () {
      if (failure !== undefined) throw failure;
      for (const row of rows) yield row as R;
    })();
  }

  async run(_wireCommand: WireCommand): Promise<void> {}

  async close(): Promise<void> {}
}

export type DmlWireCommand = AnyMongoDmlWireCommand;

export class StubMongoAdapter implements MongoAdapter {
  readonly loweredPlans: MongoQueryPlan[] = [];

  structuralLower(plan: MongoQueryPlan): MongoLoweredDraft {
    this.loweredPlans.push(plan);
    const kind = plan.command.kind;
    if (kind === 'aggregate' || kind === 'rawAggregate') {
      return { kind: 'aggregate', collection: plan.collection, pipeline: [] };
    }
    return {
      kind: 'updateMany',
      collection: plan.collection,
      filter: {},
      update: {},
      upsert: undefined,
    };
  }

  async resolveParams(draft: MongoLoweredDraft, _ctx: CodecCallContext): Promise<DmlWireCommand> {
    const wireKind =
      draft.kind === 'aggregate' || draft.kind === 'rawAggregate' ? 'aggregate' : 'updateMany';
    return { kind: wireKind, collection: draft.collection } as unknown as DmlWireCommand;
  }

  lower(plan: MongoDdlPlan, ctx: CodecCallContext): Promise<AnyMongoDdlWireCommand>;
  lower(plan: MongoQueryPlan, ctx: CodecCallContext): Promise<AnyMongoDmlWireCommand>;
  lower(plan: MongoQueryPlan | MongoDdlPlan, ctx: CodecCallContext): Promise<WireCommand> {
    if ('collection' in plan) {
      return this.resolveParams(this.structuralLower(plan), ctx);
    }
    const { command } = plan;
    return Promise.resolve({
      kind: command.kind,
      collection: command.collection,
    } as unknown as WireCommand);
  }
}

export class StubInspectionExecutor implements MongoInspectionCommandVisitor<Promise<Row[]>> {
  readonly calls: AnyMongoInspectionCommand[] = [];
  collections: Row[] = [];
  indexes: Row[] = [];

  async listIndexes(command: AnyMongoInspectionCommand): Promise<Row[]> {
    this.calls.push(command);
    return this.indexes;
  }
  async listCollections(command: AnyMongoInspectionCommand): Promise<Row[]> {
    this.calls.push(command);
    return this.collections;
  }
}

export const RUN_COLLECTION = 'users';
export const PLAN_META = {
  target: 'mongo' as const,
  storageHash: 'test',
  lane: 'mongo-raw',
};

export function makeCheckPlan(): MongoQueryPlan {
  return {
    collection: RUN_COLLECTION,
    command: new AggregateCommand(RUN_COLLECTION, [
      new MongoMatchStage(MongoFieldFilter.eq('status', null)),
      new MongoLimitStage(1),
    ]),
    meta: { ...PLAN_META, lane: 'mongo-pipeline' },
  };
}

export function makeWriteCheckPlan(): MongoQueryPlan {
  return {
    collection: RUN_COLLECTION,
    command: new RawUpdateManyCommand(
      RUN_COLLECTION,
      { status: { $exists: false } },
      { $set: { status: 'active' } },
    ),
    meta: PLAN_META,
  };
}

export function makeRunPlan(): MongoQueryPlan {
  return {
    collection: RUN_COLLECTION,
    command: new RawUpdateManyCommand(
      RUN_COLLECTION,
      { status: { $exists: false } },
      { $set: { status: 'active' } },
    ),
    meta: PLAN_META,
  };
}

export function serializedOperations(
  ops: readonly AnyMongoMigrationOperation[],
): readonly unknown[] {
  return JSON.parse(serializeMongoOps(ops)) as readonly unknown[];
}

export function makePlan(ops: readonly AnyMongoMigrationOperation[]): MigrationPlan {
  return {
    targetId: 'mongo',
    destination: { storageHash: 'dest' },
    // The runner's deserializer re-hydrates class instances from the JSON form,
    // so callers always hand it a pre-serialized operations list.
    operations: serializedOperations(ops) as unknown as MigrationPlan['operations'],
  };
}

export function synthEdges(plan: MigrationPlan): readonly AggregateMigrationEdgeRef[] {
  return [
    buildFabricatedMigrationEdge({
      currentSignatureStorageHash: plan.origin?.storageHash,
      destinationStorageHash: plan.destination.storageHash,
      operationCount: plan.operations.length,
    }),
  ];
}

/** A migration directory the operations come from, in the application's space unless `spaceId` names an extension's. */
export interface MigrationDirectory {
  readonly dirName: string;
  readonly spaceId?: string;
}

/** Runs `ops` as the operations of a migration on disk, as `db migrate` applies one; with no directory, `execute` runs them as `db update` does. */
export function executeFromMigrationDirectory(
  harness: Harness,
  ops: readonly AnyMongoMigrationOperation[],
  directory: MigrationDirectory,
  executionChecks?: MigrationRunnerExecutionChecks,
) {
  return execute(harness, ops, executionChecks, undefined, directory);
}

export interface Harness {
  readonly runner: MongoMigrationRunner;
  readonly deps: MongoRunnerDependencies;
  readonly driver: StubMongoDriver;
  readonly adapter: StubMongoAdapter;
  readonly inspectionExecutor: StubInspectionExecutor;
  readonly log: EventLog;
  readonly ddlCalls: string[];
}

export function makeHarness(
  options: {
    readonly ddlError?: unknown;
    readonly prismaCollectionOps?: PrismaCollectionOperations;
  } = {},
): Harness {
  const log = new EventLog();
  const driver = new StubMongoDriver(log);
  const adapter = new StubMongoAdapter();
  const inspectionExecutor = new StubInspectionExecutor();
  const ddlCalls: string[] = [];
  const deps: MongoRunnerDependencies = {
    inspectionExecutor,
    adapter,
    driver,
    executeDdl: async (command) => {
      ddlCalls.push(`ddl:${command.kind}:${command.collection}`);
      log.record(`ddl:${command.kind}:${command.collection}`);
      if (options.ddlError !== undefined) throw options.ddlError;
    },
    prismaCollectionOps: options.prismaCollectionOps ?? rememberingSignatureOps(),
    introspectSchema: async () => new MongoSchemaIR([], { fromDatabase: false }),
  };
  return {
    runner: new MongoMigrationRunner(deps),
    deps,
    driver,
    adapter,
    inspectionExecutor,
    log,
    ddlCalls,
  };
}

export function makeContract(profileHash: string): MongoContract {
  // The runner reads `profileHash` for signature writes and `storage` (via
  // `verifyMongoSchema → contractToMongoSchemaIR`) for post-apply
  // verification. Empty `collections` paired with the harness's empty
  // `introspectSchema` stub produces a passing verify.
  return {
    profileHash,
    storage: {
      storageHash: 'dest',
      namespaces: {
        unbound: {
          id: 'unbound',
          kind: 'mongo-namespace',
          entries: { collection: {} },
        },
      },
    },
  } as unknown as MongoContract;
}

export function failureFields(failure: MigrationRunnerFailure) {
  return {
    code: failure.code,
    message: failure.message,
    ...(failure.why === undefined ? {} : { why: failure.why }),
    meta: failure.meta,
  };
}

export async function execute(
  harness: Harness,
  ops: readonly AnyMongoMigrationOperation[],
  executionChecks?: MigrationRunnerExecutionChecks,
  callbacks?: MongoMigrationRunnerExecuteOptions['callbacks'],
  directory?: MigrationDirectory,
) {
  const plan = {
    ...makePlan(ops),
    ...ifDefined('spaceId', directory?.spaceId),
  };
  return harness.runner.execute({
    plan,
    migrationEdges: synthEdges(plan).map((edge) =>
      directory === undefined ? edge : { ...edge, dirName: directory.dirName },
    ),
    destinationContract: makeContract('dest'),
    policy: ALL_POLICY,
    frameworkComponents: [],
    ...(executionChecks ? { executionChecks } : {}),
    ...(callbacks ? { callbacks } : {}),
  });
}
