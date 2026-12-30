import type {
  MongoRunnerDependencies,
  PrismaCollectionOperations,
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
import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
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
};

type StoredSignature = Awaited<ReturnType<PrismaCollectionOperations['readSignature']>>;

/** A signature at the contract where the harness's plans start. */
export const SIGNED_AT_START: StoredSignature = {
  storageHash: EMPTY_CONTRACT_HASH,
  profileHash: 'dest',
  invariants: [],
  updatedAt: new Date(0),
};

/** The signature operations of a database that keeps what the runner writes. */
export function rememberingSignatureOps(
  initial: StoredSignature = null,
): PrismaCollectionOperations {
  let signature = initial;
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
  return {
    ...NOOP_SIGNATURE_OPS,
    readSignature: async () => signature,
    initSignature: (_space, destination) => write(destination),
    updateSignature: (_space, _expected, destination) => write(destination),
  };
}

const UPGRADE_SECTION = `"mongo-recorded-migrations" in the upgrade instructions (${APP_UPGRADE_GUIDES_URL}) covers that case.`;

/** What a check that stops `db migrate` on a database without a signature says first. */
export const NO_SIGNATURE = `The database has no contract signature. If an earlier db migrate stopped part way on it, migrations that finished may not be recorded, and running them again can delete documents. db sign compares only the schema, so there it can also record data changes that never ran. ${UPGRADE_SECTION}`;

/** The same where the database's policies do not permit `db sign`. */
export const NO_SIGNATURE_OR_SIGNING = `The database has no contract signature. If an earlier db migrate stopped part way on it, migrations that finished may not be recorded, and running them again can delete documents. ${UPGRADE_SECTION}`;

/** The same text of the contract space of an extension. */
export function ofSpace(space: string, text: string): string {
  return text.replace('The database has', `Contract space "${space}" has`);
}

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
    /** Whether the database has a contract signature, so that the CLI gives the steps after a failed check, and not the runner. */
    readonly signed?: boolean;
    readonly prismaCollectionOps?: PrismaCollectionOperations;
    readonly liveSchema?: MongoSchemaIR;
    readonly assertIndexBuildsReadable?: () => Promise<void>;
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
    prismaCollectionOps:
      options.prismaCollectionOps ??
      rememberingSignatureOps(options.signed === true ? SIGNED_AT_START : null),
    introspectSchema: async () =>
      options.liveSchema ?? new MongoSchemaIR([], { fromDatabase: false }),
    ...ifDefined('assertIndexBuildsReadable', options.assertIndexBuildsReadable),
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
