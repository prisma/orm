import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { bindPslSchema } from '@internal/psl-parser/test';
import { mysqlCapabilitiesByVersion } from '@internal/target-mysql/server-version';
import { timeouts } from '@repo/test-utils';
import { join } from 'pathe';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveConfigInputs } from '../../../../packages/1-framework/3-tooling/language-server/src/config-resolution';

const schema = '// use prisma-8\n\nmodel User {\n  id Int @id\n}\n';

const scratchRoot = join(import.meta.dirname, '..', '..', '.vitest', 'scratch');
const projects: string[] = [];

afterEach(async () => {
  for (const dir of projects.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

async function mysqlProject(contractEntry: string): Promise<string> {
  await mkdir(scratchRoot, { recursive: true });
  const dir = await mkdtemp(join(scratchRoot, 'lsp-mysql-'));
  projects.push(dir);
  await writeFile(join(dir, 'contract.prisma'), schema);
  await writeFile(
    join(dir, 'prisma.config.ts'),
    [
      "import { defineConfig as ormConfig, mysql8_4, mysqlDriver } from '@internal/mysql/config';",
      "import { definePrismaConfig } from '@prisma/cli-engine';",
      '',
      `export default definePrismaConfig({ orm: ormConfig({ contract: ${contractEntry} }) });`,
      '',
    ].join('\n'),
  );
  return join(dir, 'prisma.config.ts');
}

describe('the language server on a MySQL project', {
  timeout: timeouts.coldTransformImport,
}, () => {
  it('interprets the schema with the list the config states', async () => {
    const configPath = await mysqlProject(
      "{ path: './contract.prisma', requiredCapabilities: [...mysql8_4, ...mysqlDriver] }",
    );
    const uri = pathToFileURL(join(configPath, '..', 'contract.prisma')).href;

    const resolution = await resolveConfigInputs(configPath, () => schema);
    const interpretation = resolution.interpretation;
    if (interpretation === undefined) throw new Error('the config gave no interpretation');
    const bound = bindPslSchema(schema, { sourceId: uri, context: interpretation.context });
    const result = interpretation.source.interpret(bound, interpretation.context);

    expect(result.ok ? [...result.value.requiredCapabilities].sort() : result.failure).toEqual(
      ['conn.interactiveTransactions', ...mysqlCapabilitiesByVersion['8.4']].sort(),
    );
  });

  it("reports the config's refusal of a Prisma schema path without its list", async () => {
    const configPath = await mysqlProject("'./contract.prisma'");

    await expect(resolveConfigInputs(configPath, () => schema)).rejects.toThrow(
      "A Prisma schema lists the capabilities it requires in the config. Replace contract: './contract.prisma' with:",
    );
  });
});
