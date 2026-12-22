import { describe, expect, it } from 'vitest';
import { field, model } from '../src/contract-dsl';
import { columnDescriptor } from './helpers/column-descriptor';

const int4 = columnDescriptor('pg/int4@1');

describe('the polymorphism keys of a SQL model', () => {
  it.each([
    ['discriminator', { field: 'type' }],
    ['variants', { bug: 'Bug' }],
    ['base', 'Task'],
  ])('refuses %s, which the SQL TypeScript builder cannot declare', (key, value) => {
    const input = { fields: { id: field.column(int4).id() }, [key]: value };
    expect(() => model('Task', input)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message: `model("Task") was given "${key}", but the SQL TypeScript contract builder cannot declare polymorphism. Declare the model's variants in a PSL schema instead.`,
        meta: { modelName: 'Task', key },
      }),
    );
  });
});
