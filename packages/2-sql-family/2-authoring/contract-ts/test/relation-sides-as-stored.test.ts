import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { describe, expect, it } from 'vitest';
import { field, type ModelLike, model, rel } from '../src/contract-builder';
import { columnDescriptor } from './helpers/column-descriptor';
import { defineTestContract } from './helpers/define-test-contract';

const int = columnDescriptor('pg/int4@1');

type Relations = Record<string, unknown>;
type Models = Record<string, unknown>;

const build = (models: Models): Contract<SqlStorage> =>
  defineTestContract({ models: models as Record<string, ModelLike> });

function storedRelation(contract: Contract<SqlStorage>, modelName: string, name: string) {
  const relation = contract.domain.namespaces['public']?.models[modelName]?.relations[name];
  if (relation === undefined || !('on' in relation)) throw new Error(`no ${modelName}.${name}`);
  return relation;
}

/** Whether the build accepts the models; any refusal other than a contradiction fails the test. */
function accepts(models: Models): boolean {
  try {
    build(models);
    return true;
  } catch (error) {
    expect(error).toMatchObject({ meta: { reason: 'join-fields-contradict' } });
    return false;
  }
}

const withRelations = (relations: Relations) => relations as Record<never, never>;
const plain = () => ({ id: field.column(int), n: field.column(int), code: field.column(int) });

/** A model `B` that each key identifies, with the fields a relation can refer to. */
const targets: Record<string, (relations: Relations) => unknown> = {
  'a table with a primary key': (relations) =>
    model('B', {
      fields: { ...plain(), id: field.column(int).id(), code: field.column(int).unique() },
      relations: withRelations(relations),
    }),
  'a table with a unique key and no primary key': (relations) =>
    model('B', {
      fields: { ...plain(), code: field.column(int).unique() },
      relations: withRelations(relations),
    }),
  'a table with a unique key among its attributes': (relations) =>
    model('B', { fields: plain(), relations: withRelations(relations) }).attributes(
      ({ fields, constraints }) => ({ uniques: [constraints.unique([fields.code])] }),
    ),
  'a table with two unique keys': (relations) =>
    model('B', {
      fields: { ...plain(), n: field.column(int).unique(), code: field.column(int).unique() },
      relations: withRelations(relations),
    }),
  'a view with a unique key': (relations) =>
    model('B', {
      fields: { ...plain(), code: field.column(int).unique() },
      relations: withRelations(relations),
    }).sql({ view: 'b' }),
};

const A = (relations: Relations) =>
  model('A', {
    fields: { id: field.column(int).id(), n: field.column(int).unique(), code: field.column(int) },
    relations: withRelations(relations),
  });
const L = (relations: Relations = {}) =>
  model('L', {
    fields: { a: field.column(int), b: field.column(int) },
    relations: withRelations(relations),
  }).attributes(({ fields, constraints }) => ({ id: constraints.id([fields.a, fields.b]) }));

const forward = { through: 'L', from: 'a', to: 'b' } as const;
const back = { through: 'L', from: 'b', to: 'a' } as const;
const fields = ['id', 'n', 'code'] as const;

describe.each(Object.entries(targets))('a many-to-many relation to %s', (_, B) => {
  const bs = rel.manyToMany('B', { ...forward, localFields: 'n' });
  const joined = () =>
    storedRelation(build({ A: A({ bs }), B: B({}), L: L() }), 'A', 'bs').through?.targetColumns;

  it('is accepted exactly when the relation of the junction is stored with the same fields', () => {
    const results = fields.map((to) => {
      const toB = rel.belongsTo('B', { from: 'b', to });
      const other = storedRelation(build({ A: A({}), B: B({}), L: L({ toB }) }), 'L', 'toB');
      const accepted = accepts({ A: A({ bs }), B: B({}), L: L({ toB }) });
      expect({ to, accepted }).toEqual({
        to,
        accepted: other.on.targetFields.join() === joined()?.join(),
      });
      return accepted;
    });
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it('is accepted exactly when the relation back is stored with the same fields', () => {
    const results = fields.map((localFields) => {
      const as = rel.manyToMany('A', { ...back, localFields, targetFields: 'n' });
      const other = storedRelation(build({ A: A({}), B: B({ as }), L: L() }), 'B', 'as');
      const accepted = accepts({ A: A({ bs }), B: B({ as }), L: L() });
      expect({ localFields, accepted }).toEqual({
        localFields,
        accepted: other.on.localFields.join() === joined()?.join(),
      });
      return accepted;
    });
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});

describe('two relations over one column', () => {
  const P = (relations: Relations, refersTo?: 'n' | 'code') => {
    const built = model('P', {
      fields: { id: field.column(int).id(), ref: field.column(int) },
      relations: withRelations(relations),
    });
    return refersTo === undefined
      ? built
      : built.sql(({ cols, constraints }) => ({
          foreignKeys: [constraints.foreignKey(cols.ref, constraints.ref('A', refersTo))],
        }));
  };
  const toA = (to: 'n' | 'code') => rel.belongsTo('A', { from: 'ref', to });
  const ps = (localFields: 'n' | 'code') => rel.hasMany('P', { by: 'ref', localFields });

  it('are accepted when each has its other side, whatever a foreign key refers to', () => {
    const contract = build({
      A: A({ p1: ps('code'), p2: ps('n') }),
      P: P({ a: toA('code'), b: toA('n') }, 'code'),
    });
    expect(storedRelation(contract, 'A', 'p2').on).toEqual({
      localFields: ['n'],
      targetFields: ['ref'],
    });
    expect(accepts({ A: A({ p2: ps('n') }), P: P({ b: toA('n') }, 'code') })).toBe(true);
  });

  it('are accepted in a junction as well', () => {
    const Junction = L({
      code: rel.belongsTo('A', { from: 'a', to: 'code' }),
      n: rel.belongsTo('A', { from: 'a', to: 'n' }),
    }).sql(({ cols, constraints }) => ({
      foreignKeys: [constraints.foreignKey(cols.a, constraints.ref('A', 'code'))],
    }));
    const B = targets['a table with a primary key']?.({});
    const bs = (localFields: 'n' | 'code' | 'id') =>
      rel.manyToMany('B', { ...forward, localFields });
    expect(accepts({ A: A({ x: bs('n'), y: bs('code') }), B, L: Junction })).toBe(true);
    expect(accepts({ A: A({ x: bs('id') }), B, L: Junction })).toBe(false);
  });

  it('are refused when one has no other side, with both ways to correct it', () => {
    expect(() =>
      build({ A: A({ p1: ps('code'), p2: ps('n') }), P: P({ a: toA('code') }) }),
    ).toThrow(
      'Write `localFields: \'code\'` in "A.p2", or correct `to` in "P.a". If they are two different relations, write a second `belongsTo` in "P".',
    );
  });

  it('are refused when only a foreign key speaks and it disagrees', () => {
    expect(accepts({ A: A({ p2: ps('n') }), P: P({}, 'code') })).toBe(false);
    expect(accepts({ A: A({ p2: ps('n') }), P: P({}, 'n') })).toBe(true);
  });
});

it('a many-to-many relation to a table without any key asks for `targetFields`', () => {
  const B = model('B', { fields: plain() });
  expect(() => build({ A: A({ bs: rel.manyToMany('B', forward) }), B, L: L() })).toThrow(
    'Relation "A.bs" does not say which fields of model "B" it joins on, and the model has no primary key and no unique key. Name a field of model "B" in `targetFields`',
  );
});
