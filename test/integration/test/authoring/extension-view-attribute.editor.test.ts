/** The one gap in ADR 342 for `@@view`: the editor, with an extension's own `@@view` and a config composed by hand, and the way out. */
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { timeouts } from '@repo/test-utils';
import { join } from 'pathe';
import { expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import { setupJourney } from '../utils/journey-test-helpers';
import { lspClient } from '../utils/language-server-client';

const ACME = join(import.meta.dirname, 'extension-with-view-attribute');

const configWith = (family: string) => `
import postgresAdapter from '@internal/adapter-postgres/control';
import { defineConfig as ormConfig } from '@internal/cli/config-types';
import postgresDriverDescriptor from '@internal/driver-postgres/control';
import * as sqlFamily from '@internal/family-sql/control';
import { postgres18 } from '@internal/postgres/config';
import { prismaContract } from '@internal/sql-contract-psl/provider';
import postgres from '@internal/target-postgres/control';
import postgresPack from '@internal/target-postgres/pack';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { definePrismaConfig } from '@prisma/cli-engine';
import { acme } from ${JSON.stringify(ACME)};

const { default: sql, sqlFamilyFor } = sqlFamily;
void sqlFamilyFor;

export default definePrismaConfig({
  orm: ormConfig({
    family: ${family},
    target: postgres,
    adapter: postgresAdapter,
    driver: postgresDriverDescriptor,
    extensions: [acme],
    contract: {
      ...prismaContract('./contract.prisma', {
        output: 'output/contract.json',
        target: postgresPack,
        createNamespace: postgresCreateNamespace,
        requiredCapabilities: [...postgres18],
      }),
      typesModule: '@internal/postgres/contract-types',
    },
  }),
});
`;

const text =
  '// use prisma-8\nmodel Post {\n  id Int @id\n  title Strin\n  @@view([title])\n  @@\n}\n';

withTempDir(({ createTempDir }) => {
  const answersWith = async (family: string) => {
    const ctx = setupJourney({ createTempDir, contractMode: 'psl' });
    const path = join(ctx.testDir, 'contract.prisma');
    writeFileSync(path, text);
    writeFileSync(ctx.configPath, configWith(family));
    const textDocument = { uri: pathToFileURL(path).href };
    const client = lspClient();
    try {
      await client.request('initialize', {
        processId: null,
        rootUri: pathToFileURL(ctx.testDir).href,
        capabilities: { textDocument: { diagnostic: { relatedDocumentSupport: true } } },
      });
      client.notify('initialized', {});
      client.notify('textDocument/didOpen', {
        textDocument: { ...textDocument, languageId: 'prisma', version: 1, text },
      });
      const diagnostics = await client.request('textDocument/diagnostic', { textDocument });
      const completion = await client.request('textDocument/completion', {
        textDocument,
        position: { line: 5, character: 4 },
      });
      return { diagnostics: JSON.stringify(diagnostics), completion: completion.result };
    } finally {
      await client.close();
    }
  };

  it(
    'has no errors or completions with the plain family',
    async () => {
      const { diagnostics, completion } = await answersWith('sql');
      expect(diagnostics).toContain('Duplicate attribute spec registration');
      expect(completion).toEqual([]);
    },
    timeouts.typeScriptCompilation,
  );

  it(
    'works with sqlFamilyFor',
    async () => {
      const { diagnostics, completion } = await answersWith('sqlFamilyFor(sql, [acme])');
      expect(diagnostics).toContain('Cannot find type');
      expect(completion).toContainEqual(expect.objectContaining({ label: 'view' }));
    },
    timeouts.typeScriptCompilation,
  );
});
