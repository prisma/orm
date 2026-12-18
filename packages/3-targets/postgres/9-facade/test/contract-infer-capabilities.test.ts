import sql from '@internal/family-sql/control';
import { createControlStack } from '@internal/framework-components/control';
import { PostgresDatabaseSchemaNode } from '@internal/target-postgres/types';
import { describe, expect, it } from 'vitest';
import { controlComponents } from '../src/config/components';
import { capabilityMixins } from '../src/exports/config';

const family = sql.create(createControlStack(controlComponents));

function inferFrom(serverVersionNumber: number) {
  return family.inferPslContract(
    new PostgresDatabaseSchemaNode({
      extensions: undefined,
      namespaces: {},
      roles: [],
      existingSchemas: [],
      serverVersionNumber,
    }),
    { capabilityMixins },
  );
}

describe('the capabilities block of a contract inferred with this package', () => {
  it.each([150008, 170002, 180001])(
    'includes the list of what PostgreSQL %i provides and the driver list, by the names init writes',
    async (serverVersionNumber) => {
      const document = await inferFrom(serverVersionNumber);

      // Every PostgreSQL version's list is the same today, so the first supplied name is written.
      expect(document.capabilities).toEqual({ includes: ['postgres15', 'postgresDriver'] });
    },
  );
});
