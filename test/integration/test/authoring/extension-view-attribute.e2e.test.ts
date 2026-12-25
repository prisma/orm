/** An extension that had a `@@view` before Prisma added one, with a config composed by hand: every command that reads the Prisma schema, or runs beside it, works as in 8.0.1. */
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
import { textOf, viewProject } from '../views/view-project';
import { acme } from './extension-with-view-attribute';

const ACME = join(import.meta.dirname, 'extension-with-view-attribute');

const byHand = (connectionString: string) => `
import postgresAdapter from '@internal/adapter-postgres/control';
import { defineConfig as ormConfig } from '@internal/cli/config-types';
import postgresDriver from '@internal/driver-postgres/control';
import sql from '@internal/family-sql/control';
import { postgres18, postgresDriver as driverCapabilities } from '@internal/postgres/config';
import { prismaContract } from '@internal/sql-contract-psl/provider';
import postgres from '@internal/target-postgres/control';
import postgresPack from '@internal/target-postgres/pack';
import { postgresCreateNamespace } from '@internal/target-postgres/types';
import { definePrismaConfig } from '@prisma/cli-engine';
import { acme } from ${JSON.stringify(ACME)};

export default definePrismaConfig({
  orm: ormConfig({
    family: sql,
    target: postgres,
    adapter: postgresAdapter,
    driver: postgresDriver,
    extensions: [acme],
    contract: {
      ...prismaContract('./contract.prisma', {
        output: 'src/prisma/contract.json',
        target: postgresPack,
        createNamespace: postgresCreateNamespace,
        requiredCapabilities: [...postgres18, ...driverCapabilities],
      }),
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

withTempDir(({ createTempDir }) => {
  describe("an extension's own @@view in a config composed by hand", () => {
    it(
      'keeps its meaning in every command',
      () =>
        withDevDatabase(async ({ connectionString }) => {
          const project = viewProject(createTempDir, connectionString, 'schema');
          const configPath = join(project.testDir, 'prisma.config.ts');
          writeFileSync(configPath, byHand(connectionString));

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
  });
});
