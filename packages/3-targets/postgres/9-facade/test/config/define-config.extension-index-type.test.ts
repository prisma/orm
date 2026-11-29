import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { ContractSourceContext, PrismaConfig } from '@internal/config/config-types';
import type { SqlControlExtensionDescriptor } from '@internal/family-sql/control';
import { createControlStack } from '@internal/framework-components/control';
import { defineIndexTypes } from '@internal/sql-contract/index-types';
import { isMaterializedSqlNamespace } from '@internal/sql-contract/types';
import { type } from 'arktype';
import { join } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';
import { defineConfig } from '../../src/config/define-config';
import { postgres18, postgresDriver } from '../../src/contract/contract-capabilities';

const fixturePack = {
  kind: 'extension',
  id: 'fixture',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  indexTypes: defineIndexTypes().add('fixture_am', {
    options: type({ '+': 'reject', key_column: 'string' }),
  }),
} as const;

const fixtureControl: SqlControlExtensionDescriptor<'postgres'> = {
  ...fixturePack,
  create: () => ({ familyId: 'sql', targetId: 'postgres' }),
};

const schema = `// use prisma-8
model Post {
  id   Int    @id
  body String
  @@index([body], type: "fixture_am", options: { key_column: "id" })
}
`;

async function loadPostIndexes(config: PrismaConfig<'sql', 'postgres'>, schemaPath: string) {
  const stack = createControlStack(config);
  const context: ContractSourceContext = {
    composedExtensions: [...stack.extensionIds],
    defaultNamespaceId: stack.target.defaultNamespaceId,
    composedExtensionContracts: stack.extensionContracts,
    authoringContributions: stack.authoringContributions,
    pslDiagnostics: stack.family.pslDiagnostics,
    codecLookup: stack.codecLookup,
    dataTypes: stack.dataTypes,
    controlMutationDefaults: stack.controlMutationDefaults,
    generatorFunctions: stack.generatorFunctions,
    resolvedInputs: [schemaPath],
    capabilities: stack.capabilities,
  };
  const result = await config.contract?.source.load(context);
  if (result === undefined || !result.ok) {
    throw new Error(`The contract did not load: ${JSON.stringify(result)}`);
  }
  const namespace = result.value.storage.namespaces[stack.target.defaultNamespaceId];
  if (!isMaterializedSqlNamespace(namespace)) {
    throw new Error('The contract has no SQL namespace for the default namespace id');
  }
  return namespace.entries.table?.['Post']?.indexes;
}

describe('defineConfig with an extension that registers an index type', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("emits a Prisma schema index of the extension's type with its options", async () => {
    const dir = await mkdtemp(join(tmpdir(), 'psl-defineconfig-index-type-'));
    tempDirs.push(dir);
    const schemaPath = join(dir, 'schema.prisma');
    await writeFile(schemaPath, schema, 'utf-8');

    const config = defineConfig({
      contract: { path: schemaPath, requiredCapabilities: [...postgres18, ...postgresDriver] },
      extensions: [fixtureControl],
    });

    expect(await loadPostIndexes(config, schemaPath)).toEqual([
      {
        columns: ['body'],
        name: 'Post_body_idx_b178743a',
        prefix: 'Post_body_idx',
        unique: false,
        type: 'fixture_am',
        options: { key_column: 'id' },
      },
    ]);
  });
});
