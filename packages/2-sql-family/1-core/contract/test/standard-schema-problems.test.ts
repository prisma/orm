import { type } from 'arktype';
import { describe, expect, it } from 'vitest';
import { standardSchemaProblems } from '../src/standard-schema-problems';

const validator = {
  description: 'The options validator of index type "x"',
  meta: { indexType: 'x' },
};

describe('standardSchemaProblems', () => {
  const lengthParams = type({ length: 'number.integer >= 1' });

  it('is undefined for a value the schema accepts', () => {
    expect(standardSchemaProblems(lengthParams, { length: 3 }, validator)).toBeUndefined();
  });

  it('lists the messages of the problems the schema finds', () => {
    expect(standardSchemaProblems(lengthParams, { length: 0 }, validator)).toEqual([
      'length must be at least 1 (was 0)',
    ]);
  });

  it('refuses a schema that answers asynchronously', () => {
    const asynchronous = {
      '~standard': {
        vendor: 'test',
        version: 1 as const,
        validate: async (value: unknown) => ({ value }),
      },
    };
    expect(() => standardSchemaProblems(asynchronous, {}, validator)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        message:
          'The options validator of index type "x" is asynchronous; validators must be synchronous.',
        meta: { indexType: 'x', reason: 'validator-asynchronous' },
      }),
    );
  });
});
