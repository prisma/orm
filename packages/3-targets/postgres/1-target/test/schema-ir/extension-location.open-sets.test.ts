import { describe, expect, it } from 'vitest';
import { PostgresExtensionSchemaNode } from '../../src/core/schema-ir/postgres-extension-schema-node';

describe('an extension node built with a location its own release cannot produce', () => {
  it('is refused as a bug', () => {
    expect(
      () =>
        new PostgresExtensionSchemaNode({
          name: 'vector',
          location: { kind: '%future added value' },
          control: undefined,
        }),
    ).toThrow('An extension node has a location of kind "%future added value".');
  });
});
