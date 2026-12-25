/** A Prisma schema that uses an extension's own `@@view`, which the extension had before Prisma added one. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { PrismaConfig } from '@internal/config/config-types';
import type { SqlControlExtensionDescriptor } from '@internal/family-sql/control';
import { createControlStack } from '@internal/framework-components/control';
import { fieldRef, list, modelAttribute } from '@internal/psl-parser';
import { contractSourceContextFromControlStack } from '@internal/psl-parser/test';
import { join } from 'pathe';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { controlComponents } from '../../src/config/components';
import { defineConfig } from '../../src/config/define-config';
import { postgres18, postgresDriver } from '../../src/contract/contract-capabilities';

const acme: SqlControlExtensionDescriptor<'postgres'> = {
  kind: 'extension',
  id: 'acme',
  familyId: 'sql',
  targetId: 'postgres',
  version: '0.0.1',
  authoring: {
    modelAttributes: {
      acmeView: {
        kind: 'modelAttribute',
        attribute: 'view',
        spec: () =>
          modelAttribute('view', {
            documentation: 'Indexes the fields a report reads.',
            positional: [
              {
                key: 'fields',
                type: list(fieldRef(), { allowEmpty: false }),
                documentation: 'The fields.',
              },
            ],
          }),
        lower: (parsed: { readonly fields: readonly string[] }) => ({
          index: {
            columns: parsed.fields,
            where: undefined,
            unique: undefined,
            name: undefined,
            map: 'acme_view',
            type: undefined,
            options: undefined,
          },
        }),
      },
    },
  },
  create: () => ({ familyId: 'sql', targetId: 'postgres' }),
};

let directory: string;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'psl-extension-view-'));
});

afterAll(() => rm(directory, { recursive: true, force: true }));

async function load(
  attribute: string,
  composed: (config: PrismaConfig<'sql', 'postgres'>) => PrismaConfig<'sql', 'postgres'>,
) {
  const path = join(directory, 'contract.prisma');
  await writeFile(
    path,
    `// use prisma-8\nmodel Post {\n  id Int @id\n  title String\n  ${attribute}\n}\n`,
  );
  const config = composed(
    defineConfig({
      contract: { path, requiredCapabilities: [...postgres18, ...postgresDriver] },
      extensions: [acme],
    }),
  );
  return config.contract?.source.load(
    contractSourceContextFromControlStack(createControlStack(config), { resolvedInputs: [path] }),
  );
}

describe("an extension's own @@view", () => {
  it('keeps its meaning', async () => {
    const result = await load('@@view([title])', (config) => config);
    expect(result).toMatchObject({ ok: true });
    expect(JSON.stringify(result)).toContain('"name":"acme_view"');
  });

  it('is named when a schema tries to declare a database view', async () => {
    expect(await load('@@view', (config) => config)).toMatchObject({
      ok: false,
      failure: {
        diagnostics: [
          {
            message: expect.stringContaining(
              '"@@view" is an attribute of the extension "acme" here, so this schema can\'t declare a database view. Declare it in a TypeScript contract.',
            ),
          },
        ],
      },
    });
  });

  it('is refused beside ours in a config composed by hand, with both packages and what to do', async () => {
    await expect(
      load('@@view([title])', (config) => ({ ...config, family: controlComponents.family })),
    ).rejects.toMatchObject({
      code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
      message:
        'The SQL family "sql" of @prisma/orm-family-sql and the extension "acme" both have a model attribute "@@view".',
      fix: expect.stringContaining('sqlFamilyFor(sql, extensions)'),
    });
  });
});
