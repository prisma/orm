import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { describe, expect, it } from 'vitest';
import { Collection } from '../src/collection';
import type { Contract } from './fixtures/polymorphism/generated/contract';
import contractJson from './fixtures/polymorphism/generated/contract.json' with { type: 'json' };
import { buildTestContextFromContract, createMockRuntime } from './helpers';

const context = buildTestContextFromContract(
  new PostgresContractSerializer().deserializeContract<Contract>(contractJson),
);

function collections() {
  const runtime = createMockRuntime();
  const of = <Model extends 'Task' | 'Project'>(model: Model) =>
    new Collection({ runtime, context }, model, { namespaceId: 'public' });
  return { runtime, tasks: of('Task'), projects: of('Project') };
}

const variantRequired = (method: string) =>
  expect.objectContaining({
    code: 'ORM.VARIANT_REQUIRED',
    message: `${method}() on polymorphic model "Task" needs a variant: call variant(value) first`,
    nextActions: [
      {
        kind: 'user-choice',
        label: `Call variant(value) before ${method}(). The values are "bug", "epic" and "feature".`,
      },
    ],
    meta: {
      method,
      model: 'Task',
      namespaceId: 'public',
      variants: ['bug', 'epic', 'feature'],
    },
  });

const fieldRequired = (method: string, field: string, variant: string, variantModel: string) =>
  expect.objectContaining({
    code: 'ORM.FIELD_REQUIRED',
    message: `${method}() on variant "${variantModel}" of model "Task" has no value for the required field "${field}"`,
    meta: { method, model: 'Task', field, variant },
  });

describe('a create on a polymorphic model without variant()', () => {
  it('is refused before any statement', async () => {
    const { runtime, tasks, projects } = collections();
    const row = { title: 'Crash', type: 'bug' };

    // @ts-expect-error needs variant()
    await expect(tasks.create(row)).rejects.toThrow(variantRequired('create'));
    // @ts-expect-error needs variant()
    expect(() => tasks.createAll([row])).toThrow(variantRequired('createAll'));
    expect(() => tasks.createAll([])).toThrow(variantRequired('createAll'));
    // @ts-expect-error needs variant()
    await expect(tasks.createAndCount([row])).rejects.toThrow(variantRequired('createAndCount'));
    // @ts-expect-error needs variant()
    await expect(tasks.upsert({ create: { id: 1, ...row }, update: {} })).rejects.toThrow(
      variantRequired('upsert'),
    );
    await expect(
      projects.create({
        name: 'Launch',
        // @ts-expect-error needs variant()
        tasks: (related) => related.create(row),
      }),
    ).rejects.toThrow(variantRequired('create'));
    expect(runtime.executions).toEqual([]);
  });

  it('is refused when a relation callback returns a mutation built by hand', async () => {
    const { runtime, projects } = collections();
    await expect(
      projects.create({
        name: 'Launch',
        tasks: () => ({ kind: 'create', data: [{ title: 'Export', type: 'feature' }] }),
      }),
    ).rejects.toThrow(variantRequired('create'));
    expect(runtime.executions).toEqual([]);
  });
});

describe('a create on a variant without its required field', () => {
  it('is refused before any statement, for a field left out, undefined or null', async () => {
    const { runtime, tasks } = collections();
    const bugs = tasks.variant('bug');
    const refusal = (method: string) => fieldRequired(method, 'severity', 'bug', 'Bug');

    // @ts-expect-error severity is required
    await expect(bugs.create({ title: 'Crash' })).rejects.toThrow(refusal('create'));
    // @ts-expect-error severity is required
    await expect(bugs.create({ title: 'Crash', severity: undefined })).rejects.toThrow(
      refusal('create'),
    );
    // @ts-expect-error severity is not nullable
    await expect(bugs.create({ title: 'Crash', severity: null })).rejects.toThrow(
      refusal('create'),
    );
    // @ts-expect-error severity is required
    expect(() => bugs.createAll([{ title: 'Crash' }])).toThrow(refusal('createAll'));
    // @ts-expect-error severity is required
    await expect(bugs.createAndCount([{ title: 'Crash' }])).rejects.toThrow(
      refusal('createAndCount'),
    );
    await expect(
      // @ts-expect-error severity is required
      bugs.upsert({ create: { id: 1, title: 'Crash' }, update: { title: 'Crash' } }),
    ).rejects.toThrow(refusal('upsert'));
    expect(runtime.executions).toEqual([]);
  });

  it('is refused on a variant with its own table', async () => {
    const { runtime, tasks } = collections();
    // @ts-expect-error priority is required
    await expect(tasks.variant('feature').create({ title: 'Export' })).rejects.toThrow(
      fieldRequired('create', 'priority', 'feature', 'Feature'),
    );
    expect(runtime.executions).toEqual([]);
  });

  it('names a field the variant does not have before the one that is missing', async () => {
    const { tasks } = collections();
    await expect(
      // @ts-expect-error severty is not a field of Bug
      tasks.variant('bug').create({ title: 'Crash', severty: 'high' }),
    ).rejects.toMatchObject({ code: 'ORM.FIELD_UNKNOWN' });
  });
});
