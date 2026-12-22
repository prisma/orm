import { jsonSchemaParamKeys } from '@repo/test-utils/json-schema-param-keys';
import { describe, expect, it } from 'vitest';
import { pgvectorDataTypes } from '../src/core/data-types';

describe('the parameter keys of pgvector data types', () => {
  const withParams = pgvectorDataTypes.filter((type) => type.params !== undefined);

  it('covers at least one data type with parameters', () => {
    expect(withParams.length).toBeGreaterThan(0);
  });

  it.each(withParams.map((type) => [type.id, type] as const))(
    '%s declares the keys its parameter schema lists',
    (_id, type) => {
      expect(type.paramKeys).toEqual(jsonSchemaParamKeys(type.params));
    },
  );
});
