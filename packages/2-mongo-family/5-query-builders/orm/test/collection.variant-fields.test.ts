import { AsyncIterableResult } from '@internal/framework-components/runtime';
import type { MongoQueryExecutor, MongoQueryPlan } from '@internal/mongo-query-ast/execution';
import { MongoParamRef } from '@internal/mongo-value';
import { describe, expect, it } from 'vitest';
import type { Contract } from '../../../1-foundation/mongo-contract/test/fixtures/orm-contract';
import ormContractJson from '../../../1-foundation/mongo-contract/test/fixtures/orm-contract.json';
import { createMongoCollection } from '../src/collection';
import { collectionContext } from './collection-context';

const contract = ormContractJson as unknown as Contract;

function recordingExecutor() {
  const plans: MongoQueryPlan[] = [];
  const executor: MongoQueryExecutor = {
    query<Row>(plan: MongoQueryPlan<Row>): AsyncIterableResult<Row> {
      plans.push(plan as MongoQueryPlan);
      async function* gen(): AsyncGenerator<Row> {
        yield { _id: 'id-1', insertedId: 'id-1' } as Row;
      }
      return new AsyncIterableResult(gen());
    },
    async execute(plan: MongoQueryPlan) {
      plans.push(plan);
      return { affectedRows: 1 };
    },
  };
  return { executor, plans };
}

function paramRefs(value: unknown): MongoParamRef[] {
  if (value instanceof MongoParamRef) return [value];
  if (typeof value !== 'object' || value === null) return [];
  return Object.values(value).flatMap(paramRefs);
}

describe('a variant collection', () => {
  it("encodes a field declared only on the variant with the variant field's codec", async () => {
    const { executor, plans } = recordingExecutor();
    await createMongoCollection(collectionContext(contract, executor), 'Task')
      .variant('bug')
      .create({ title: 'Crash', assigneeId: 'a1', severity: 'high', comments: [] });

    const severity = paramRefs(plans[0]?.command).find((ref) => ref.name === 'severity');
    expect(severity).toEqual(
      new MongoParamRef('high', {
        codecId: 'mongo/string@1',
        name: 'severity',
        collection: 'tasks',
      }),
    );
  });

  it("decodes a field declared only on the variant with the variant field's codec", async () => {
    const { executor, plans } = recordingExecutor();
    await createMongoCollection(collectionContext(contract, executor), 'Task')
      .variant('bug')
      .all()
      .toArray();

    expect(plans[0]?.resultShape).toMatchObject({
      kind: 'document',
      fields: { severity: { kind: 'leaf', codecId: 'mongo/string@1' } },
    });
  });

  it("encodes a variant field an update sets, by object and by callback, with the variant field's codec", async () => {
    const { executor, plans } = recordingExecutor();
    const bugs = createMongoCollection(collectionContext(contract, executor), 'Task')
      .variant('bug')
      .where({ title: 'Crash' });
    await bugs.updateAndCount({ severity: 'high' });
    await bugs.updateAndCount((u) => [u.severity.set('high')]);

    expect(
      plans.map((plan) => paramRefs(plan.command).find((ref) => ref.name === 'severity')),
    ).toEqual([
      new MongoParamRef('high', {
        codecId: 'mongo/string@1',
        name: 'severity',
        collection: 'tasks',
      }),
      new MongoParamRef('high', {
        codecId: 'mongo/string@1',
        name: 'severity',
        collection: 'tasks',
      }),
    ]);
  });

  it('attaches one shape per variant to a read of the base collection', async () => {
    const { executor, plans } = recordingExecutor();
    await createMongoCollection(collectionContext(contract, executor), 'Task').all().toArray();

    expect(plans[0]?.resultShape).toMatchObject({
      kind: 'document',
      variants: {
        discriminatorField: 'type',
        byValue: {
          bug: {
            type: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
            severity: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
          },
          feature: {
            type: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
            priority: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
            targetRelease: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
          },
        },
      },
    });
  });

  it('keeps only the selected fields in each variant shape', async () => {
    const { executor, plans } = recordingExecutor();
    await createMongoCollection(collectionContext(contract, executor), 'Task')
      .select('type')
      .all()
      .toArray();

    const shape = plans[0]?.resultShape;
    expect(shape).toMatchObject({
      kind: 'document',
      fields: { type: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false } },
      variants: {
        discriminatorField: 'type',
        byValue: {
          bug: { type: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false } },
          feature: { type: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false } },
        },
      },
    });
    if (shape?.kind === 'document') {
      expect(shape.variants?.byValue['bug']).not.toHaveProperty('severity');
      expect(shape.variants?.byValue['feature']).not.toHaveProperty('priority');
    }
  });

  it('decodes the document a write returns through the same variant shapes', async () => {
    const { executor, plans } = recordingExecutor();
    await createMongoCollection(collectionContext(contract, executor), 'Task').create({
      title: 'Crash',
      type: 'bug',
      assigneeId: 'a1',
    });

    expect(plans[0]?.resultShape).toMatchObject({
      kind: 'document',
      fields: {
        document: {
          kind: 'document',
          row: true,
          variants: {
            discriminatorField: 'type',
            byValue: {
              bug: { severity: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false } },
            },
          },
        },
      },
    });
  });

  it('carries the variant shapes of a polymorphic include target', async () => {
    const { executor, plans } = recordingExecutor();
    await createMongoCollection(collectionContext(contract, executor), 'User')
      .include('tasks')
      .all()
      .toArray();

    expect(plans[0]?.resultShape).toMatchObject({
      kind: 'document',
      fields: {
        tasks: {
          kind: 'array',
          nullable: false,
          element: {
            kind: 'document',
            nullable: false,
            variants: {
              discriminatorField: 'type',
              byValue: {
                bug: { severity: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false } },
                feature: {
                  priority: { kind: 'leaf', codecId: 'mongo/string@1', nullable: false },
                },
              },
            },
          },
        },
      },
    });
  });

  it('gives a narrowed .variant() collection one shape with the base and variant fields', async () => {
    const { executor, plans } = recordingExecutor();
    await createMongoCollection(collectionContext(contract, executor), 'Task')
      .variant('bug')
      .all()
      .toArray();

    const shape = plans[0]?.resultShape;
    if (shape?.kind !== 'document') throw new Error('expected a document result shape');
    expect(shape.variants).toBeUndefined();
    expect(shape.fields['severity']).toEqual({
      kind: 'leaf',
      codecId: 'mongo/string@1',
      nullable: false,
    });
    expect(shape.fields['title']).toEqual({
      kind: 'leaf',
      codecId: 'mongo/string@1',
      nullable: false,
    });
  });
});
