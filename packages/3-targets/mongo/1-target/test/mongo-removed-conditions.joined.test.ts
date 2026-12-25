import type { AnyMongoMigrationOperation } from '@internal/mongo-query-ast/control';
import { describe, expect, it } from 'vitest';
import { collMod, renameCollection } from '../src/core/migrations/migration-factories';
import {
  conditionsRemovedByRun,
  conditionsRemovedNow,
  removedConditionsFailure,
} from '../src/core/migrations/mongo-removed-conditions';

const $jsonSchema = { bsonType: 'object' };
const kept = { $expr: { $ne: ['$a', 1] } };
const own = { $expr: { $ne: ['$a', 2] } };
const joined = { $jsonSchema, $and: [own, kept] };

const users = (validator: Record<string, unknown>) => ({ name: 'users', options: { validator } });
const change = (id: string, validator: Record<string, unknown>, removeConditions = {}) =>
  collMod('users', { validator }, { id, removeConditions });
const entryOf = (operation: AnyMongoMigrationOperation) => ({
  operation,
  migration: 'm',
  space: 'app',
});

async function stopsAt(
  operations: readonly AnyMongoMigrationOperation[],
  live: Record<string, unknown>,
) {
  const removed = await conditionsRemovedByRun(
    operations.map(entryOf),
    [users(live)],
    async () => false,
  );
  return removed.map(({ operation, conditions }) => [operation.id, ...conditions]);
}

describe('a condition an operation joins with its own in $and', () => {
  const joins = change('joins', joined);
  const drops = change('drops', { $jsonSchema, ...own });

  it.each([
    ['is kept', [joins], { $jsonSchema, ...kept }, []],
    [
      'is kept in an entry with other conditions',
      [change('joins', { $and: [{ b: 1, ...kept }] })],
      kept,
      [],
    ],
    [
      'is not kept with another value',
      [change('joins', { $jsonSchema, $and: [own, { $expr: { $ne: ['$a', 3] } }] })],
      { $jsonSchema, ...kept },
      [['joins', '$expr']],
    ],
    [
      'is not kept in $or or in a $and inside another condition',
      [change('joins', { $or: [own, kept] }), change('nested', { $nor: [{ $and: [kept] }] })],
      kept,
      [
        ['joins', '$expr'],
        ['nested', '$expr'],
      ],
    ],
    [
      'is followed to a later operation that drops the join',
      [joins, drops],
      { $jsonSchema, ...kept },
      [['drops', '$expr']],
    ],
    [
      'is followed also when the option names it beside the join',
      [change('joins', joined, kept), drops],
      { $jsonSchema, ...kept },
      [['drops', '$expr']],
    ],
    [
      'may go where a later operation names the joined $and',
      [joins, change('drops', { $jsonSchema }, { $and: joined.$and })],
      { $jsonSchema, ...kept },
      [],
    ],
    ['stops a database that has the join already', [drops], joined, [['drops', '$and']]],
  ])('%s', async (_name, operations, live, expected) => {
    expect(await stopsAt(operations, live)).toEqual(expected);
  });

  it.each([
    ['holds every entry', { $and: [{ c: 3 }, { b: 2 }, { a: 1 }] }, []],
    ['holds an entry beside its $and', { $and: [{ b: 2 }], a: 1 }, []],
    ['lacks an entry', { $and: [{ a: 1 }, { c: 3 }] }, [['m', '$and']]],
  ])('keeps a $and of the database when the operation %s', async (_name, validator, expected) => {
    expect(await stopsAt([change('m', validator)], { $and: [{ a: 1 }, { b: 2 }] })).toEqual(
      expected,
    );
  });

  it('is passed over in the look before a later operation, once an earlier one has set it', () => {
    const before = { earlier: [joins], later: [] };
    expect(conditionsRemovedNow(entryOf(drops), [users(joined)], before)).toEqual([]);
    expect(
      conditionsRemovedNow(entryOf(drops), [users(joined)], { earlier: [], later: [] }),
    ).toMatchObject([{ conditions: ['$and'] }]);
  });

  it('is found after a rename', async () => {
    const renamed = collMod('members', { validator: { $jsonSchema } }, { id: 'drops' });
    expect(await stopsAt([joins, renameCollection('users', 'members'), renamed], kept)).toEqual([
      ['drops', '$expr'],
    ]);
  });

  describe('as the message gives it', () => {
    const X = { b: { $gt: 1 } };
    const Y = { c: { $gt: 2 } };

    async function whyOf(
      operations: readonly AnyMongoMigrationOperation[],
      live: Record<string, unknown>,
    ) {
      const [first, ...others] = await conditionsRemovedByRun(
        operations.map(entryOf),
        [users(live)],
        async () => false,
      );
      if (first === undefined) throw new Error('Expected conditions');
      const failure = removedConditionsFailure([first, ...others], {
        lead: 'First.',
        rerun: 'Again.',
        started: false,
      });
      return failure.why ?? '';
    }

    const evaluated = (members: string): Record<string, unknown> =>
      new Function(`return { ${members} };`)();

    /** The validator after a user has written into it what the message gives for the operation `id`. */
    function pasted(why: string, id: string, validator: Record<string, unknown>) {
      const lines = why.split('\n');
      const line = lines.find((text) => text.startsWith(`- Operation ${id} `)) ?? '';
      const join = / in place of its ([^:]+): (\$and: \[.*?\])\.(?: |$)/.exec(line);
      const beside = / beside its own \$jsonSchema: (.*)$/;
      const shared = lines.find((text) => text.startsWith('In migration.ts, to keep')) ?? '';
      const keep = beside.exec(line) ?? beside.exec(shared);
      const replaced = join?.[1]?.split(', ') ?? [];
      const added = [join?.[2], keep?.[1]].filter((text) => text !== undefined).join(', ');
      expect(added.match(/\$and:/g) ?? []).toHaveLength(join || /\$and:/.test(added) ? 1 : 0);
      const left = Object.entries(validator).filter(([name]) => !replaced.includes(name));
      const result = evaluated(added);
      for (const [name] of left) expect(result).not.toHaveProperty([name]);
      return { ...Object.fromEntries(left), ...result };
    }

    it.each([
      [
        'an operation with only the same name',
        { $jsonSchema, ...own },
        kept,
        { $jsonSchema, $and: [own, kept] },
      ],
      [
        'an operation that has a $and of its own',
        { $jsonSchema, $and: [X], ...own },
        kept,
        { $jsonSchema, $and: [X, own, kept] },
      ],
      [
        'a database that has a $and too',
        { $jsonSchema, ...own },
        { ...kept, $and: [Y] },
        { $jsonSchema, $and: [own, kept, Y] },
      ],
      [
        'a $and on both sides, with one entry in common',
        { $jsonSchema, $and: [X], ...own },
        { ...kept, $and: [X, Y] },
        { $jsonSchema, $and: [X, own, kept, Y] },
      ],
      [
        'a $and on both sides and no other name in common',
        { $jsonSchema, $and: [X] },
        { ...kept, $and: [Y] },
        { $jsonSchema, $and: [X, Y], ...kept },
      ],
      [
        'another condition beside the joined one',
        { $jsonSchema, ...own },
        { ...kept, ...Y },
        { $jsonSchema, $and: [own, kept], ...Y },
      ],
    ])('loses nothing with %s', async (_name, validator, live, expected) => {
      const result = pasted(await whyOf([change('m', validator)], live), 'm', validator);

      expect(result).toEqual(expected);
      expect(await stopsAt([change('m', result)], live)).toEqual([]);
    });

    it('gives each operation its own text when they differ', async () => {
      const first = { $jsonSchema, $and: [Y, X] };
      const second = { $jsonSchema, ...own };
      const live = { ...kept, $and: [Y] };
      const why = await whyOf([change('m1', first), change('m2', second)], live);

      const changed = [pasted(why, 'm1', first), pasted(why, 'm2', second)];
      expect(changed).toEqual([
        { $jsonSchema, $and: [Y, X], ...kept },
        { $jsonSchema, $and: [own, kept, Y] },
      ]);
      expect(
        await stopsAt(
          changed.map((validator) => change('m', validator)),
          live,
        ),
      ).toEqual([]);
    });

    it('does not ask for the option', async () => {
      const why = await whyOf([change('m', own)], kept);
      expect(why).toContain(
        'It sets $expr to another value. To keep both, write into its validator in place of its $expr: $and: [{ $expr: { $ne: ["$a", 2] } }, { $expr: { $ne: ["$a", 1] } }].',
      );
      expect(why).not.toContain('nothing stops at a later operation');
    });
  });

  describe('when the option accepts a $and that the operation keeps in part', () => {
    const [a, b] = [{ a: 1 }, { b: 2 }];
    const live = { $and: [a, b] };
    const keepsPart = change('part', a, live);

    it.each([
      ['goes on following the part it keeps', change('drops', {}), [['drops', '$and']]],
      ['goes on where a later operation keeps that part', change('keeps', { $and: [a] }), []],
      ['goes on where a later operation accepts that part', change('accepts', {}, a), []],
    ])('%s', async (_name, later, expected) => {
      expect(await stopsAt([keepsPart, later], live)).toEqual(expected);
    });

    it('prints only the part that is still followed', async () => {
      const [first] = await conditionsRemovedByRun(
        [keepsPart, change('drops', {})].map(entryOf),
        [users(live)],
        async () => false,
      );
      if (first === undefined) throw new Error('Expected conditions');
      const { why } = removedConditionsFailure([first], {
        lead: 'First.',
        rerun: 'Again.',
        started: false,
      });
      expect(why).toContain('beside its own $jsonSchema: $and: [{ a: 1 }]\n');
      expect(why).toContain('removeConditions: { $and: [{ a: 1 }] }\n');
      expect(why).toContain('.options.validator,"$and":[{"a":1}]}})');
    });
  });
});
