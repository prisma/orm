import { textColumn } from '@internal/adapter-postgres/column-types';
import { field } from '@internal/sql-contract-ts/contract-builder';
import { PostgresContractSerializer } from '@internal/target-postgres/runtime';
import { blindCast } from '@internal/utils/casts';
import type { NextAction } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import { fragmentMember } from '../src/fragments';
import { orm } from '../src/orm';
import type { Contract } from './fixtures/polymorphism/generated/contract';
import contractJson from './fixtures/polymorphism/generated/contract.json' with { type: 'json' };
import { buildTestContextFromContract, createMockRuntime } from './helpers';

const contract = new PostgresContractSerializer().deserializeContract<Contract>(contractJson);

interface Untyped {
  [method: string]: (...args: unknown[]) => Untyped;
}

const db = blindCast<
  { readonly Task: Untyped; readonly Bug: Untyped; readonly Feature: Untyped },
  'a JavaScript caller'
>(orm({ runtime: createMockRuntime(), context: buildTestContextFromContract(contract) }).public);

const fragments = fragmentMember<Contract>();
const missingField = fragments.fragment({ nope: field.column(textColumn) }, (rows) => rows);
const wrongResult = fragments.fragment(
  { title: field.column(textColumn) },
  blindCast<<Rows>(rows: Rows) => Rows, 'a JavaScript caller'>(() => db.Task),
);
const badRow = { title: 'Crash', severity: 'high', priority: 1, code: 'x' };

async function refusalOf(run: () => unknown) {
  try {
    await run();
  } catch (error) {
    const { message, nextActions, meta } = blindCast<
      { message: string; nextActions?: readonly NextAction[]; meta: { model?: string } },
      'the client throws structured errors'
    >(error);
    return { message, nextActions, model: meta.model };
  }
  throw new Error('expected the call to be refused');
}

type Call = (bugs: Untyped) => unknown;

const onBug: readonly (readonly [string, Call, string])[] = [
  ['an unknown field', (b) => b['select']?.('nope'), 'Model "Bug" has no field "nope"'],
  ['a filter that is not one', (b) => b['where']?.({ title: undefined }), 'Bug'],
  ['an unknown relation', (b) => b['include']?.('nope'), "not found on model 'Bug'"],
  [
    'a fragment of a filtered collection',
    (b) => b['where']?.({ id: 1 })['fragment']?.((rows: unknown) => rows),
    'Cannot define a fragment from a collection of Bug that has a filter',
  ],
  [
    'a fragment that declares a field the model lacks',
    (b) => b['with']?.(missingField),
    'Cannot apply a fragment to Bug: it has no field nope',
  ],
  [
    'a fragment whose body returns another collection',
    (b) => b['with']?.(wrongResult),
    'its body did not return a collection of Bug',
  ],
  [
    'a second variant()',
    (b) => b['variant']?.('feature'),
    'variant("feature") cannot be called on a collection of "Bug", which is already narrowed to the variant "bug" of model "Task"; use it as it is, or call variant() on "Task"',
  ],
  [
    'an update without a condition',
    (b) => b['where']?.({})['updateAll']?.({ title: 'x' }),
    'Cannot updateAll Bug: its filter has no condition',
  ],
  [
    'an update of the discriminator',
    (b) => b['where']?.({ id: 1 })['updateAll']?.({ type: 'bug' }),
    'Update data for model "Bug" cannot set its discriminator "type"',
  ],
  [
    'relation data that is not a callback, on a base relation',
    (b) => b['create']?.({ ...badRow, project: {} }),
    'Relation field "project" on model "Bug" expects a mutator callback',
  ],
  [
    'relation data that is not a callback, on its own relation',
    (b) => b['create']?.({ ...badRow, assignee: {} }),
    'Relation field "assignee" on model "Bug" expects a mutator callback',
  ],
  [
    'a create after limit()',
    (b) => b['limit']?.(1)['create']?.(badRow),
    'Cannot create Bug: the collection has a limit',
  ],
];

const onFeature: readonly (readonly [string, Call, string])[] = [
  [
    'a value read from the other table',
    (f) => f['where']?.({ id: 1 })['updateAll']?.((row: { id: unknown }) => ({ priority: row.id })),
    'Cannot set "priority" of model "Feature" from column "id" of table "tasks"',
  ],
  [
    'createAndCount()',
    (f) => f['createAndCount']?.([badRow]),
    'createAndCount() is not supported for MTI variant "Feature"',
  ],
  [
    'createAll() with onConflict',
    (f) => f['createAll']?.([badRow], { onConflict: 'skip' }),
    'not supported on variant "Feature"',
  ],
];

describe('a refusal names the variant, on its own collection and after variant()', () => {
  it.each(onBug)('%s', async (_name, call, message) => {
    const own = await refusalOf(() => call(db.Bug));
    expect(own).toMatchObject({ model: 'Bug', message: expect.stringContaining(message) });
    const narrowed = db.Task['variant']?.('bug');
    expect(await refusalOf(() => call(narrowed ?? db.Task))).toEqual(own);
  });

  it.each(onFeature)('%s', async (_name, call, message) => {
    expect(await refusalOf(() => call(db.Feature))).toMatchObject({
      model: 'Feature',
      message: expect.stringContaining(message),
    });
  });

  it('and the advice for a fragment of a filtered collection works', async () => {
    const { nextActions } = await refusalOf(() =>
      db.Bug['where']?.({ id: 1 })['fragment']?.((rows: unknown) => rows),
    );
    expect(nextActions).toEqual([
      {
        kind: 'user-choice',
        label:
          "Call fragment on the model's root collection, such as db.orm.public.Bug.fragment(...), and apply the other calls where the fragment is used.",
      },
    ]);
    const titled = db.Bug['fragment']?.((rows: Untyped) => rows['where']?.({ title: 'Crash' }));
    expect(db.Bug['where']?.({ id: 1 })['with']?.(titled)).toMatchObject({
      state: { variantValue: 'bug' },
    });
  });
});
