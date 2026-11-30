import { describe, expect, it } from 'vitest';
import {
  type PostgresExtensionLocation,
  PostgresExtensionSchemaNode,
} from '../../src/core/schema-ir/postgres-extension-schema-node';

describe('an extension node built with a location this version does not read', () => {
  it('is refused as a bad input', () => {
    expect(
      () =>
        new PostgresExtensionSchemaNode({
          name: 'vector',
          location: { kind: '%future added value' },
          control: undefined,
        }),
    ).toThrow(
      expect.objectContaining({
        code: 'MIGRATION.EXTENSION_LOCATION_UNKNOWN',
        message:
          'Extension "vector" has a location of kind "%future added value", which this version does not read.',
      }),
    );
  });

  it('refuses a kind written by hand that is not the placeholder either', () => {
    const elsewhere = {
      kind: 'elsewhere',
      schemaName: 'ext',
    } as unknown as PostgresExtensionLocation;
    expect(
      () =>
        new PostgresExtensionSchemaNode({
          name: 'vector',
          location: elsewhere,
          control: undefined,
        }),
    ).toThrow(
      expect.objectContaining({
        code: 'MIGRATION.EXTENSION_LOCATION_UNKNOWN',
        message:
          'Extension "vector" has a location of kind "elsewhere", which this version does not read.',
      }),
    );
  });
});
