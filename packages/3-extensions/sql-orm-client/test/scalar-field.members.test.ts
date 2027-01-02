import { inspect } from 'node:util';
import { ColumnRef } from '@internal/sql-relational-core/ast';
import { describe, expect, it } from 'vitest';
import { createScalarFieldAccessor } from '../src/scalar-field';
import { getTestContext } from './helpers';

const context = getTestContext();
const column = ColumnRef.of('t', 'c');
const place = { model: 'Post', field: 'title' } as const;
const field = (codecId: string, nullable = false) =>
  createScalarFieldAccessor(column, codecId, nullable, { codecId }, context, place);

const codecIds = [...context.codecDescriptors.values()].map(({ codecId }) => codecId).sort();

const outcomeOf = (call: () => unknown): string => {
  try {
    const answer = call() as { returnType?: unknown; buildAst?: () => unknown };
    return JSON.stringify(
      answer.buildAst === undefined ? answer : [answer.returnType, answer.buildAst()],
    );
  } catch (error) {
    return `throws ${(error as { code?: string }).code}: ${(error as Error).message}`;
  }
};

describe('a field of a model', () => {
  it('shows the same members, in the same order, for every codec', () => {
    const members = codecIds.map((codecId) => {
      const descriptors = Object.entries(Object.getOwnPropertyDescriptors(field(codecId)));
      const [first] = descriptors;
      expect(first?.[0]).toBe('returnType');
      for (const [name, { enumerable, writable, configurable, value }] of descriptors) {
        expect([name, enumerable, writable, configurable]).toEqual([name, true, true, true]);
        if (name !== 'returnType') expect(value).toBeTypeOf('function');
      }
      const lengths = descriptors.map(([name, { value }]) =>
        typeof value === 'function' ? `${name}/${value.length}/${value.name}` : name,
      );
      return `${codecId}: ${lengths.join(' ')}`;
    });

    expect(members).toMatchSnapshot();
    expect(inspect(field('pg/int4@1'))).toMatchSnapshot();
  });

  it.each([false, true])('answers each method the same, nullable: %s', (nullable) => {
    const answers = ['pg/int4@1', 'pg/text@1', 'pg/bool@1', 'pg/jsonb@1'].flatMap((codecId) => {
      const members = Object.entries(field(codecId, nullable)).filter(([name]) =>
        /^(eq|neq|in|notIn|gt|lt|gte|lte|like|asc|desc|isNull|isNotNull|buildAst|ilike)$/.test(
          name,
        ),
      );
      return members.flatMap(([name, member]) =>
        [[], [1], [null], [undefined], [[1, 2]], [field(codecId, true)]].map((args, index) => {
          const call = member as (...given: unknown[]) => unknown;
          return `${codecId} ${name} ${index}: ${outcomeOf(() => call(...args))}`;
        }),
      );
    });

    expect(answers).toMatchSnapshot();
  });

  it('keeps each method, and lets a caller replace one', () => {
    const title = field('pg/text@1');

    expect(title.eq).toBe(title.eq);
    const replacement = () => title.isNull?.();
    Object.assign(title, { eq: replacement });
    expect(title.eq).toBe(replacement);
  });
});
