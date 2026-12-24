import {
  InsertOneCommand,
  MongoAggFieldRef,
  MongoFieldFilter,
} from '@internal/mongo-query-ast/execution';
import { isStructuredError } from '@internal/utils/structured-error';
import { describe, expect, it } from 'vitest';
import type { PipelineChain } from '../src/builder';
import { collection } from '../src/contract-free/collection';
import { fn } from '../src/expression-helpers';
import { mongoQuery } from '../src/query';
import type { ModelToDocShape } from '../src/types';
import { contextOf } from './fixtures/test-context';
import type { TContract } from './fixtures/test-contract';
import { testContract, testContractJson } from './fixtures/test-contract';

const orders = () => mongoQuery({ context: contextOf(testContract) }).from('orders');

type FamReachableChain = PipelineChain<
  TContract,
  ModelToDocShape<TContract, 'Order'>,
  'update-cleared',
  'fam-ok',
  'past-leading'
>;

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    return isStructuredError(error) ? error.code : undefined;
  }
  return undefined;
}

describe('structured error codes', () => {
  it('raises ORM.ARGUMENT_INVALID for a duplicate update operation', () => {
    expect(
      codeOf(() =>
        orders()
          .match((f) => f.status.eq('new'))
          .updateMany((f) => [f.amount.set(1), f.amount.set(2)]),
      ),
    ).toBe('ORM.ARGUMENT_INVALID');
  });

  it('raises ORM.MUTATION_DATA_MISSING for insertMany with an empty batch', () => {
    expect(codeOf(() => orders().insertMany([]))).toBe('ORM.MUTATION_DATA_MISSING');
  });

  it('raises ORM.OPERATION_UNSUPPORTED for findOneAndUpdate after skip', () => {
    const chain = orders()
      .match((f) => f.status.eq('new'))
      .skip(5) as unknown as FamReachableChain;
    expect(codeOf(() => chain.findOneAndUpdate((f) => [f.status.set('bad')]))).toBe(
      'ORM.OPERATION_UNSUPPORTED',
    );
  });

  it('raises ORM.MODEL_UNKNOWN for an unknown root', () => {
    const p = mongoQuery({ context: contextOf(testContract) });
    expect(codeOf(() => p.from('nonexistent' as 'orders'))).toBe('ORM.MODEL_UNKNOWN');
  });

  it('raises CONTRACT.MODEL_UNKNOWN when a root references a missing model', () => {
    const patched = {
      ...testContractJson,
      roots: {
        ...testContractJson.roots,
        orders: { $ref: '#/domain/models/Ghost', model: 'Ghost' },
      },
    };
    const p = mongoQuery({ context: contextOf(patched as unknown as TContract) });
    expect(codeOf(() => p.from('orders'))).toBe('CONTRACT.MODEL_UNKNOWN');
  });

  it('raises CONTRACT.VALIDATION_FAILED when the contract has no storageHash', () => {
    const p = mongoQuery({
      context: contextOf({ ...testContract, storage: {} } as unknown as TContract),
    });
    expect(codeOf(() => p.rawCommand(new InsertOneCommand('orders', { status: 'new' })))).toBe(
      'CONTRACT.VALIDATION_FAILED',
    );
  });
});

/** A migration file runs without a type check, so an object of fields and values reaches `match`. */
describe('a filter that is not a filter expression', () => {
  const contractFree = () => collection('orders');
  const refusal = (method: string, given: string, callback: string) =>
    expect.objectContaining({
      code: 'ORM.ARGUMENT_INVALID',
      message: `${method}() takes a callback that returns a filter, not ${given}. Write ${callback}.`,
      meta: { problem: 'not-a-filter', method },
    });

  it.each<readonly [name: string, match: (filter: never) => unknown]>([
    ['a collection', (filter) => orders().match(filter)],
    [
      'a filtered collection',
      (filter) =>
        orders()
          .match((f) => f.status.eq('new'))
          .match(filter),
    ],
    ['a pipeline', (filter) => orders().limit(1).match(filter)],
    ['a contract-free collection', (filter) => contractFree().match(filter)],
    [
      'a contract-free filter',
      (filter) =>
        contractFree()
          .match(() => MongoFieldFilter.eq('a', 1))
          .match(filter),
    ],
    ['a contract-free aggregate', (filter) => contractFree().aggregate().match(filter)],
  ])('is refused by match() of %s, with the callback to write', (_name, match) => {
    expect(() => match({ status: 'open' } as never)).toThrow(
      refusal('match', 'an object of fields and values', '(f) => f.status.eq("open")'),
    );
  });

  const object = 'an object of fields and values';
  const example = '(f) => f.status.eq("active")';

  it.each<readonly [given: unknown, kind: string, callback: string]>([
    [{ status: 'open', tries: 3 }, object, '(f) => f.status.eq("open").and(f.tries.eq(3))'],
    [{ status: { $in: ['open'] } }, object, '(f) => f.status.in(…)'],
    [{ customer: new Date(0) }, object, '(f) => f.customer.eq(…)'],
    [{ 'home.city': 'x' }, object, example],
    [{ stage: 'x' }, object, example],
    [{}, object, example],
    [undefined, 'undefined', example],
    [() => ({ status: 'open' }), object, '(f) => f.status.eq("open")'],
    [() => () => true, 'a function', example],
    [new Date(0), 'something that is not a filter', example],
    [(f: { status: unknown }) => f.status, 'a field alone', '(f) => f.status.eq(…)'],
    [
      (f: { amount: never }) => fn.multiply(f.amount, f.amount),
      'an aggregation expression',
      '(f) => expr(…) around it, with expr from "@prisma/orm-mongo/query-builder"',
    ],
    [
      (f: (path: string) => unknown) => f('home.city'),
      'a field alone',
      '(f) => f("home.city").eq(…)',
    ],
  ])('says for %o what it is and what to write', (given, kind, callback) => {
    expect(() => orders().match(given as never)).toThrow(refusal('match', kind, callback));
  });

  it.each<readonly [name: string, stage: () => unknown]>([
    [
      'geoNear() takes a filter expression as query',
      () => orders().geoNear({ near: {}, distanceField: 'd', query: { a: 1 } as never }),
    ],
    [
      'graphLookup() takes a filter expression as restrictSearchWithMatch',
      () =>
        orders().graphLookup({
          from: 'orders',
          startWith: MongoAggFieldRef.of('a'),
          connectFromField: 'a',
          connectToField: 'b',
          as: 'c',
          restrictSearchWithMatch: { a: 1 } as never,
        }),
    ],
  ])('is refused where %s', (message, stage) => {
    expect(stage).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: expect.stringContaining(message),
      }),
    );
  });

  it('is refused by upsertOne()', () => {
    expect(() =>
      orders().upsertOne((() => ({ status: 'open' })) as never, (f) => [f.amount.set(1)]),
    ).toThrow(refusal('upsertOne', 'an object of fields and values', '(f) => f.status.eq("open")'));
  });
});

describe('an update callback that does not return a list', () => {
  it.each<readonly [name: string, returned: string, callback: (f: never) => unknown]>([
    [
      'one update',
      'something else',
      (f: { status: { set(value: string): unknown } }) => f.status.set('x'),
    ],
    ['nothing', 'nothing', () => undefined],
  ])('is refused when it returns %s', (_name, returned, callback) => {
    expect(() =>
      orders()
        .match((f) => f.status.eq('new'))
        .updateMany(callback as never),
    ).toThrow(
      expect.objectContaining({
        code: 'ORM.ARGUMENT_INVALID',
        message: `The update callback must return a list of updates, and returned ${returned}. Write (f) => [f.amount.set(0)], with the brackets.`,
      }),
    );
  });
});
