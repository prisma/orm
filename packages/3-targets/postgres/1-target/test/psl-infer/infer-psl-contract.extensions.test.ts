import { printPsl } from '@internal/psl-printer';
import { describe, expect, it } from 'vitest';
import { postgresAuthoringPslBlockDescriptors } from '../../src/core/authoring';
import { PostgresDatabaseSchemaNode } from '../../src/core/schema-ir/postgres-database-schema-node';
import { PostgresExtensionSchemaNode } from '../../src/core/schema-ir/postgres-extension-schema-node';
import { PostgresNamespaceSchemaNode } from '../../src/core/schema-ir/postgres-namespace-schema-node';
import { PostgresTableSchemaNode } from '../../src/core/schema-ir/postgres-table-schema-node';
import { inferBuildContext, inferFromFixtureTree } from './fixtures';

function databaseWith(installed: Readonly<Record<string, string>>): PostgresDatabaseSchemaNode {
  return new PostgresDatabaseSchemaNode({
    namespaces: {
      public: new PostgresNamespaceSchemaNode({
        schemaName: 'public',
        tables: {
          users: new PostgresTableSchemaNode({
            name: 'users',
            columns: { id: { name: 'id', typeText: 'int4', nullable: false } },
            primaryKey: { columns: ['id'] },
            foreignKeys: [],
            uniques: [],
            indexes: [],
            policies: [],
            rlsEnabled: false,
          }),
        },
      }),
    },
    roles: [],
    extensions: Object.entries(installed).map(
      ([name, schemaName]) =>
        new PostgresExtensionSchemaNode({
          name,
          location: { kind: 'installed', schemaName, searchPath: ['pg_catalog', 'public'] },
          control: undefined,
        }),
    ),
    existingSchemas: ['public'],
    serverVersionNumber: undefined,
  });
}

async function inferred(installed: Readonly<Record<string, string>>): Promise<string> {
  return printPsl(await inferFromFixtureTree(databaseWith(installed), inferBuildContext), {
    pslBlockDescriptors: postgresAuthoringPslBlockDescriptors,
  });
}

describe('contract infer writes installed extensions', () => {
  it('writes an extension of the default schema at the top level, and skips plpgsql', async () => {
    expect(await inferred({ plpgsql: 'pg_catalog', pg_trgm: 'public' })).toBe(
      [
        '// use prisma-8',
        '',
        'model Users {',
        '  id Int @id',
        '',
        '  @@map("users")',
        '}',
        '',
        'extension pg_trgm {',
        '}',
        '',
      ].join('\n'),
    );
  });

  it('writes an extension of another schema in a namespace block for that schema', async () => {
    const printed = await inferred({ postgis: 'extensions' });
    expect(printed).toContain(
      ['namespace extensions {', '  extension postgis {', '  }', '}'].join('\n'),
    );
  });

  it('writes a hyphenated extension name as the block name', async () => {
    const printed = await inferred({ 'uuid-ossp': 'extensions' });
    expect(printed).toContain(
      ['namespace extensions {', '  extension uuid-ossp {', '  }', '}'].join('\n'),
    );
  });

  it('refuses an extension whose name PSL cannot write', async () => {
    await expect(inferred({ 'odd.name': 'public' })).rejects.toThrow(
      'contract infer: extension "odd.name" is installed, and its name cannot be written as a PSL block name. Declare it in a TypeScript contract with extension("odd.name").',
    );
  });

  it('writes the extension of an extension package, such as vector, in the schema it is installed in', async () => {
    const printed = await inferred({ vector: 'extensions', pg_trgm: 'public' });
    expect(printed).toContain('extension pg_trgm {');
    expect(printed).toContain(
      ['namespace extensions {', '  extension vector {', '  }', '}'].join('\n'),
    );
  });
});
