import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { timeouts } from '@repo/test-utils';
import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import {
  latestMigrationDirName,
  runMigrate,
  runMigrationPlan,
  selfEmitMigration,
} from '../utils/journey-test-helpers';
import { mongoTypedQuerySetup } from '../utils/journey-workspace-helpers';
import {
  type MongoJourney,
  planAndMigrate,
  useMongoJourneys,
  useSchema,
} from '../utils/mongo-stored-name-journeys';

const ORDER_FIELDS = `  id         ObjectId  @id @map("_id")
  step       String
  n          Int?
  customerId ObjectId?
  placedAt   DateTime?
  closedAt   DateTime?
  tags       String[]`;

const schema = (fields: string) => `// use prisma-8

model Order {
${ORDER_FIELDS}
${fields}

  @@map("orders")
}

model ArchivedOrder {
${ORDER_FIELDS}

  @@map("archive")
}
`;

const HEADER = `import { ObjectId } from 'mongodb';
${mongoTypedQuerySetup()}const orders = query.from('orders');
`;

describe('Journeys (MongoDB): a data transform of the typed query builder', {
  timeout: timeouts.spinUpMongoMemoryServer,
}, () => {
  const startJourney = useMongoJourneys('mongo-typed-transforms');

  async function initialized(dbName: string): Promise<MongoJourney> {
    const journey = startJourney(dbName);
    await useSchema(journey, schema(''), dbName);
    await planAndMigrate(journey, [], `${dbName} initial`);
    return journey;
  }

  /** Plans a migration that adds a field, puts `operations` before its own, and runs its `migration.ts`. */
  async function author(journey: MongoJourney, operations: string, addedField = 'note String?') {
    await useSchema(journey, schema(`  ${addedField}`), 'add a field');
    const { ctx, origin } = journey;
    const planned = await runMigrationPlan(ctx, ['--name', 'typed', '--from', origin ?? '']);
    expect(planned.exitCode, planned.stderr).toBe(0);
    const dir = join(ctx.testDir, 'migrations/app', latestMigrationDirName(ctx));
    const path = join(dir, 'migration.ts');
    writeFileSync(
      path,
      readFileSync(path, 'utf-8')
        .replace(/import \{ ?/, 'import { dataTransform, rawAggregate, rawUpdateMany, ')
        .replace(/\nclass /, () => `\n${HEADER}\nclass `)
        .replace('return [', () => `return [\n${operations},\n`),
    );
    const opsPath = join(dir, 'ops.json');
    rmSync(opsPath);
    const emitted = await selfEmitMigration(ctx, ['--dir', dir, '--config', ctx.configPath]);
    return { dir, emitted, output: `${emitted.stdout}\n${emitted.stderr}`, opsPath };
  }

  /** Runs the migration's `migration.ts` and applies it, then runs `db migrate` once more, which must change nothing. */
  async function expectApplied(journey: MongoJourney, operations: string, addedField?: string) {
    const { emitted, output, opsPath } = await author(journey, operations, addedField);
    expect(emitted.exitCode, output).toBe(0);
    for (const _run of ['applies the migration', 'finds nothing to do']) {
      const applied = await runMigrate(journey.ctx);
      expect(applied.exitCode, `${applied.stdout}\n${applied.stderr}`).toBe(0);
    }
    return readFileSync(opsPath, 'utf-8');
  }

  it('applies every write the builder has', async () => {
    const journey = await initialized('typed_writes');
    const orders = journey.db.collection('orders');
    const steps = [
      'updateOne',
      'updateMany',
      'pipelineUpdate',
      'deleteOne',
      'deleteMany',
      'findOneAndUpdate',
      'findOneAndDelete',
    ];
    await orders.insertMany(
      steps.flatMap((step) => [1, 2, 3].map((n) => ({ step, n, tags: ['a'] }))),
    );
    const on = (step: string) => `orders.match((f) => f.step.eq('${step}'))`;
    const writes = {
      insertOne: `orders.insertOne({ step: 'insertOne', n: 1, tags: [] })`,
      insertMany: `orders.insertMany([{ step: 'insertMany', n: 1, tags: [] }, { step: 'insertMany', n: 2, tags: [] }])`,
      updateOne: `${on('updateOne')}.match((f) => f.n.eq(2)).updateOne((f) => [f.n.inc(10)])`,
      updateMany: `${on('updateMany')}.match((f) => f.n.gt(1)).updateMany((f) => [f.n.inc(10), f.tags.push('b')])`,
      pipelineUpdate: `${on('pipelineUpdate')}.addFields((f) => ({ customerId: fn.literal(new ObjectId('64b000000000000000000001')) })).updateMany()`,
      deleteOne: `${on('deleteOne')}.match((f) => f.n.eq(2)).deleteOne()`,
      deleteMany: `${on('deleteMany')}.match((f) => f.n.gte(2)).deleteMany()`,
      findOneAndUpdate: `${on('findOneAndUpdate')}.sort({ n: -1 }).findOneAndUpdate((f) => [f.n.set(30)])`,
      findOneAndDelete: `${on('findOneAndDelete')}.sort({ n: -1 }).findOneAndDelete()`,
      upsertOne: `${on('upsertOne')}.upsertOne((f) => [f.n.set(1), f.tags.setOnInsert(['new'])])`,
    };

    await expectApplied(
      journey,
      Object.entries(writes)
        .map(([name, write]) => `dataTransform('${name}', { run: () => ${write} })`)
        .join(',\n'),
    );

    const found = await orders
      .find({}, { projection: { _id: 0 } })
      .sort({ n: 1 })
      .toArray();
    const customerId = new ObjectId('64b000000000000000000001');
    const byStep = Object.keys(writes).map((name) => [
      name,
      found.filter(({ step }) => step === name),
    ]);
    expect(Object.fromEntries(byStep)).toEqual({
      insertOne: [{ step: 'insertOne', n: 1, tags: [] }],
      insertMany: [1, 2].map((n) => ({ step: 'insertMany', n, tags: [] })),
      updateOne: [1, 3, 12].map((n) => ({ step: 'updateOne', n, tags: ['a'] })),
      updateMany: [
        { step: 'updateMany', n: 1, tags: ['a'] },
        { step: 'updateMany', n: 12, tags: ['a', 'b'] },
        { step: 'updateMany', n: 13, tags: ['a', 'b'] },
      ],
      pipelineUpdate: [1, 2, 3].map((n) => ({
        step: 'pipelineUpdate',
        n,
        tags: ['a'],
        customerId,
      })),
      deleteOne: [1, 3].map((n) => ({ step: 'deleteOne', n, tags: ['a'] })),
      deleteMany: [{ step: 'deleteMany', n: 1, tags: ['a'] }],
      findOneAndUpdate: [1, 2, 30].map((n) => ({ step: 'findOneAndUpdate', n, tags: ['a'] })),
      findOneAndDelete: [1, 2].map((n) => ({ step: 'findOneAndDelete', n, tags: ['a'] })),
      upsertOne: [{ step: 'upsertOne', n: 1, tags: ['new'] }],
    });
  });

  it('applies a pipeline, and a check that finds the documents still to change', async () => {
    const journey = await initialized('typed_pipeline');
    const orders = journey.db.collection('orders');
    const [old, recent] = [new Date('2019-01-01T00:00:00Z'), new Date('2021-01-01T00:00:00Z')];
    const customerId = new ObjectId('64b000000000000000000001');
    await orders.insertMany([
      { step: 'open', n: 1, tags: ['a', 'b'], customerId, placedAt: old },
      { step: 'open', n: 2, tags: ['b'], customerId, placedAt: recent },
      { step: 'open', n: 4, tags: ['b'], placedAt: old },
    ]);
    const pending = `orders
      .match((f) => f.customerId.eq(new ObjectId('64b000000000000000000001')))
      .match((f) => f.placedAt.lt(new Date('2020-01-01T00:00:00Z')))
      .match((f) => f.step.eq('open'))`;

    const ops = await expectApplied(
      journey,
      `dataTransform('close', { check: { source: () => ${pending}.limit(1) }, run: () => ${pending}.updateMany((f) => [f.step.set('closed')]) }),
       dataTransform('totals', { run: () => orders.unwind('tags').group((f) => ({ _id: f.tags, total: acc.sum(f.n) })).out('totals') })`,
    );

    expect(
      await orders
        .find({}, { projection: { _id: 0, step: 1 } })
        .sort({ n: 1 })
        .toArray(),
    ).toEqual([{ step: 'closed' }, { step: 'open' }, { step: 'open' }]);
    expect(await journey.db.collection('totals').find().sort({ _id: 1 }).toArray()).toEqual([
      { _id: 'a', total: 1 },
      { _id: 'b', total: 7 },
    ]);
    expect(ops).toContain('"kind": "rawUpdateMany"');
    expect(ops).toContain('"$oid": "64b000000000000000000001"');
    expect(ops).not.toContain('"kind": "updateMany"');
  });

  it('copies documents, with a check that looks for those without a copy', async () => {
    const journey = await initialized('typed_copy');
    const orders = journey.db.collection('orders');
    await orders.insertMany(['closed', 'closed', 'open'].map((step, n) => ({ step, n, tags: [] })));
    const archive = journey.db.collection('archive');
    const copied = await orders.findOne({ n: 0 });
    await archive.insertOne({ ...copied, n: 10 });
    const closed = `orders.match((f) => f.step.eq('closed'))`;

    await expectApplied(
      journey,
      `dataTransform('archive', {
        check: {
          source: () => ${closed}
            .lookup((from) => from('archive').on((order, copy) => ({ local: order._id, foreign: copy._id })).as('copies'))
            .match((f) => f.rawPath('copies.0').exists(false))
            .limit(1),
        },
        run: () => ${closed}.merge({ into: 'archive', whenMatched: 'keepExisting' }),
      })`,
    );

    expect((await archive.find().sort({ n: 1 }).toArray()).map(({ n }) => n)).toEqual([1, 10]);
    expect(await orders.countDocuments()).toBe(3);
  });

  it('sets a field from another field of the document', async () => {
    const journey = await initialized('typed_field_from_field');
    const orders = journey.db.collection('orders');
    const placedAt = new Date('2019-01-01T00:00:00Z');
    await orders.insertMany([
      { step: 'closed', n: 1, tags: [], placedAt },
      { step: 'closed', n: 2, tags: [] },
    ]);
    const undated =
      'orders.match((f) => f.placedAt.exists(true)).match((f) => f.closedAt.exists(false))';

    await expectApplied(
      journey,
      `dataTransform('date', { check: { source: () => ${undated}.limit(1) }, run: () => ${undated}.updateMany((f) => [f.stage.set({ closedAt: f.placedAt.node })]) })`,
    );

    expect((await orders.find().sort({ n: 1 }).toArray()).map(({ closedAt }) => closedAt)).toEqual([
      placedAt,
      undefined,
    ]);
  });

  it('sets a field that the migration adds from another field of the document', async () => {
    const journey = await initialized('typed_new_field_from_field');
    const orders = journey.db.collection('orders');
    const placedAt = new Date('2019-01-01T00:00:00Z');
    await orders.insertMany([
      { step: 'closed', n: 1, tags: [], placedAt },
      { step: 'closed', n: 2, tags: [] },
    ]);
    const undated = '{ placedAt: { $exists: true }, shippedAt: { $exists: false } }';

    await expectApplied(
      journey,
      `dataTransform('date', {
        check: { source: () => rawAggregate('orders', [{ $match: ${undated} }, { $limit: 1 }]) },
        run: () => rawUpdateMany('orders', ${undated}, [{ $set: { shippedAt: '$placedAt' } }], { bypassDocumentValidation: true }),
      })`,
      'shippedAt DateTime?',
    );

    expect(
      (await orders.find().sort({ n: 1 }).toArray()).map(({ shippedAt }) => shippedAt),
    ).toEqual([placedAt, undefined]);
  });

  describe('after a check that its run does not satisfy, leaves the right data if the error is followed', () => {
    /** Applies `wrong`, which has to stop at its check, lets `repair` change the database, and applies `right` in its place. */
    async function follow(
      journey: MongoJourney,
      [wrong, right]: readonly [string, string],
      advice: string,
      repair: () => Promise<unknown>,
    ) {
      const { dir, emitted, output } = await author(journey, wrong);
      expect(emitted.exitCode, output).toBe(0);
      const failed = await runMigrate(journey.ctx);
      expect(failed.exitCode).not.toBe(0);
      expect(`${failed.stdout}\n${failed.stderr}`.replace(/\s+/g, ' ')).toContain(advice);
      await repair();
      const path = join(dir, 'migration.ts');
      const source = readFileSync(path, 'utf-8');
      expect(source).toContain(wrong);
      writeFileSync(
        path,
        source.replace(wrong, () => right),
      );
      const args = ['--dir', dir, '--config', journey.ctx.configPath];
      const again = await selfEmitMigration(journey.ctx, args);
      expect(again.exitCode, again.stderr).toBe(0);
      const applied = await runMigrate(journey.ctx);
      expect(applied.exitCode, applied.stderr).toBe(0);
    }

    const increment = (filter: string) =>
      `dataTransform('count', { check: { source: () => ${filter}.limit(1) }, run: () => ${filter}.updateMany((f) => [f.step.set('counted'), f.n.inc(1)]) })`;
    const one = `orders.match((f) => f.tags.eq(['p1']))`;

    it('for an inc that the corrected filters leave out', async () => {
      const journey = await initialized('follow_inc_left_out');
      const orders = journey.db.collection('orders');
      await orders.insertOne({ step: 'open', n: 5, tags: ['p1'] });
      await follow(
        journey,
        [increment(one), increment(`${one}.match((f) => f.step.ne('counted'))`)],
        'Leave a changed document as it is if they no longer select it.',
        async () => {},
      );
      expect(await orders.findOne()).toMatchObject({ step: 'counted', n: 6 });
    });

    it('for an inc that the corrected filters still select, once the whole update is undone', async () => {
      const journey = await initialized('follow_inc_undone');
      const orders = journey.db.collection('orders');
      await orders.insertOne({ step: 'open', n: 5, tags: ['p1'] });
      await follow(
        journey,
        [increment(one), increment(`${one}.match((f) => f.step.eq('open'))`)],
        'undo the whole update in it first.',
        () => orders.updateOne({}, { $set: { step: 'open', n: 5 } }),
      );
      expect(await orders.findOne()).toMatchObject({ step: 'counted', n: 6 });
    });

    it('for an upsert that changed a document that was there before', async () => {
      const journey = await initialized('follow_upsert');
      const orders = journey.db.collection('orders');
      await orders.insertOne({ step: 'hq', n: 1, tags: [] });
      const byId = `orders.match((f) => f._id.eq(new ObjectId('64b000000000000000000077')))`;
      const upsert = (target: string) =>
        `dataTransform('depot', { check: { source: () => ${byId}.limit(1), expect: 'notExists' }, run: () => ${target}.upsertOne((f) => [f.n.set(2), f.tags.setOnInsert([])${target === byId ? ", f.step.setOnInsert('depot')" : ''}]) })`;
      await follow(
        journey,
        [upsert(`orders.match((f) => f.step.eq('hq'))`), upsert(byId)],
        'remove the document if the upsert inserted it, or undo the change if it was there before',
        () => orders.updateOne({ step: 'hq' }, { $set: { n: 1 } }),
      );
      expect(
        await orders
          .find({}, { projection: { _id: 0 } })
          .sort({ n: 1 })
          .toArray(),
      ).toEqual([
        { step: 'hq', n: 1, tags: [] },
        { step: 'depot', n: 2, tags: [] },
      ]);
    });
  });

  it('inserts only what is missing, with a check that expects to find none', async () => {
    const journey = await initialized('typed_inserts');
    const orders = journey.db.collection('orders');
    await orders.insertMany(
      ['insertMany here', 'upsertOne here'].map((step) => ({ step, n: 1, tags: [] })),
    );
    const transform = (name: string, run: string, id = name) =>
      `dataTransform('${id}', { check: { source: () => orders.match((f) => f.step.eq('${name}')).limit(1), expect: 'notExists' }, run: () => ${run} })`;
    const insert = (step: string) =>
      transform(step, `orders.insertMany([{ step: '${step}', n: 2, tags: [] }])`);
    const upsert = (step: string, n: number, id = step) =>
      transform(
        step,
        `orders.match((f) => f.step.eq('${step}')).upsertOne((f) => [f.n.set(${n}), f.tags.setOnInsert([])])`,
        id,
      );

    const byId = `orders.match((f) => f._id.eq(new ObjectId('64b000000000000000000002')))`;

    await expectApplied(
      journey,
      [
        insert('insertMany here'),
        insert('insertMany missing'),
        upsert('upsertOne here', 2),
        upsert('upsertOne missing', 2),
        upsert('upsertOne missing', 3, 'upsertOne again'),
        `dataTransform('upsertOne by id', { check: { source: () => ${byId}.limit(1), expect: 'notExists' }, run: () => ${byId}.upsertOne((f) => [f.step.setOnInsert('upsertOne by id'), f.n.setOnInsert(1), f.tags.setOnInsert([])]) })`,
      ].join(',\n'),
    );

    expect(
      await orders
        .find({}, { projection: { _id: 0 } })
        .sort({ step: 1 })
        .toArray(),
    ).toEqual([
      { step: 'insertMany here', n: 1, tags: [] },
      { step: 'insertMany missing', n: 2, tags: [] },
      { step: 'upsertOne by id', n: 1, tags: [] },
      { step: 'upsertOne here', n: 1, tags: [] },
      { step: 'upsertOne missing', n: 2, tags: [] },
    ]);
    expect(await orders.findOne({ step: 'upsertOne by id' })).toMatchObject({
      _id: new ObjectId('64b000000000000000000002'),
    });
  });

  it('refuses a typed write of a field that the old validator does not know, and says to skip validation', async () => {
    const journey = await initialized('typed_new_field');
    const orders = journey.db.collection('orders');
    await orders.insertMany([1, 2].map((n) => ({ step: 'open', n, tags: [] })));
    const unfilled = 'orders.match((f) => f.note.exists(false))';

    const { dir, emitted, output } = await author(
      journey,
      `dataTransform('fill-note', { check: { source: () => ${unfilled}.limit(1) }, run: () => ${unfilled}.updateMany((f) => [f.note.set('none')]) })`,
    );
    expect(emitted.exitCode, output).toBe(0);
    const failed = await runMigrate(journey.ctx);
    expect(failed.exitCode).not.toBe(0);
    expect(`${failed.stdout}\n${failed.stderr}`.replace(/\s+/g, ' ')).toContain(
      'rawUpdateMany(collection, filter, update, { bypassDocumentValidation: true })',
    );

    const path = join(dir, 'migration.ts');
    const typed = `${unfilled}.updateMany((f) => [f.note.set('none')])`;
    const source = readFileSync(path, 'utf-8');
    expect(source).toContain(typed);
    writeFileSync(
      path,
      source.replace(
        typed,
        () =>
          `rawUpdateMany('orders', { note: { $exists: false } }, { $set: { note: 'none' } }, { bypassDocumentValidation: true })`,
      ),
    );
    const again = await selfEmitMigration(journey.ctx, [
      '--dir',
      dir,
      '--config',
      journey.ctx.configPath,
    ]);
    expect(again.exitCode, again.stderr).toBe(0);
    const applied = await runMigrate(journey.ctx);
    expect(applied.exitCode, applied.stderr).toBe(0);
    expect(await orders.distinct('note')).toEqual(['none']);
  });

  it('finishes an update that stopped half way, without changing a document twice', async () => {
    const journey = await initialized('typed_resumed');
    const orders = journey.db.collection('orders');
    await orders.insertMany(
      [1, 'two', 3].map((n) => ({ step: 'open', n, tags: [] })),
      { bypassDocumentValidation: true },
    );
    const open = `orders.match((f) => f.step.eq('open'))`;
    const { emitted, output } = await author(
      journey,
      `dataTransform('close', { check: { source: () => ${open}.limit(1) }, run: () => ${open}.updateMany((f) => [f.step.set('closed'), f.n.inc(10)]) })`,
    );
    expect(emitted.exitCode, output).toBe(0);

    expect((await runMigrate(journey.ctx)).exitCode).not.toBe(0);
    expect(await orders.countDocuments({ step: 'closed' })).toBe(1);
    await orders.updateOne({ n: 'two' }, { $set: { n: 2 } });
    const resumed = await runMigrate(journey.ctx);

    expect(resumed.exitCode, resumed.stderr).toBe(0);
    expect(await orders.find().sort({ n: 1 }).toArray()).toMatchObject(
      [11, 12, 13].map((n) => ({ step: 'closed', n })),
    );
  });
});
