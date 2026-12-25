/** A Prisma schema that uses an extension's own `@@view`, which the extension had before Prisma added one. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { PrismaConfig } from '@internal/config/config-types';
import { type SqlControlExtensionDescriptor, sqlFamilyFor } from '@internal/family-sql/control';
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
  extensions: readonly SqlControlExtensionDescriptor<'postgres'>[] = [acme],
) {
  const path = join(directory, 'contract.prisma');
  await writeFile(
    path,
    `// use prisma-8\nmodel Post {\n  id Int @id\n  title String\n  ${attribute}\n}\n`,
  );
  const config = composed(
    defineConfig({
      contract: { path, requiredCapabilities: [...postgres18, ...postgresDriver] },
      extensions,
    }),
  );
  return config.contract?.source.load(
    contractSourceContextFromControlStack(createControlStack(config), { resolvedInputs: [path] }),
  );
}

describe.each<
  [string, (config: PrismaConfig<'sql', 'postgres'>) => PrismaConfig<'sql', 'postgres'>]
>([
  ['defineConfig', (config) => config],
  ['a config composed by hand', (config) => ({ ...config, family: controlComponents.family })],
])("an extension's own @@view with %s", (_, composed) => {
  it('keeps its meaning', async () => {
    const result = await load('@@view([title])', composed);
    expect(result).toMatchObject({ ok: true });
    expect(JSON.stringify(result)).toContain('"name":"acme_view"');
  });

  it('is named when a schema tries to declare a database view', async () => {
    expect(await load('@@view', composed)).toMatchObject({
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

  it('is refused beside that of another extension, as before', async () => {
    const other = {
      ...acme,
      id: 'other',
      authoring: { modelAttributes: { otherView: acme.authoring?.modelAttributes?.['acmeView'] } },
    } as SqlControlExtensionDescriptor<'postgres'>;
    await expect(load('@@view([title])', composed, [acme, other])).rejects.toThrow(
      'Duplicate modelAttribute "view" registered at both',
    );
  });
});

describe('an @@view registered only as an attribute spec', () => {
  const specOnly: SqlControlExtensionDescriptor<'postgres'> = {
    ...acme,
    authoring: {
      attributeSpecs: {
        model: { view: () => modelAttribute('view', { documentation: 'An attribute of acme.' }) },
        field: {},
      },
    },
  };
  const byHand = (config: PrismaConfig<'sql', 'postgres'>) => ({
    ...config,
    family: controlComponents.family,
  });

  it('is accepted and has no effect, as in 8.0.1', async () => {
    const result = await load('@@view', (config) => config, [specOnly]);
    expect(result).toMatchObject({ ok: true });
    expect(JSON.stringify(result)).not.toContain('"view"');
  });

  it('needs sqlFamilyFor for the commands too in a config composed by hand', async () => {
    await expect(load('@@view', byHand, [specOnly])).rejects.toThrow('model.view');
    const result = await load(
      '@@view',
      (config) => ({ ...config, family: sqlFamilyFor(controlComponents.family, [specOnly]) }),
      [specOnly],
    );
    expect(result).toMatchObject({ ok: true });
  });
});
