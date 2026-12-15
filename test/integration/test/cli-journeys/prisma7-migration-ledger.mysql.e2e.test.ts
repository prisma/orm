/**
 * The MySQL twin of `prisma7-migration-ledger.e2e.test.ts`, without `contract infer`, which MySQL does not support. Fails when `MYSQL_URL` is not set; `docker compose up -d --wait mysql` starts the server.
 *
 * Prisma 7 keeps its applied migrations in `_prisma_migrations`, a table beside the application's tables that belongs to Prisma 7, not to the application. `db schema` does not show it, `db verify --strict` does not report it as unclaimed, and `db update` plans nothing for it. A contract that declares a table of that name gets it verified like any declared table.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { queryMysqlDatabase, withMysqlDatabase } from '@repo/test-utils/mysql-database';
import { join } from 'pathe';
import stripAnsi from 'strip-ansi';
import { describe, expect, it } from 'vitest';
import { withTempDir, writeProjectManifest } from '../utils/cli-test-helpers';
import {
  engineDocument,
  type JourneyContext,
  mysqlPslConfigFixture,
  runContractEmit,
  runDbSchema,
  runDbSign,
  runDbUpdate,
  runDbVerify,
  timeouts,
} from '../utils/journey-test-helpers';

const PRISMA7_DATABASE = [
  'CREATE TABLE `user` (`id` int NOT NULL, `email` varchar(191) NOT NULL, PRIMARY KEY (`id`))',
  `CREATE TABLE \`_prisma_migrations\` (
    \`id\`                  VARCHAR(36) PRIMARY KEY NOT NULL,
    \`checksum\`            VARCHAR(64) NOT NULL,
    \`finished_at\`         DATETIME(3),
    \`migration_name\`      VARCHAR(255) NOT NULL,
    \`logs\`                TEXT,
    \`rolled_back_at\`      DATETIME(3),
    \`started_at\`          DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    \`applied_steps_count\` INTEGER UNSIGNED NOT NULL DEFAULT 0
  ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
];

const CONTRACT = `// use prisma-8

model User {
  id    Int    @id
  email String

  @@map("user")
}
`;

const CONTRACT_DECLARING_LEDGER = `${CONTRACT}
model Ledger {
  id    String @id
  extra Int

  @@map("_prisma_migrations")
}
`;

function output(run: { readonly stdout: string; readonly stderr: string }): string {
  return `${stripAnsi(run.stderr)}\n${stripAnsi(run.stdout)}`;
}

interface VerifyData {
  readonly outcome: string;
  readonly spaces: readonly {
    readonly issues: readonly { readonly path: readonly string[] }[];
  }[];
  readonly unclaimed: readonly string[];
}

async function prisma7Journey(
  createTempDir: () => string,
  url: string,
  psl: string,
): Promise<JourneyContext> {
  for (const statement of PRISMA7_DATABASE) await queryMysqlDatabase(url, statement);
  const testDir = createTempDir();
  const configPath = join(testDir, 'prisma.config.ts');
  const config = readFileSync(mysqlPslConfigFixture, 'utf-8').replace('{{DB_URL}}', () => url);
  writeFileSync(configPath, config, 'utf-8');
  writeFileSync(join(testDir, 'contract.prisma'), psl, 'utf-8');
  writeProjectManifest(testDir);
  return { testDir, configPath, outputDir: testDir };
}

withTempDir(({ createTempDir }) => {
  describe('Journey: Prisma 7 migration ledger (MySQL)', () => {
    it(
      'db schema does not show it',
      async () => {
        await withMysqlDatabase(async ({ url }) => {
          const ctx = await prisma7Journey(createTempDir, url, CONTRACT);

          const schema = await runDbSchema(ctx, ['--json']);
          const printed = JSON.stringify(engineDocument(schema));
          expect(schema.exitCode, `db schema\n${output(schema)}`).toBe(0);
          expect(printed).toContain('"user"');
          expect(printed).not.toContain('_prisma_migrations');
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'db verify --strict does not report it as unclaimed and db update plans nothing for it',
      async () => {
        await withMysqlDatabase(async ({ url }) => {
          const ctx = await prisma7Journey(createTempDir, url, CONTRACT);

          const emit = await runContractEmit(ctx);
          expect(emit.exitCode, `contract emit\n${output(emit)}`).toBe(0);
          const sign = await runDbSign(ctx);
          expect(sign.exitCode, `db sign\n${output(sign)}`).toBe(0);

          const strictVerify = await runDbVerify(ctx, ['--json', '--strict']);
          expect(strictVerify.exitCode, `db verify --strict\n${output(strictVerify)}`).toBe(0);
          const data = strictVerify.presented?.data as VerifyData;
          expect({ outcome: data.outcome, unclaimed: data.unclaimed }).toEqual({
            outcome: 'match',
            unclaimed: [],
          });

          const update = await runDbUpdate(ctx, ['--dry-run', '--json']);
          expect(update.exitCode, `db update --dry-run\n${output(update)}`).toBe(0);
          expect(engineDocument(update)).toMatchObject({ mode: 'plan', plan: { operations: [] } });
        });
      },
      timeouts.spinUpPpgDev,
    );

    it(
      'a contract that declares _prisma_migrations has it verified like any declared table',
      async () => {
        await withMysqlDatabase(async ({ url }) => {
          const ctx = await prisma7Journey(createTempDir, url, CONTRACT_DECLARING_LEDGER);

          const emit = await runContractEmit(ctx);
          expect(emit.exitCode, `contract emit\n${output(emit)}`).toBe(0);

          const verify = await runDbVerify(ctx, ['--json', '--schema-only']);
          expect(verify.exitCode, `db verify\n${output(verify)}`).toBe(4);
          const data = verify.presented?.data as VerifyData;
          const issuePaths = data.spaces
            .flatMap((space) => space.issues)
            .map((issue) => issue.path);
          expect(issuePaths).toContainEqual(['database', '_prisma_migrations', 'column:extra']);
        });
      },
      timeouts.spinUpPpgDev,
    );
  });
});
