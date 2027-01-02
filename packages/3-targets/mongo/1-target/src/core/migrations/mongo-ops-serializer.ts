import type { PlanMeta } from '@internal/contract/types';
import { decodeBsonValues } from '@internal/family-mongo/migration';
import {
  APP_SPACE_ID,
  isPrismaContractSpace,
  type MigrationRunnerPerSpaceOptions,
} from '@internal/framework-components/control';
import {
  type AnyMongoDdlCommand,
  type AnyMongoInspectionCommand,
  type AnyMongoMigrationOperation,
  CollModCommand,
  CreateCollectionCommand,
  CreateIndexCommand,
  DropCollectionCommand,
  DropIndexCommand,
  ListCollectionsCommand,
  ListIndexesCommand,
  MongoAndExpr,
  type MongoDmlCheck,
  type MongoDmlOperation,
  MongoExistsExpr,
  MongoFieldFilter,
  type MongoFilterExpr,
  type MongoMigrationCheck,
  type MongoMigrationCheckSource,
  type MongoMigrationPlanOperation,
  type MongoMigrationStep,
  MongoNotExpr,
  MongoOrExpr,
  RenameCollectionCommand,
} from '@internal/mongo-query-ast/control';
import {
  AggregateCommand,
  type AnyMongoCommand,
  MongoAddFieldsStage,
  MongoLimitStage,
  MongoLookupStage,
  MongoMatchStage,
  MongoMergeStage,
  type MongoPipelineStage,
  MongoProjectStage,
  type MongoQueryPlan,
  MongoSortStage,
  type MongoUpdatePipelineStage,
  RawAggregateCommand,
  RawDeleteManyCommand,
  RawDeleteOneCommand,
  RawFindOneAndDeleteCommand,
  RawFindOneAndUpdateCommand,
  RawInsertManyCommand,
  RawInsertOneCommand,
  RawUpdateManyCommand,
  RawUpdateOneCommand,
} from '@internal/mongo-query-ast/execution';
import { bsonClassTag } from '@internal/mongo-value';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import {
  isStructuredError,
  type NextAction,
  type StructuredError,
} from '@internal/utils/structured-error';
import { type } from 'arktype';
import * as bson from 'bson';
import {
  type Advice,
  ASK_EXTENSION_AUTHOR,
  correctOrGoAround,
  mongoTargetError,
} from '../mongo-target-errors';

const IndexKeyDirection = type('1 | -1 | "text" | "2dsphere" | "2d" | "hashed"');
const IndexKeyJson = type({ '+': 'reject', field: 'string', direction: IndexKeyDirection });

const CollationJson = type({
  '+': 'reject',
  locale: 'string',
  'caseLevel?': 'boolean',
  'caseFirst?': 'string',
  'strength?': 'number',
  'numericOrdering?': 'boolean',
  'alternate?': 'string',
  'maxVariable?': 'string',
  'backwards?': 'boolean',
  'normalization?': 'boolean',
});

const CreateIndexJson = type({
  '+': 'reject',
  kind: '"createIndex"',
  collection: 'string',
  keys: IndexKeyJson.array().atLeastLength(1),
  'unique?': 'boolean',
  'sparse?': 'boolean',
  'expireAfterSeconds?': 'number',
  'partialFilterExpression?': 'Record<string, unknown>',
  'name?': 'string',
  'wildcardProjection?': 'Record<string, 0 | 1>',
  'collation?': CollationJson,
  'weights?': 'Record<string, number>',
  'default_language?': 'string',
  'language_override?': 'string',
});

const DropIndexJson = type({
  '+': 'reject',
  kind: '"dropIndex"',
  collection: 'string',
  name: 'string',
});

const CreateCollectionJson = type({
  '+': 'reject',
  kind: '"createCollection"',
  collection: 'string',
  'validator?': 'Record<string, unknown>',
  'validationLevel?': '"strict" | "moderate"',
  'validationAction?': '"error" | "warn"',
  'capped?': 'boolean',
  'size?': 'number',
  'max?': 'number',
  'timeseries?': {
    '+': 'reject',
    timeField: 'string',
    'metaField?': 'string',
    'granularity?': '"seconds" | "minutes" | "hours"',
  },
  'collation?': CollationJson,
  'changeStreamPreAndPostImages?': { '+': 'reject', enabled: 'boolean' },
  'clusteredIndex?': {
    '+': 'reject',
    key: 'Record<string, number>',
    unique: 'boolean',
    'name?': 'string',
  },
});

const DropCollectionJson = type({
  '+': 'reject',
  kind: '"dropCollection"',
  collection: 'string',
});

const RenameCollectionJson = type({
  '+': 'reject',
  kind: '"renameCollection"',
  collection: 'string',
  to: 'string',
});

const CollModJson = type({
  '+': 'reject',
  kind: '"collMod"',
  collection: 'string',
  'validator?': 'Record<string, unknown>',
  'validationLevel?': '"strict" | "moderate"',
  'validationAction?': '"error" | "warn"',
  'changeStreamPreAndPostImages?': { '+': 'reject', enabled: 'boolean' },
});

const ListIndexesJson = type({
  '+': 'reject',
  kind: '"listIndexes"',
  collection: 'string',
});

const ListCollectionsJson = type({
  '+': 'reject',
  kind: '"listCollections"',
});

const FieldFilterJson = type({
  '+': 'reject',
  kind: '"field"',
  field: 'string',
  op: 'string',
  value: 'unknown',
});

const AndFilterJson = type({
  '+': 'reject',
  kind: '"and"',
  exprs: 'Record<string, unknown>[]',
});

const OrFilterJson = type({
  '+': 'reject',
  kind: '"or"',
  exprs: 'Record<string, unknown>[]',
});

const NotFilterJson = type({
  '+': 'reject',
  kind: '"not"',
  expr: 'Record<string, unknown>',
});

const ExistsFilterJson = type({
  '+': 'reject',
  kind: '"exists"',
  field: 'string',
  exists: 'boolean',
});

// ============================================================================
// DML command schemas
// ============================================================================

const RawInsertOneJson = type({
  '+': 'reject',
  kind: '"rawInsertOne"',
  collection: 'string',
  document: 'Record<string, unknown>',
});

const RawInsertManyJson = type({
  '+': 'reject',
  kind: '"rawInsertMany"',
  collection: 'string',
  documents: 'Record<string, unknown>[]',
});

const RawUpdateOneJson = type({
  '+': 'reject',
  kind: '"rawUpdateOne"',
  collection: 'string',
  filter: 'Record<string, unknown>',
  update: 'Record<string, unknown> | Record<string, unknown>[]',
  'upsert?': 'boolean',
});

const RawUpdateManyJson = type({
  '+': 'reject',
  kind: '"rawUpdateMany"',
  collection: 'string',
  filter: 'Record<string, unknown>',
  update: 'Record<string, unknown> | Record<string, unknown>[]',
  'upsert?': 'boolean',
  'bypassDocumentValidation?': 'boolean',
});

const RawDeleteOneJson = type({
  '+': 'reject',
  kind: '"rawDeleteOne"',
  collection: 'string',
  filter: 'Record<string, unknown>',
});

const RawDeleteManyJson = type({
  '+': 'reject',
  kind: '"rawDeleteMany"',
  collection: 'string',
  filter: 'Record<string, unknown>',
  'collation?': CollationJson,
});

const RawAggregateJson = type({
  '+': 'reject',
  kind: '"rawAggregate"',
  collection: 'string',
  pipeline: 'Record<string, unknown>[]',
  'bypassDocumentValidation?': 'boolean',
  'collation?': CollationJson,
});

const RawFindOneAndUpdateJson = type({
  '+': 'reject',
  kind: '"rawFindOneAndUpdate"',
  collection: 'string',
  filter: 'Record<string, unknown>',
  update: 'Record<string, unknown> | Record<string, unknown>[]',
  upsert: 'boolean',
  'sort?': 'Record<string, 1 | -1>',
  'returnDocument?': "'before' | 'after'",
});

const RawFindOneAndDeleteJson = type({
  '+': 'reject',
  kind: '"rawFindOneAndDelete"',
  collection: 'string',
  filter: 'Record<string, unknown>',
  'sort?': 'Record<string, 1 | -1>',
});

/** An `aggregate` of the typed query builder, which 8.0.1 stored as its syntax tree. This release stores a `rawAggregate`. */
const TypedAggregateJson = type({
  '+': 'reject',
  kind: '"aggregate"',
  collection: 'string',
  pipeline: 'Record<string, unknown>[]',
});

/** Entries no reader acts on stay open, such as the `paramDescriptors` a hand-written plan carries. */
const PlanMetaJson = type({
  target: 'string',
  storageHash: 'string',
  lane: 'string',
  'targetFamily?': 'string',
  'profileHash?': 'string',
  'annotations?': 'Record<string, unknown>',
});

const QueryPlanJson = type({
  '+': 'reject',
  collection: 'string',
  command: 'Record<string, unknown>',
  meta: PlanMetaJson,
  /** Written by the query builder for a pipeline on a model; no migration reader acts on it. */
  'resultShape?': 'Record<string, unknown>',
});

const MatchStageJson = type({
  '+': 'reject',
  kind: '"match"',
  filter: 'Record<string, unknown>',
});

const LimitStageJson = type({
  '+': 'reject',
  kind: '"limit"',
  limit: 'number',
});

const SortStageJson = type({
  '+': 'reject',
  kind: '"sort"',
  sort: 'Record<string, 1 | -1>',
});

const ProjectStageJson = type({
  '+': 'reject',
  kind: '"project"',
  projection: 'Record<string, 0 | 1>',
});

const MergeStageJson = type({
  '+': 'reject',
  kind: '"merge"',
  into: type('string').or({ '+': 'reject', db: 'string', coll: 'string' }),
  'on?': 'string | string[]',
  'whenMatched?': 'string | Record<string, unknown>[]',
  'whenNotMatched?': 'string',
});

const AddFieldsStageJson = type({
  '+': 'reject',
  kind: '"addFields"',
  fields: 'Record<string, unknown>',
});

const LookupStageJson = type({
  '+': 'reject',
  kind: '"lookup"',
  from: 'string',
  as: 'string',
  'localField?': 'string',
  'foreignField?': 'string',
  'pipeline?': 'Record<string, unknown>[]',
  'let_?': 'Record<string, unknown>',
});

// ============================================================================
// DDL check/step schemas
// ============================================================================

const CheckJson = type({
  '+': 'reject',
  description: 'string',
  source: 'Record<string, unknown>',
  filter: 'Record<string, unknown>',
  expect: '"exists" | "notExists"',
  'object?': 'string > 0',
});

const StepJson = type({
  '+': 'reject',
  description: 'string',
  command: 'Record<string, unknown>',
});

const OperationMetaJson = type({
  '+': 'reject',
  'rewrite?': type({
    '+': 'reject',
    kind: '"cast"',
    collection: 'string',
    field: 'string',
    to: 'string',
  })
    .or({ '+': 'reject', kind: '"fill"', collection: 'string', field: 'string' })
    .or({
      '+': 'reject',
      kind: '"renameStoredKey"',
      collection: 'string',
      field: 'string',
      path: 'string',
      to: 'string',
    })
    .or({
      '+': 'reject',
      kind: '"removeStoredKey" | "fillStoredKey"',
      collection: 'string',
      field: 'string',
      path: 'string',
    })
    .or({
      '+': 'reject',
      kind: '"replaceStoredValue"',
      collection: 'string',
      field: 'string',
      'path?': 'string',
    })
    .or({
      '+': 'reject',
      kind: '"removeStoredValue"',
      collection: 'string',
      field: 'string',
      'path?': 'string',
      value: 'string | number | boolean',
      'required?': 'boolean',
      'filter?': 'Record<string, unknown>',
      'enumValue?': { '+': 'reject', 'namespaceId?': 'string', enum: 'string', member: 'string' },
    }),
});

const DdlOperationJson = type({
  '+': 'reject',
  id: 'string',
  label: 'string',
  operationClass: '"additive" | "widening" | "destructive"',
  'meta?': OperationMetaJson,
  precheck: 'Record<string, unknown>[]',
  execute: 'Record<string, unknown>[]',
  postcheck: 'Record<string, unknown>[]',
});

const DmlCheckJson = type({
  '+': 'reject',
  description: 'string',
  source: 'Record<string, unknown>',
  filter: 'Record<string, unknown>',
  expect: '"exists" | "notExists"',
});

const DmlOperationJson = type({
  '+': 'reject',
  id: 'string',
  label: 'string',
  operationClass: '"additive" | "widening" | "destructive" | "data"',
  name: 'string',
  'invariantId?': 'string',
  'meta?': OperationMetaJson,
  precheck: 'Record<string, unknown>[]',
  run: 'Record<string, unknown>[]',
  postcheck: 'Record<string, unknown>[]',
});

type SerializedSlot =
  | Record<string, unknown>
  | readonly unknown[]
  | string
  | number
  | boolean
  | null
  | undefined;

function isInvalidEntry(error: unknown): error is StructuredError {
  return isStructuredError(error) && error.code === 'MIGRATION.INVALID_OPERATION_ENTRY';
}

function pathOfRefusal(error: StructuredError): readonly string[] {
  const at = error.meta?.['at'];
  return Array.isArray(at) ? at.map(String) : [];
}

/** Reads the part of an operation at `segment`, so a refusal inside it says where in the operation it is. */
function readingAt<T>(segment: string, read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (!isInvalidEntry(error)) throw error;
    throw mongoTargetError('MIGRATION.INVALID_OPERATION_ENTRY', error.message, {
      meta: { ...error.meta, at: [segment, ...pathOfRefusal(error)] },
      cause: error.cause ?? error,
    });
  }
}

function readingEachAt<T, R>(name: string, items: readonly T[], read: (item: T) => R): R[] {
  return items.map((item, index) => readingAt(`${name}[${index}]`, () => read(item)));
}

function recordValue(json: unknown, key: string, context: string): SerializedSlot {
  if (json === null || typeof json !== 'object') {
    throw mongoTargetError(
      'MIGRATION.INVALID_OPERATION_ENTRY',
      `Invalid ${context}: expected object`,
      {
        meta: { context },
      },
    );
  }
  return blindCast<
    SerializedSlot,
    'serialized migration JSON slot may contain primitives, records, arrays, null, or undefined'
  >(Reflect.get(json, key));
}

function recordKind(json: unknown, context: string): string {
  const kind = recordValue(json, 'kind', context);
  return typeof kind === 'string' ? kind : '';
}

function validate<T>(schema: { assert: (data: unknown) => T }, data: unknown, context: string): T {
  try {
    return schema.assert(stripUndefinedDeep(data));
  } catch (error) {
    /* v8 ignore start -- assertion libraries always throw Error instances */
    const message = error instanceof Error ? error.message : String(error);
    /* v8 ignore stop */
    throw mongoTargetError('MIGRATION.INVALID_OPERATION_ENTRY', `Invalid ${context}: ${message}`, {
      meta: { context },
      cause: error,
    });
  }
}

function isBsonInstance(value: object): boolean {
  return (
    bsonClassTag(value) !== undefined ||
    value instanceof Date ||
    value instanceof RegExp ||
    value instanceof Uint8Array
  );
}

/**
 * Strip `undefined`-valued properties before they reach arktype's optional-key
 * assertions.
 *
 * Op IRs (e.g. `CreateCollectionCommand`) assign every optional field on
 * every instance — fields the caller did not provide land as
 * `undefined`-valued properties. arktype treats `{ foo?: 'boolean' }` as
 * "key may be absent, but if present must be boolean", so the bare instance
 * fails validation when it crosses the deserialize boundary in-process
 * (no JSON round-trip happens between planner → runner). This helper
 * recovers the JSON-round-tripped shape (undefined keys absent) without
 * forcing every caller to round-trip.
 *
 * Returns the original value reference whenever no change is needed, and
 * for a BSON value (`ObjectId`, `Decimal128`, `Binary`, a date, …) always.
 * Top-level op IRs (class instances with `undefined` optional fields)
 * still get flattened to plain records as required by arktype.
 */
function stripUndefinedDeep(value: unknown): SerializedSlot {
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      const stripped = stripUndefinedDeep(item);
      if (stripped !== item) changed = true;
      return stripped;
    });
    return changed ? next : value;
  }
  if (value === null || typeof value !== 'object' || isBsonInstance(value)) {
    return blindCast<SerializedSlot, 'primitive serialized values are valid operation JSON slots'>(
      value,
    );
  }
  const entries = Object.entries(value);
  const kept = entries.flatMap(([key, entry]) =>
    entry === undefined ? [] : [[key, stripUndefinedDeep(entry)] as const],
  );
  const changed =
    kept.length !== entries.length ||
    kept.some(([key, entry]) => entry !== Reflect.get(value, key));
  return changed
    ? Object.fromEntries(kept)
    : blindCast<SerializedSlot, 'object serialized values are valid operation JSON slots'>(value);
}

function deserializeFilterExpr(json: unknown): MongoFilterExpr {
  const kind = recordKind(json, 'filter expression');
  switch (kind) {
    case 'field': {
      const data = validate(FieldFilterJson, json, 'field filter');
      return MongoFieldFilter.of(
        data.field,
        data.op,
        blindCast<never, 'field filter values are carried opaquely by the query AST'>(data.value),
      );
    }
    case 'and': {
      const data = validate(AndFilterJson, json, 'and filter');
      return MongoAndExpr.of(readingEachAt('exprs', data.exprs, deserializeFilterExpr));
    }
    case 'or': {
      const data = validate(OrFilterJson, json, 'or filter');
      return MongoOrExpr.of(readingEachAt('exprs', data.exprs, deserializeFilterExpr));
    }
    case 'not': {
      const data = validate(NotFilterJson, json, 'not filter');
      return new MongoNotExpr(readingAt('expr', () => deserializeFilterExpr(data.expr)));
    }
    case 'exists': {
      const data = validate(ExistsFilterJson, json, 'exists filter');
      return new MongoExistsExpr(data.field, data.exists);
    }
    default:
      throw mongoTargetError(
        'MIGRATION.INVALID_OPERATION_ENTRY',
        `Unknown filter expression kind: ${kind}`,
        { meta: { context: 'filter expression', kind } },
      );
  }
}

// ============================================================================
// Pipeline stage deserialization
// ============================================================================

export function deserializePipelineStage(json: unknown): MongoPipelineStage {
  const kind = recordKind(json, 'pipeline stage');
  switch (kind) {
    case 'match': {
      const data = validate(MatchStageJson, json, 'match stage');
      return new MongoMatchStage(readingAt('filter', () => deserializeFilterExpr(data.filter)));
    }
    case 'limit': {
      const data = validate(LimitStageJson, json, 'limit stage');
      return new MongoLimitStage(data.limit);
    }
    case 'sort': {
      const data = validate(SortStageJson, json, 'sort stage');
      return new MongoSortStage(data.sort);
    }
    case 'project': {
      const data = validate(ProjectStageJson, json, 'project stage');
      return new MongoProjectStage(data.projection);
    }
    case 'addFields': {
      const data = validate(AddFieldsStageJson, json, 'addFields stage');
      return new MongoAddFieldsStage(
        blindCast<Record<string, never>, 'addFields stage carries expression records opaquely'>(
          data.fields,
        ),
      );
    }
    case 'lookup': {
      const data = validate(LookupStageJson, json, 'lookup stage');
      const opts: {
        from: string;
        as: string;
        localField?: string;
        foreignField?: string;
        pipeline?: ReadonlyArray<MongoPipelineStage>;
        let_?: Record<string, never>;
      } = {
        from: data.from,
        as: data.as,
      };
      if (data.localField !== undefined) opts.localField = data.localField;
      if (data.foreignField !== undefined) opts.foreignField = data.foreignField;
      if (data.pipeline !== undefined)
        opts.pipeline = readingEachAt('pipeline', data.pipeline, deserializePipelineStage);
      if (data.let_ !== undefined)
        opts.let_ = blindCast<
          Record<string, never>,
          'lookup let bindings carry expression records opaquely'
        >(data.let_);
      return new MongoLookupStage(opts);
    }
    case 'merge': {
      const data = validate(MergeStageJson, json, 'merge stage');
      const { whenMatched } = data;
      const opts: {
        into: string | { db: string; coll: string };
        on?: string | ReadonlyArray<string>;
        whenMatched?: string | ReadonlyArray<MongoUpdatePipelineStage>;
        whenNotMatched?: string;
      } = {
        into: data.into,
        ...ifDefined('on', data.on),
        ...ifDefined('whenNotMatched', data.whenNotMatched),
      };
      if (whenMatched !== undefined) {
        opts.whenMatched =
          typeof whenMatched === 'string'
            ? whenMatched
            : blindCast<
                MongoUpdatePipelineStage[],
                'merge stage whenMatched non-string branch is an update pipeline array'
              >(readingEachAt('whenMatched', whenMatched, deserializePipelineStage));
      }
      return new MongoMergeStage(opts);
    }
    default:
      throw mongoTargetError(
        'MIGRATION.INVALID_OPERATION_ENTRY',
        `Unknown pipeline stage kind: ${kind}`,
        { meta: { context: 'pipeline stage', kind } },
      );
  }
}

// ============================================================================
// DML command deserialization
// ============================================================================

export function deserializeDmlCommand(json: unknown): AnyMongoCommand {
  const kind = recordKind(json, 'DML command');
  switch (kind) {
    case 'rawInsertOne': {
      const data = validate(RawInsertOneJson, json, 'rawInsertOne command');
      return new RawInsertOneCommand(data.collection, data.document);
    }
    case 'rawInsertMany': {
      const data = validate(RawInsertManyJson, json, 'rawInsertMany command');
      return new RawInsertManyCommand(data.collection, data.documents);
    }
    case 'rawUpdateOne': {
      const data = validate(RawUpdateOneJson, json, 'rawUpdateOne command');
      return new RawUpdateOneCommand(
        data.collection,
        data.filter,
        data.update,
        ifDefined('upsert', data.upsert),
      );
    }
    case 'rawUpdateMany': {
      const data = validate(RawUpdateManyJson, json, 'rawUpdateMany command');
      return new RawUpdateManyCommand(data.collection, data.filter, data.update, {
        ...ifDefined('upsert', data.upsert),
        ...ifDefined('bypassDocumentValidation', data.bypassDocumentValidation),
      });
    }
    case 'rawDeleteOne': {
      const data = validate(RawDeleteOneJson, json, 'rawDeleteOne command');
      return new RawDeleteOneCommand(data.collection, data.filter);
    }
    case 'rawDeleteMany': {
      const data = validate(RawDeleteManyJson, json, 'rawDeleteMany command');
      return new RawDeleteManyCommand(
        data.collection,
        data.filter,
        ifDefined('collation', data.collation),
      );
    }
    case 'rawAggregate': {
      const data = validate(RawAggregateJson, json, 'rawAggregate command');
      return new RawAggregateCommand(data.collection, data.pipeline, {
        ...ifDefined('bypassDocumentValidation', data.bypassDocumentValidation),
        ...ifDefined('collation', data.collation),
      });
    }
    case 'rawFindOneAndUpdate': {
      const data = validate(RawFindOneAndUpdateJson, json, 'rawFindOneAndUpdate command');
      return new RawFindOneAndUpdateCommand(
        data.collection,
        data.filter,
        data.update,
        data.upsert,
        data.sort,
        data.returnDocument,
      );
    }
    case 'rawFindOneAndDelete': {
      const data = validate(RawFindOneAndDeleteJson, json, 'rawFindOneAndDelete command');
      return new RawFindOneAndDeleteCommand(data.collection, data.filter, data.sort);
    }
    case 'aggregate': {
      const data = validate(TypedAggregateJson, json, 'aggregate command');
      const pipeline = readingEachAt('pipeline', data.pipeline, deserializePipelineStage);
      return new AggregateCommand(data.collection, pipeline);
    }
    default:
      throw mongoTargetError(
        'MIGRATION.INVALID_OPERATION_ENTRY',
        `Unknown DML command kind: ${kind}`,
        { meta: { context: 'DML command', kind } },
      );
  }
}

// ============================================================================
// MongoQueryPlan deserialization
// ============================================================================

export function deserializeMongoQueryPlan(json: unknown): MongoQueryPlan {
  const data = validate(QueryPlanJson, json, 'Mongo query plan');
  const command = readingAt('command', () => deserializeDmlCommand(data.command));
  const m = data.meta;
  const meta: PlanMeta = {
    target: m.target,
    storageHash: m.storageHash,
    lane: m.lane,
    ...ifDefined('targetFamily', m.targetFamily),
    ...ifDefined('profileHash', m.profileHash),
    ...ifDefined('annotations', m.annotations),
  };
  return { collection: data.collection, command, meta };
}

// ============================================================================
// DDL command deserialization
// ============================================================================

function deserializeDdlCommand(json: unknown): AnyMongoDdlCommand {
  const kind = recordKind(json, 'DDL command');
  switch (kind) {
    case 'createIndex': {
      const data = validate(CreateIndexJson, json, 'createIndex command');
      return new CreateIndexCommand(data.collection, data.keys, {
        ...ifDefined('unique', data.unique),
        ...ifDefined('sparse', data.sparse),
        ...ifDefined('expireAfterSeconds', data.expireAfterSeconds),
        ...ifDefined('partialFilterExpression', data.partialFilterExpression),
        ...ifDefined('name', data.name),
        ...ifDefined('wildcardProjection', data.wildcardProjection),
        ...ifDefined('collation', data.collation),
        ...ifDefined('weights', data.weights),
        ...ifDefined('default_language', data.default_language),
        ...ifDefined('language_override', data.language_override),
      });
    }
    case 'dropIndex': {
      const data = validate(DropIndexJson, json, 'dropIndex command');
      return new DropIndexCommand(data.collection, data.name);
    }
    case 'createCollection': {
      const data = validate(CreateCollectionJson, json, 'createCollection command');
      return new CreateCollectionCommand(data.collection, {
        ...ifDefined('validator', data.validator),
        ...ifDefined('validationLevel', data.validationLevel),
        ...ifDefined('validationAction', data.validationAction),
        ...ifDefined('capped', data.capped),
        ...ifDefined('size', data.size),
        ...ifDefined('max', data.max),
        ...ifDefined('timeseries', data.timeseries),
        ...ifDefined('collation', data.collation),
        ...ifDefined('changeStreamPreAndPostImages', data.changeStreamPreAndPostImages),
        ...ifDefined('clusteredIndex', data.clusteredIndex),
      });
    }
    case 'dropCollection': {
      const data = validate(DropCollectionJson, json, 'dropCollection command');
      return new DropCollectionCommand(data.collection);
    }
    case 'renameCollection': {
      const data = validate(RenameCollectionJson, json, 'renameCollection command');
      return new RenameCollectionCommand(data.collection, data.to);
    }
    case 'collMod': {
      const data = validate(CollModJson, json, 'collMod command');
      return new CollModCommand(data.collection, {
        ...ifDefined('validator', data.validator),
        ...ifDefined('validationLevel', data.validationLevel),
        ...ifDefined('validationAction', data.validationAction),
        ...ifDefined('changeStreamPreAndPostImages', data.changeStreamPreAndPostImages),
      });
    }
    default:
      throw mongoTargetError(
        'MIGRATION.INVALID_OPERATION_ENTRY',
        `Unknown DDL command kind: ${kind}`,
        { meta: { context: 'DDL command', kind } },
      );
  }
}

function deserializeInspectionCommand(json: unknown): AnyMongoInspectionCommand {
  const kind = recordKind(json, 'inspection command');
  switch (kind) {
    case 'listIndexes': {
      const data = validate(ListIndexesJson, json, 'listIndexes command');
      return new ListIndexesCommand(data.collection);
    }
    case 'listCollections': {
      validate(ListCollectionsJson, json, 'listCollections command');
      return new ListCollectionsCommand();
    }
    default:
      throw mongoTargetError(
        'MIGRATION.INVALID_OPERATION_ENTRY',
        `Unknown inspection command kind: ${kind}`,
        { meta: { context: 'inspection command', kind } },
      );
  }
}

/** An inspection command has a `kind`, which its deserializer checks; a query plan has none. */
function deserializeCheckSource(json: Record<string, unknown>): MongoMigrationCheckSource {
  return 'kind' in json ? deserializeInspectionCommand(json) : deserializeMongoQueryPlan(json);
}

function deserializeCheck(json: unknown): MongoMigrationCheck {
  const data = validate(CheckJson, json, 'migration check');
  return {
    description: data.description,
    source: readingAt('source', () => deserializeCheckSource(data.source)),
    filter: readingAt('filter', () => deserializeFilterExpr(data.filter)),
    expect: data.expect,
    ...ifDefined('object', data.object),
  };
}

function deserializeStep(json: unknown): MongoMigrationStep {
  const data = validate(StepJson, json, 'migration step');
  return {
    description: data.description,
    command: readingAt('command', () => deserializeDdlCommand(data.command)),
  };
}

function isDmlOperationJson(json: unknown): boolean {
  return Array.isArray(recordValue(json, 'run', 'migration operation'));
}

function deserializeDdlOp(json: unknown): MongoMigrationPlanOperation {
  const data = validate(DdlOperationJson, json, 'migration operation');
  return {
    id: data.id,
    label: data.label,
    operationClass: data.operationClass,
    ...ifDefined('meta', data.meta),
    precheck: readingEachAt('precheck', data.precheck, deserializeCheck),
    execute: readingEachAt('execute', data.execute, deserializeStep),
    postcheck: readingEachAt('postcheck', data.postcheck, deserializeCheck),
  };
}

function deserializeDmlCheck(json: unknown): MongoDmlCheck {
  const data = validate(DmlCheckJson, json, 'DML operation check');
  return {
    description: data.description,
    source: readingAt('source', () => deserializeMongoQueryPlan(data.source)),
    filter: readingAt('filter', () => deserializeFilterExpr(data.filter)),
    expect: data.expect,
  };
}

function deserializeDmlOp(json: unknown): MongoDmlOperation {
  const data = validate(DmlOperationJson, json, 'DML operation');
  return {
    id: data.id,
    label: data.label,
    operationClass: data.operationClass,
    name: data.name,
    ...ifDefined('invariantId', data.invariantId),
    ...ifDefined('meta', data.meta),
    precheck: readingEachAt('precheck', data.precheck, deserializeDmlCheck),
    run: readingEachAt('run', data.run, deserializeMongoQueryPlan),
    postcheck: readingEachAt('postcheck', data.postcheck, deserializeDmlCheck),
  };
}

export function deserializeMongoOp(json: unknown): AnyMongoMigrationOperation {
  const operation = decodeBsonValues(json, bson);
  return isDmlOperationJson(operation) ? deserializeDmlOp(operation) : deserializeDdlOp(operation);
}

/** Which migrations the operations being read belong to, in order, so a refusal can name one. */
export interface MongoOperationsLocation {
  readonly space?: string;
  readonly migrations?: readonly Pick<
    MigrationRunnerPerSpaceOptions['migrationEdges'][number],
    'dirName' | 'operationCount'
  >[];
}

function migrationPlaceOf(
  index: number,
  location: MongoOperationsLocation | undefined,
): { readonly position: number; readonly migration: string | undefined } {
  let start = 0;
  for (const migration of location?.migrations ?? []) {
    if (index < start + migration.operationCount) {
      return { position: index - start, migration: migration.dirName };
    }
    start += migration.operationCount;
  }
  return { position: index, migration: undefined };
}

function operationIdOf(operation: unknown): string | undefined {
  if (operation === null || typeof operation !== 'object') return undefined;
  const id: unknown = Reflect.get(operation, 'id');
  return typeof id === 'string' ? id : undefined;
}

const RESTORE_OPS = 'If ops.json was edited by hand, restore it from version control';
const UPGRADE_PRISMA =
  'If a newer release of Prisma wrote this migration, upgrade Prisma to that release or a later one';
const CHANGE_OPERATION =
  'change the operation so that it holds only the fields the format defines, if the file builds it';

function adviceOnRefusal(ofExtension: boolean): Advice {
  const others: readonly NextAction[] = [
    { kind: 'user-choice', label: RESTORE_OPS },
    { kind: 'user-choice', label: UPGRADE_PRISMA },
  ];
  if (ofExtension) {
    return {
      fix: `${RESTORE_OPS}. ${UPGRADE_PRISMA}. Otherwise: ${ASK_EXTENSION_AUTHOR.fix}`,
      nextActions: [...others, ...ASK_EXTENSION_AUTHOR.nextActions],
    };
  }
  const correct = correctOrGoAround('MIGRATION.INVALID_OPERATION_ENTRY', CHANGE_OPERATION);
  return {
    fix: `${RESTORE_OPS}. ${UPGRADE_PRISMA}. Otherwise: ${correct.fix} If no migration.ts builds the operation, Prisma wrote one it cannot read, which is a bug in Prisma: please report it with the operation.`,
    nextActions: [
      ...others,
      ...correct.nextActions,
      {
        kind: 'user-choice',
        label:
          'If no migration.ts builds the operation, Prisma wrote one it cannot read, which is a bug in Prisma: report it with the operation',
      },
    ],
  };
}

/** The commands of the query builder. Releases up to 8.0.1 stored them as syntax trees, of which only some pipelines can be read. */
const BUILDER_COMMAND_KINDS: ReadonlySet<unknown> = new Set<AnyMongoCommand['kind']>([
  'aggregate',
  'deleteMany',
  'deleteOne',
  'findOneAndDelete',
  'findOneAndUpdate',
  'insertMany',
  'insertOne',
  'updateMany',
  'updateOne',
]);

/** Whether the refused part of an operation, at `path`, is in a command of the query builder. */
function isInBuilderCommand(operation: unknown, path: readonly string[]): boolean {
  const [phase, position] =
    /^(run|precheck|postcheck)\[(\d+)\]$/.exec(path[0] ?? '')?.slice(1) ?? [];
  if (phase === undefined) return false;
  const places = [phase, position, ...(phase === 'run' ? [] : ['source']), 'command', 'kind'];
  const kind = places.reduce<unknown>(
    (value, key) =>
      typeof value === 'object' && value !== null ? Reflect.get(value, key ?? '') : undefined,
    operation,
  );
  return path.includes('command') && BUILDER_COMMAND_KINDS.has(kind);
}

const UNREADABLE_QUERY_REASON =
  'Prisma 8.0.1 or earlier wrote this query of the query builder in a form that no release can apply, so no database has applied the migration';

const RERUN_MIGRATION_TS: Advice = {
  fix: `${UNREADABLE_QUERY_REASON}. Run the migration's migration.ts with node, which writes ops.json again, and commit the result. Then run this command again.`,
  nextActions: [
    {
      kind: 'run-command',
      label: 'Write ops.json again',
      command: 'node <migration folder>/migration.ts',
      reason: `${UNREADABLE_QUERY_REASON}.`,
    },
  ],
};

function refusalOfOperation(
  error: StructuredError,
  operation: unknown,
  index: number,
  location: MongoOperationsLocation | undefined,
): StructuredError {
  const { position, migration } = migrationPlaceOf(index, location);
  const operationId = operationIdOf(operation);
  const path = pathOfRefusal(error).join('.');
  const named = operationId === undefined ? '' : ` ("${operationId}")`;
  const inMigration =
    migration === undefined
      ? ''
      : `In migration "${migration}"${location?.space === undefined ? '' : ` of space "${location.space}"`}: `;
  const { at: _place, ...innerMeta } = error.meta ?? {};
  const space = location?.space ?? APP_SPACE_ID;
  const ofExtension = space !== APP_SPACE_ID && !isPrismaContractSpace(space);
  return mongoTargetError('MIGRATION.INVALID_OPERATION_ENTRY', error.message, {
    why: `${inMigration}Operation ${position}${named} is not in a format this release of Prisma reads: ${path === '' ? '' : `at ${path}: `}${error.message}.`,
    ...(!ofExtension && isInBuilderCommand(operation, pathOfRefusal(error))
      ? RERUN_MIGRATION_TS
      : adviceOnRefusal(ofExtension)),
    meta: {
      ...innerMeta,
      index: position,
      ...ifDefined('operationId', operationId),
      ...ifDefined('dirName', migration),
      ...ifDefined('spaceId', location?.space),
      ...(path === '' ? {} : { path }),
      reason: error.message,
    },
    cause: error,
  });
}

/** Reads the operations of a migration plan; a refusal names the operation, the migration `location` places it in, and the path of the refused part from the operation. */
export function deserializeMongoOps(
  json: readonly unknown[],
  location?: MongoOperationsLocation,
): AnyMongoMigrationOperation[] {
  return json.map((operation, index) => {
    try {
      return deserializeMongoOp(operation);
    } catch (error) {
      if (!isInvalidEntry(error)) throw error;
      throw refusalOfOperation(error, operation, index, location);
    }
  });
}

export function serializeMongoOps(ops: readonly AnyMongoMigrationOperation[]): string {
  return JSON.stringify(ops, null, 2);
}
