/**
 * A MongoDB data transform written with the typed query builder applies with `db migrate`.
 *
 * Each test writes a `migration.ts`, runs it to write `ops.json`, and applies it: every kind of write the builder has, a pipeline with stages, a check, and the mistakes that write no `ops.json`.
 */

import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
import { mongoTypedQueryImports } from '../utils/journey-workspace-helpers';
import {
  type MongoJourney,
  planAndMigrate,
  useMongoJourneys,
  useSchema,
} from '../utils/mongo-stored-name-journeys';

const schema = (fields: string) => `// use prisma-8

model Order {
  id         ObjectId  @id @map("_id")
  step       String
  n          Int?
  customerId ObjectId?
  placedAt   DateTime?
  tags       String[]
${fields}

  @@map("orders")
}
`;

const HEADER = `import { ObjectId } from 'mongodb';
${mongoTypedQueryImports()}const orders = query.from('orders');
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
  async function author(journey: MongoJourney, operations: string) {
    await useSchema(journey, schema('  note String?'), 'add a field');
    const { ctx, origin } = journey;
    const planned = await runMigrationPlan(ctx, ['--name', 'typed', '--from', origin ?? '']);
    expect(planned.exitCode, planned.stderr).toBe(0);
    const dir = join(ctx.testDir, 'migrations/app', latestMigrationDirName(ctx));
    const path = join(dir, 'migration.ts');
    writeFileSync(
      path,
      readFileSync(path, 'utf-8')
        .replace(/import \{ ?/, 'import { dataTransform, placeholder, ')
        .replace(/\nclass /, () => `\n${HEADER}\nclass `)
        .replace('return [', () => `return [\n${operations},\n`),
    );
    const opsPath = join(dir, 'ops.json');
    rmSync(opsPath);
    const emitted = await selfEmitMigration(ctx, ['--dir', dir, '--config', ctx.configPath]);
    return { emitted, output: `${emitted.stdout}\n${emitted.stderr}`, opsPath };
  }

  async function expectApplied(journey: MongoJourney, operations: string) {
    const { emitted, output, opsPath } = await author(journey, operations);
    expect(emitted.exitCode, output).toBe(0);
    const applied = await runMigrate(journey.ctx);
    expect(applied.exitCode, `${applied.stdout}\n${applied.stderr}`).toBe(0);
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

  it('inserts only what is missing, with a check that expects to find none', async () => {
    const journey = await initialized('typed_inserts');
    const orders = journey.db.collection('orders');
    await orders.insertMany(
      ['insertMany here', 'upsertOne here'].map((step) => ({ step, n: 1, tags: [] })),
    );
    const transform = (name: string, run: string) =>
      `dataTransform('${name}', { check: { source: () => orders.match((f) => f.step.eq('${name}')).limit(1), expect: 'notExists' }, run: () => ${run} })`;
    const insert = (step: string) =>
      transform(step, `orders.insertMany([{ step: '${step}', n: 2, tags: [] }])`);
    const upsert = (step: string) =>
      transform(
        step,
        `orders.match((f) => f.step.eq('${step}')).upsertOne((f) => [f.n.set(2), f.tags.setOnInsert([])])`,
      );

    await expectApplied(
      journey,
      [
        insert('insertMany here'),
        insert('insertMany missing'),
        upsert('upsertOne here'),
        upsert('upsertOne missing'),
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
      { step: 'upsertOne here', n: 1, tags: [] },
      { step: 'upsertOne missing', n: 2, tags: [] },
    ]);
  });

  it('refuses an object given to match(), shows the callback, and writes no ops.json', async () => {
    const journey = await initialized('typed_object_filter');
    const { emitted, output, opsPath } = await author(
      journey,
      `dataTransform('close', { run: () => orders.match({ step: 'open' }).deleteMany() })`,
    );
    expect(emitted.exitCode, output).not.toBe(0);
    expect(output).toContain('ORM.ARGUMENT_INVALID');
    expect(output).toContain('(f) => f.step.eq("open")');
    expect(existsSync(opsPath)).toBe(false);
  });

  it('prints one error when several transforms are refused', async () => {
    const journey = await initialized('typed_two_refusals');
    const { emitted, output, opsPath } = await author(
      journey,
      `dataTransform('first', { run: () => placeholder('first:run') }),
       dataTransform('second', { run: () => orders.match({ step: 'open' }).deleteMany() })`,
    );
    expect(emitted.exitCode, output).not.toBe(0);
    expect(output).toContain('MIGRATION.UNFILLED_PLACEHOLDER');
    expect(output).not.toContain('ORM.ARGUMENT_INVALID');
    expect(output).not.toContain('nhandled');
    expect(existsSync(opsPath)).toBe(false);
  });
});
