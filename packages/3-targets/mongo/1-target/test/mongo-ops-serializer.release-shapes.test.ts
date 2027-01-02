import { computeMigrationHash } from '@internal/migration-tools/hash';
import {
  MongoMergeStage,
  RawFindOneAndDeleteCommand,
  RawFindOneAndUpdateCommand,
} from '@internal/mongo-query-ast/execution';
import { describe, expect, it } from 'vitest';
import {
  deserializeDmlCommand,
  deserializeMongoOps,
  deserializeMongoQueryPlan,
  deserializePipelineStage,
} from '../src/core/migrations/mongo-ops-serializer';

const meta = { target: 'mongo', storageHash: 'sha256:abc', lane: 'mongo-raw' };

function plan(extra: Record<string, unknown>): Record<string, unknown> {
  return {
    collection: 'users',
    command: { kind: 'rawAggregate', collection: 'users', pipeline: [{ $match: {} }] },
    meta,
    ...extra,
  };
}

function withoutResultShape(key: string, value: unknown): unknown {
  return key === 'resultShape' ? undefined : value;
}

describe('a query plan in a data transform', () => {
  it('reads the result shape the query builder writes for a pipeline on a model', () => {
    const resultShape = {
      kind: 'document',
      fields: {
        name: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
        tags: {
          kind: 'array',
          nullable: false,
          element: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
        },
      },
    };
    expect(deserializeMongoQueryPlan(plan({ resultShape }))).toMatchObject({
      collection: 'users',
      meta,
    });
  });

  it('keeps the bytes and the hash of a file whose queries hold a result shape', () => {
    const shaped = plan({ resultShape: { kind: 'unknown' } });
    const check = {
      description: 'check',
      source: shaped,
      filter: { kind: 'exists', field: '_id', exists: true },
      expect: 'exists',
    };
    const ops = [
      {
        id: 'data_transform.t',
        label: 'Data transform: t',
        operationClass: 'data' as const,
        name: 't',
        precheck: [check],
        run: [shaped],
        postcheck: [{ ...check, expect: 'notExists' }],
      },
    ];
    const bytes = JSON.stringify(ops, null, 2);
    const metadata = { from: null, to: 'to', providedInvariants: [], createdAt: '' };
    const hash = computeMigrationHash(metadata, ops);
    const [read] = deserializeMongoOps(ops);

    expect(read).toMatchObject({
      run: [{ collection: 'users', command: { kind: 'rawAggregate', pipeline: [{ $match: {} }] } }],
      postcheck: [{ expect: 'notExists' }],
    });
    expect(JSON.stringify(ops, null, 2)).toBe(bytes);
    expect(computeMigrationHash(metadata, JSON.parse(bytes))).toBe(hash);
    expect(hash).not.toBe(
      computeMigrationHash(metadata, JSON.parse(JSON.stringify(ops, withoutResultShape))),
    );
  });

  it('reads plan meta with entries no reader acts on, such as the parameter descriptors a hand-written plan carries', () => {
    expect(
      deserializeMongoQueryPlan(plan({ meta: { ...meta, paramDescriptors: [] } })).meta,
    ).toEqual(meta);
  });

  it('refuses plan meta whose entries the reader acts on are malformed', () => {
    expect(() => deserializeMongoQueryPlan(plan({ meta: { ...meta, lane: 1 } }))).toThrow(
      /meta\.lane must be a string/,
    );
  });
});

describe('a find-and-modify command', () => {
  it('keeps the sort and the document to return of rawFindOneAndUpdate', () => {
    const cmd = new RawFindOneAndUpdateCommand(
      'users',
      { status: 'pending' },
      { $set: { status: 'done' } },
      false,
      { createdAt: 1 },
      'after',
    );
    expect(deserializeDmlCommand(JSON.parse(JSON.stringify(cmd)))).toMatchObject({
      sort: { createdAt: 1 },
      returnDocument: 'after',
    });
  });

  it('keeps the sort of rawFindOneAndDelete', () => {
    const cmd = new RawFindOneAndDeleteCommand('users', { status: 'pending' }, { createdAt: -1 });
    expect(deserializeDmlCommand(JSON.parse(JSON.stringify(cmd)))).toMatchObject({
      sort: { createdAt: -1 },
    });
  });
});

describe('a $merge stage', () => {
  const merge = new MongoMergeStage({
    into: { db: 'archive', coll: 'users' },
    on: ['_id'],
    whenMatched: 'replace',
    whenNotMatched: 'insert',
  });

  it('reads every field it defines', () => {
    expect(deserializePipelineStage(JSON.parse(JSON.stringify(merge)))).toEqual(merge);
  });

  it.each([
    ['the stage', (json: Record<string, unknown>) => json, 'unexpected must be removed'],
    [
      'its target collection',
      (json: Record<string, unknown>) => json['into'] as Record<string, unknown>,
      'into.unexpected must be removed',
    ],
  ])('refuses a key %s does not define', (_, placeOf, reason) => {
    const json = JSON.parse(JSON.stringify(merge));
    placeOf(json)['unexpected'] = true;
    expect(() => deserializePipelineStage(json)).toThrow(reason);
  });

  it('refuses a target collection that is neither a name nor a database and collection', () => {
    const json = { ...JSON.parse(JSON.stringify(merge)), into: 3 };
    expect(() => deserializePipelineStage(json)).toThrow(/into/);
  });
});

describe('a query of the query builder that 8.0.1 stored and no release can read', () => {
  const operation = (part: object) => ({
    id: 'data_transform.t',
    label: 't',
    operationClass: 'data',
    name: 't',
    precheck: [],
    run: [],
    postcheck: [],
    ...part,
  });
  const builderPlan = (command: object) => ({ collection: 'users', command, meta });
  const update = { kind: 'updateMany', collection: 'users', filter: {}, update: {}, upsert: false };
  const unwind = { kind: 'aggregate', collection: 'users', pipeline: [{ kind: 'unwind' }] };

  it.each([
    ['a write', { run: [builderPlan(update)] }],
    [
      'a stage of a check',
      {
        precheck: [{ description: 'c', source: builderPlan(unwind), filter: {}, expect: 'exists' }],
      },
    ],
  ])('says for %s to run its migration.ts again', (_name, part) => {
    expect(() => deserializeMongoOps([operation(part)])).toThrow(
      expect.objectContaining({
        fix: expect.stringContaining("Run the migration's migration.ts with node"),
        nextActions: [expect.objectContaining({ command: 'node <migration folder>/migration.ts' })],
      }),
    );
  });

  it('still reads a pipeline that 8.0.1 could apply, also as the run', () => {
    const copy = {
      kind: 'aggregate',
      collection: 'users',
      pipeline: [
        {
          kind: 'match',
          filter: { kind: 'field', field: 'kind', op: '$eq', value: 'guest' },
        },
        { kind: 'merge', into: 'guests', whenMatched: 'replace' },
      ],
    };
    const [read] = deserializeMongoOps([operation({ run: [builderPlan(copy)] })]);
    expect(JSON.parse(JSON.stringify(read))).toMatchObject({ run: [{ command: copy }] });
  });

  it('still reads an addFields stage, because 8.0.1 applied such a migration when its check found nothing to do', () => {
    const copy = {
      kind: 'aggregate',
      collection: 'users',
      pipeline: [
        { kind: 'addFields', fields: { a: { kind: 'literal', value: { b: 1 } } } },
        { kind: 'merge', into: 'guests' },
      ],
    };
    const [read] = deserializeMongoOps([operation({ run: [builderPlan(copy)] })]);
    expect(JSON.parse(JSON.stringify(read))).toMatchObject({ run: [{ command: copy }] });
  });

  it('still reads a raw insert whose check expects to find a document, which dataTransform refuses', () => {
    const source = {
      collection: 'users',
      command: { kind: 'rawAggregate', collection: 'users', pipeline: [{ $match: { n: 1 } }] },
      meta,
    };
    const insert = { kind: 'rawInsertOne', collection: 'users', document: { n: 1 } };
    const filter = { kind: 'exists', field: '_id', exists: true };
    const stored = operation({
      precheck: [{ description: 'c', source, filter, expect: 'exists' }],
      run: [{ collection: 'users', command: insert, meta }],
      postcheck: [{ description: 'c', source, filter, expect: 'notExists' }],
    });
    expect(JSON.parse(JSON.stringify(deserializeMongoOps([stored])))).toMatchObject([stored]);
  });

  it('says for an extension to ask its author, whose migration.ts the user does not have', () => {
    expect(() =>
      deserializeMongoOps([operation({ run: [builderPlan(update)] })], { space: 'cipherstash' }),
    ).toThrow(
      expect.objectContaining({
        fix: expect.stringMatching(/^(?!.*migration\.ts with node).*extension/),
      }),
    );
  });

  it('does not say so for a raw command', () => {
    const raw = { kind: 'rawUpdateMany', collection: 'users', filter: {}, update: {}, other: 1 };
    expect(() => deserializeMongoOps([operation({ run: [builderPlan(raw)] })])).toThrow(
      expect.objectContaining({ fix: expect.stringContaining('report it with the operation') }),
    );
  });
});
