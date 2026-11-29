import { runInNewContext } from 'node:vm';
import { type } from 'arktype';
import { describe, expect, it, vi } from 'vitest';
import { standardSchemaProblems } from '../src/standard-schema-problems';

const validator = {
  description: 'The options validator of index type "x"',
  meta: { indexType: 'x' },
};

const asynchronousValidators = [
  ['with a promise', async (value: unknown) => ({ value })],
  ['with a promise from another realm', runInNewContext('async (value) => ({ value })')],
  ['with a promise that rejects', async () => Promise.reject(new Error('validator failed'))],
] as const;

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

  describe.each(asynchronousValidators)('refuses a schema that answers %s', (_answer, validate) => {
    it('with CONTRACT.PACK_CONTRIBUTION_INVALID, leaving no unhandled rejection', async () => {
      const unhandled = vi.fn();
      process.on('unhandledRejection', unhandled);
      try {
        const schema = { '~standard': { vendor: 'test', version: 1 as const, validate } };
        expect(() => standardSchemaProblems(schema, {}, validator)).toThrow(
          expect.objectContaining({
            code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
            message:
              'The options validator of index type "x" is asynchronous; validators must be synchronous.',
            meta: { indexType: 'x', reason: 'validator-asynchronous' },
          }),
        );
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(unhandled).not.toHaveBeenCalled();
      } finally {
        process.off('unhandledRejection', unhandled);
      }
    });
  });
});
