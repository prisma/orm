/** What the editor shows for a view declared in a Prisma schema. */
import { copyFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { timeouts } from '@repo/test-utils';
import { join } from 'pathe';
import { expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import { setupJourney } from '../utils/journey-test-helpers';
import { lspClient } from '../utils/language-server-client';

const configPath = join(
  import.meta.dirname,
  '../fixtures/cli/cli-test-app/fixtures/lsp-workspace-packages/prisma.config.ts',
);

const lines = [
  '// use prisma-8',
  'model Totals {',
  '  key   Int',
  '  title String',
  '  @@index([key])',
  '  @@rls',
  '  @@fullTextIndex([title], name: "search")',
  '  @@view',
  '  @@',
  '}',
  'policy_select read_all {',
  '  target = Totals',
  '  roles = []',
  '  using = sql`true`',
  '}',
  'view Old {',
  '}',
];

withTempDir(({ createTempDir }) => {
  it(
    'reports each refusal where the schema states it, and completes and explains @@view',
    async () => {
      const ctx = setupJourney({ createTempDir, contractMode: 'psl' });
      copyFileSync(configPath, ctx.configPath);
      const schemaPath = join(ctx.testDir, 'contract.prisma');
      const uri = pathToFileURL(schemaPath).href;
      const text = lines.join('\n');
      writeFileSync(schemaPath, text);
      const client = lspClient();
      try {
        await client.request('initialize', {
          processId: null,
          rootUri: pathToFileURL(ctx.testDir).href,
          capabilities: { textDocument: { diagnostic: { relatedDocumentSupport: true } } },
        });
        client.notify('initialized', {});
        client.notify('textDocument/didOpen', {
          textDocument: { uri, languageId: 'prisma', version: 1, text },
        });

        const { result } = await client.request('textDocument/diagnostic', {
          textDocument: { uri },
        });
        const items: { code: string; message: string; range: { start: { line: number } } }[] =
          Reflect.get(Object(result), 'items');
        const refusals = items
          .filter(({ code }) => code === 'PSL_NOT_ALLOWED_ON_VIEW')
          .map(({ message, range }) => [lines[range.start.line]?.trim(), message]);
        const subject = 'Model "Totals" is read from the view "Totals", so it can\'t have';
        expect(new Map(refusals.map(([at, message]) => [at, message]))).toEqual(
          new Map([
            ['@@index([key])', expect.stringContaining(`${subject} @@index.`)],
            ['@@rls', `${subject} @@rls. Only a table can. Remove it.`],
            [
              '@@fullTextIndex([title], name: "search")',
              `${subject} @@fullTextIndex. Only a table can. Remove it.`,
            ],
            ['target = Totals', expect.stringContaining('Only a table can have a `policy_select`')],
          ]),
        );
        expect(items).toContainEqual(
          expect.objectContaining({
            code: 'PSL_UNSUPPORTED_TOP_LEVEL_BLOCK',
            message: expect.stringContaining('Write the view as a model: `model Old {'),
          }),
        );

        const completion = await client.request('textDocument/completion', {
          textDocument: { uri },
          position: { line: lines.indexOf('  @@'), character: 4 },
        });
        expect(JSON.stringify(completion.result)).toContain('"view"');
        const hover = await client.request('textDocument/hover', {
          textDocument: { uri },
          position: { line: lines.indexOf('  @@view'), character: 6 },
        });
        expect(JSON.stringify(hover.result)).toContain('Reads this model from a database view');
      } finally {
        await client.close();
      }
    },
    timeouts.typeScriptCompilation,
  );
});
