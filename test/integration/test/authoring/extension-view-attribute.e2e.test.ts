/** An extension that had a `@@view` before Prisma added one, with a config made by `defineConfig` and one composed by hand: every command that reads the Prisma schema, or runs beside it, works as in 8.0.1. */
import { writeFileSync } from 'node:fs';
import { postgres18, postgresDriver } from '@internal/postgres/config';
import { createPostgresControlClient } from '@internal/postgres/control';
import { prismaContract } from '@internal/sql-contract-psl/provider';
import postgresPack from '@internal/target-postgres/pack';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { timeouts, withClient, withDevDatabase } from '@repo/test-utils';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { withTempDir } from '../utils/cli-test-helpers';
import { execute, failureText, textOf, viewProject } from '../views/view-project';
import { acme } from './extension-with-view-attribute';

const ACME = join(import.meta.dirname, 'extension-with-view-attribute');

const contractEntry = {
  schema: {
    imports: '',
    withDefineConfig: `{ path: './contract.prisma', requiredCapabilities: [...postgres18, ...postgresDriver] }`,
    byHand: `prismaContract('./contract.prisma', {
        output: 'src/prisma/contract.json',
        target: postgresPack,
        createNamespace: postgresCreateNamespace,
        requiredCapabilities: [...postgres18, ...postgresDriver],
      })`,
  },
  typescript: {
    imports: `import { typescriptContract } from '@internal/sql-contract-ts/config-types';\nimport { contract } from './contract';`,
    withDefineConfig: 'typescriptContract(contract)',
    byHand: `typescriptContract(contract, 'src/prisma/contract.json')`,
  },
} as const;

type Language = keyof typeof contractEntry;

const withDefineConfig = (connectionString: string, language: Language) => `
import { defineConfig as ormConfig, postgres18, postgresDriver } from '@internal/postgres/config';
import { definePrismaConfig } from '@prisma/cli-engine';
import { acme } from ${JSON.stringify(ACME)};
${contractEntry[language].imports}

export default definePrismaConfig({
  orm: ormConfig({
    contract: ${contractEntry[language].withDefineConfig},
    output: 'src/prisma',
    extensions: [acme],
    db: { connection: ${JSON.stringify(connectionString)} },
  }),
});
`;

const byHand = (connectionString: string, language: Language) => `
import postgresAdapter from '@internal/adapter-postgres/control';
import { defineConfig as ormConfig } from '@internal/cli/config-types';
import postgresDriverDescriptor from '@internal/driver-postgres/control';
import sql from '@internal/family-sql/control';
import { postgres18, postgresDriver } from '@internal/postgres/config';
import { prismaContract } from '@internal/sql-contract-psl/provider';
import postgres from '@internal/target-postgres/control';
import postgresPack from '@internal/target-postgres/pack';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { definePrismaConfig } from '@prisma/cli-engine';
import { acme } from ${JSON.stringify(ACME)};
${contractEntry[language].imports}

export default definePrismaConfig({
  orm: ormConfig({
    family: sql,
    target: postgres,
    adapter: postgresAdapter,
    driver: postgresDriverDescriptor,
    extensions: [acme],
    contract: {
      ...${contractEntry[language].byHand},
      typesModule: '@internal/postgres/contract-types',
    },
    migrations: { dir: 'migrations', module: '@internal/postgres/migration' },
    db: { connection: ${JSON.stringify(connectionString)} },
  }),
});
`;

const schema = `// use prisma-8

model Post {
  id    Int    @id
  title String

  @@view([title])
}
`;

const typescriptSource = `
import { defineContract, postgres18, postgresDriver } from '@internal/postgres/contract-builder';

export const contract = defineContract(
  { requiredCapabilities: [...postgres18, ...postgresDriver] },
  ({ field, model, type }) => ({
    models: {
      Totals: model('Totals', { fields: { id: field.column(type.Int()) } }).sql({ view: 'totals' }),
    },
  }),
);
`;

withTempDir(({ createTempDir }) => {
  describe.each([
    ['defineConfig', withDefineConfig],
    ['a config composed by hand', byHand],
  ])("an extension's own @@view with %s", (_, configOf) => {
    it(
      'keeps its meaning in every command',
      () =>
        withDevDatabase(async ({ connectionString }) => {
          const project = viewProject(createTempDir, connectionString, 'schema');
          const configPath = join(project.testDir, 'prisma.config.ts');
          writeFileSync(configPath, configOf(connectionString, 'schema'));

          await project.emitSource(schema);
          await project.succeed('contract', 'format');
          expect(textOf(await project.succeed('contract', 'print'))).toContain('map: "acme_view"');
          await project.plan('init');
          await project.succeed('db', 'migrate');
          await project.succeed('db', 'verify');
          await project.succeed('db', 'sign');
          await project.succeed('db', 'update');
          await project.succeed('contract', 'infer', '--output', 'inferred.prisma');
          const indexes = await withClient(connectionString, async (client) => {
            const { rows } = await client.query(
              "SELECT indexname FROM pg_indexes WHERE tablename = 'Post' AND indexname = 'acme_view'",
            );
            return rows;
          });
          expect(indexes).toHaveLength(1);

          const client = createPostgresControlClient({
            connection: connectionString,
            extensions: [acme],
          });
          const emitted = await client.emit({
            contractConfig: {
              ...prismaContract(join(project.testDir, 'contract.prisma'), {
                target: postgresPack,
                createNamespace: postgresCreateNamespace,
                requiredCapabilities: [...postgres18, ...postgresDriver],
              }),
              output: join(project.testDir, 'by-client.json'),
              typesModule: '@internal/postgres/contract-types',
            },
          });
          await client.close();
          expect(emitted).toMatchObject({ ok: true });
          expect(JSON.stringify(emitted)).toContain('acme_view');
        }),
      timeouts.spinUpPpgDev,
    );

    it(
      'leaves a TypeScript contract free to declare a database view',
      () =>
        withDevDatabase(async ({ connectionString }) => {
          await execute(connectionString, 'CREATE VIEW totals AS SELECT 1 AS id');
          const project = viewProject(createTempDir, connectionString);
          writeFileSync(
            join(project.testDir, 'prisma.config.ts'),
            configOf(connectionString, 'typescript'),
          );
          await project.emitSource(typescriptSource);
          await project.succeed('db', 'sign');
          await project.succeed('db', 'verify');
          expect(failureText(await project.run('contract', 'print'))).toContain(
            'the view "totals" cannot be written in a Prisma schema of this project, because "@@view" is an attribute of the extension "acme" here.',
          );
        }),
      timeouts.spinUpPpgDev,
    );
  });
});
