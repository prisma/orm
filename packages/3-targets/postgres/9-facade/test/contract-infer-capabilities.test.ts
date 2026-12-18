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
  it.each([
    [150008, 'postgres15'],
    [170002, 'postgres17'],
    [180001, 'postgres18'],
    [190000, 'postgres18'],
  ])(
    'includes the list of the server version %i, %s, and the driver list, as init names them',
    async (serverVersionNumber, versionList) => {
      const document = await inferFrom(serverVersionNumber);

      expect(document.capabilities).toEqual({ includes: [versionList, 'postgresDriver'] });
    },
  );
});
