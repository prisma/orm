import {
  AggregateCommand,
  type AnyMongoCommand,
  DeleteManyCommand,
  DeleteOneCommand,
  FindOneAndDeleteCommand,
  FindOneAndUpdateCommand,
  InsertManyCommand,
  InsertOneCommand,
  MongoAddFieldsStage,
  MongoAggAccumulator,
  MongoAggFieldRef,
  MongoAggLiteral,
  MongoAggOperator,
  MongoBucketAutoStage,
  MongoBucketStage,
  MongoCountStage,
  MongoDensifyStage,
  MongoFacetStage,
  MongoFieldFilter,
  MongoFillStage,
  MongoGeoNearStage,
  MongoGraphLookupStage,
  MongoGroupStage,
  MongoLimitStage,
  MongoLookupStage,
  MongoMatchStage,
  MongoMergeStage,
  MongoOutStage,
  type MongoPipelineStage,
  MongoProjectStage,
  MongoRedactStage,
  MongoReplaceRootStage,
  MongoSampleStage,
  MongoSearchMetaStage,
  MongoSearchStage,
  MongoSetWindowFieldsStage,
  MongoSkipStage,
  MongoSortByCountStage,
  MongoSortStage,
  MongoUnionWithStage,
  MongoUnwindStage,
  MongoVectorSearchStage,
  type RawMongoCommand,
  UpdateManyCommand,
  UpdateOneCommand,
} from '@internal/mongo-query-ast/execution';
import { deserializeMongoOps } from '@internal/target-mongo/control';
import { dataTransform } from '@internal/target-mongo/migration';
import { describe, expect, it } from 'vitest';
import { createMongoAdapter } from '../src/mongo-adapter';

const at = new Date('2020-01-01T00:00:00Z');
const open = MongoFieldFilter.eq('state', 'open');
const field = MongoAggFieldRef.of('n');
const literal = MongoAggLiteral.of(at);
const total = MongoAggAccumulator.sum(field);
const addFields = new MongoAddFieldsStage({ seen: literal });

type TypedCommand = Exclude<AnyMongoCommand, RawMongoCommand>;

/** One command of every kind the query builder makes. A new kind does not compile until it is here. */
const COMMANDS: {
  readonly [Kind in TypedCommand['kind']]: Extract<TypedCommand, { readonly kind: Kind }>;
} = {
  insertOne: new InsertOneCommand('c', { at, n: 1 }),
  insertMany: new InsertManyCommand('c', [{ at }, { n: 1 }]),
  updateOne: new UpdateOneCommand('c', open, { $set: { at } }, true),
  updateMany: new UpdateManyCommand('c', open, [addFields]),
  deleteOne: new DeleteOneCommand('c', open),
  deleteMany: new DeleteManyCommand('c', open),
  findOneAndUpdate: new FindOneAndUpdateCommand('c', open, { $set: { at } }, true, { n: -1 }),
  findOneAndDelete: new FindOneAndDeleteCommand('c', open, { n: 1 }),
  aggregate: new AggregateCommand('c', [new MongoMatchStage(open)]),
};

/** One stage of every kind. A new kind does not compile until it is here. */
const STAGES: {
  readonly [Kind in MongoPipelineStage['kind']]: Extract<
    MongoPipelineStage,
    { readonly kind: Kind }
  >;
} = {
  match: new MongoMatchStage(MongoFieldFilter.gt('at', at)),
  project: new MongoProjectStage({ n: 1, seen: literal }),
  sort: new MongoSortStage({ n: -1 }),
  limit: new MongoLimitStage(1),
  skip: new MongoSkipStage(1),
  lookup: new MongoLookupStage({
    from: 'd',
    as: 'ds',
    pipeline: [new MongoMatchStage(open)],
    let_: { n: field },
  }),
  unwind: new MongoUnwindStage('$tags', true, 'index'),
  group: new MongoGroupStage({ n: field }, { total }),
  addFields,
  replaceRoot: new MongoReplaceRootStage(MongoAggFieldRef.of('home')),
  count: new MongoCountStage('total'),
  sortByCount: new MongoSortByCountStage(field),
  sample: new MongoSampleStage(2),
  redact: new MongoRedactStage(MongoAggLiteral.of('$$KEEP')),
  out: new MongoOutStage('d', 'other'),
  unionWith: new MongoUnionWithStage('d', [new MongoMatchStage(open)]),
  bucket: new MongoBucketStage({
    groupBy: MongoAggFieldRef.of('at'),
    boundaries: [new Date(0), at],
    default_: 'later',
    output: { total },
  }),
  bucketAuto: new MongoBucketAutoStage({ groupBy: field, buckets: 2, output: { total } }),
  geoNear: new MongoGeoNearStage({
    near: { type: 'Point', coordinates: [1.5, 2] },
    distanceField: 'distance',
    query: open,
  }),
  facet: new MongoFacetStage({
    open: [new MongoMatchStage(open)],
    first: [new MongoLimitStage(1)],
  }),
  graphLookup: new MongoGraphLookupStage({
    from: 'c',
    startWith: field,
    connectFromField: 'n',
    connectToField: 'm',
    as: 'chain',
    restrictSearchWithMatch: open,
  }),
  merge: new MongoMergeStage({ into: 'd', on: '_id', whenMatched: [addFields] }),
  setWindowFields: new MongoSetWindowFieldsStage({
    partitionBy: field,
    sortBy: { n: 1 },
    output: { running: { operator: total, window: { documents: [-1, 0] } } },
  }),
  densify: new MongoDensifyStage({ field: 'n', range: { step: 1, bounds: 'full' } }),
  fill: new MongoFillStage({ sortBy: { n: 1 }, output: { n: { value: literal } } }),
  search: new MongoSearchStage({ text: { query: 'a', path: 'name' } }, 'names'),
  searchMeta: new MongoSearchMetaStage({ exists: { path: 'name' } }, 'names'),
  vectorSearch: new MongoVectorSearchStage({
    index: 'v',
    path: 'embedding',
    queryVector: [0.5, 1],
    numCandidates: 10,
    limit: 1,
    filter: { at },
  }),
};

describe('a query in ops.json', () => {
  const adapter = createMongoAdapter();
  const meta = { target: 'mongo', storageHash: 'test', lane: 'mongo-query' };

  async function sentFromOpsJson(command: AnyMongoCommand) {
    const query = () => ({ collection: 'c', command, meta });
    const operation = await dataTransform('t', { check: { source: query }, run: query });
    const [read] = deserializeMongoOps(JSON.parse(JSON.stringify([operation])));
    if (read === undefined || !('run' in read)) throw new Error('expected a data transform');
    const [plan] = read.run;
    const [check] = read.precheck;
    if (plan === undefined || check === undefined) throw new Error('expected a query and a check');
    expect(plan.command.kind).toMatch(/^raw/);
    expect(check.source).toEqual(plan);
    return adapter.lower(plan, {});
  }

  const sentByClient = (command: AnyMongoCommand) =>
    adapter.lower({ collection: 'c', command, meta }, {});

  it.each(Object.entries(COMMANDS))(
    'sends what the client sends for %s',
    async (_kind, command) => {
      expect(await sentFromOpsJson(command)).toEqual(await sentByClient(command));
    },
  );

  it.each([UpdateOneCommand, UpdateManyCommand])('sends the upsert of %o', async (Command) => {
    const command = new Command('c', open, { $set: { at } }, true);
    const sent = await sentFromOpsJson(command);
    expect(sent).toMatchObject({ upsert: true });
    expect(sent).toEqual(await sentByClient(command));
  });

  it.each(Object.entries(STAGES))(
    'sends what the client sends for the stage %s',
    async (_kind, stage) => {
      const command = new AggregateCommand('c', [stage]);
      expect(await sentFromOpsJson(command)).toEqual(await sentByClient(command));
    },
  );

  it('stores upsert only for a query that has it, so an update without it applies with 8.0.1', async () => {
    const stored = async (upsert: boolean) => {
      const command = new UpdateManyCommand('c', open, { $set: { at } }, upsert);
      const { run } = await dataTransform('t', {
        run: () => ({ collection: 'c', command, meta }),
      });
      return JSON.parse(JSON.stringify(run[0]?.command));
    };
    expect(await stored(true)).toMatchObject({ kind: 'rawUpdateMany', upsert: true });
    expect(await stored(false)).not.toHaveProperty('upsert');
  });

  it('stores an expression as MongoDB takes it', async () => {
    const command = new AggregateCommand('c', [
      new MongoProjectStage({
        late: MongoAggOperator.of('$gt', [MongoAggFieldRef.of('at'), literal]),
      }),
    ]);
    const operation = await dataTransform('t', { run: () => ({ collection: 'c', command, meta }) });
    expect(JSON.parse(JSON.stringify(operation.run))).toEqual([
      {
        collection: 'c',
        command: {
          kind: 'rawAggregate',
          collection: 'c',
          pipeline: [{ $project: { late: { $gt: ['$at', { $date: '2020-01-01T00:00:00Z' }] } } }],
        },
        meta,
      },
    ]);
  });
});
