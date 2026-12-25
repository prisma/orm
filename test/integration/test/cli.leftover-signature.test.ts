import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { timeouts, withClient, withDevDatabase } from '@repo/test-utils';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import testContractSpaceExtension from './contract-space-fixture/control';
import {
  TEST_EXTERNAL_HEAD_HASH,
  TEST_EXTERNAL_SPACE_ID,
} from './contract-space-fixture/external-space';
import { bootstrapPostgresSignTables } from './postgres-bootstrap';
import {
  runMigrationFile,
  runOnEngine,
  setupTestDirectoryFromFixtures,
  withTempDir,
} from './utils/cli-test-helpers';

const EXT_SPACE_ID = testContractSpaceExtension.id;
const EXT_HEAD_HASH = testContractSpaceExtension.contractSpace!.headRef.hash;

function documentOf(run: { readonly envelope: unknown }): Record<string, unknown> | undefined {
  const envelope = run.envelope as
    | { readonly ok: true; readonly result: Record<string, unknown> }
    | { readonly ok: false; readonly error: Record<string, unknown> }
    | undefined;
  if (envelope === undefined) return undefined;
  return envelope.ok ? envelope.result : envelope.error;
}

/** Plans a migration and runs its `migration.ts`, which writes its `ops.json`. */
async function planMigration(
  project: { readonly testDir: string; readonly configPath: string },
  name: string,
): Promise<void> {
  const plan = await runOnEngine(project, [
    'migration',
    'plan',
    '--name',
    name,
    '--config',
    project.configPath,
    '--no-color',
  ]);
  expect(plan.exitCode, `migration plan failed:\n${plan.stderr}`).toBe(0);
  const appDir = join(project.testDir, 'migrations', 'app');
  const latest = readdirSync(appDir)
    .filter((entry) => entry.endsWith(`_${name}`))
    .sort()
    .at(-1);
  const emitted = await runMigrationFile(
    join(appDir, latest ?? name, 'migration.ts'),
    [],
    project.testDir,
  );
  expect(emitted.exitCode, emitted.stderr).toBe(0);
}

/**
 * A project that stops composing an extension with a contract space needs only its usual commands:
 * `contract emit` removes the extension's pinned folder, `db verify` passes while the space's
 * signature is still in the database, and the next command that writes signatures removes it.
 */
withTempDir(({ createTempDir }) => {
  describe('removing a configured extension with a contract space', () => {
    it(
      'removes its pinned folder on emit and its signature in the next apply',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          const project = setupTestDirectoryFromFixtures(
            createTempDir,
            'db-init-with-contract-space',
            'prisma.config.with-db.ts',
            { '{{DB_URL}}': connectionString },
          );
          const emitted = await runOnEngine(project, ['contract', 'emit', '--json']);
          expect(emitted.exitCode).toBe(0);
          expect(existsSync(join(project.testDir, 'migrations', EXT_SPACE_ID))).toBe(true);

          const withoutExtensionPath = join(project.testDir, 'prisma.config.without-extension.ts');
          writeFileSync(
            withoutExtensionPath,
            readFileSync(project.configPath, 'utf-8').replace(
              'extensions: [testContractSpaceExtension],',
              'extensions: [],',
            ),
          );
          const withoutExtension = { ...project, configPath: withoutExtensionPath };
          const run = (argv: readonly string[]) =>
            runOnEngine(withoutExtension, [
              ...argv,
              '--config',
              withoutExtensionPath,
              '--json',
              '--no-color',
            ]);

          const emit = await run(['contract', 'emit']);
          expect({
            exitCode: emit.exitCode,
            removed: documentOf(emit)?.['removedSpaceFolders'],
            folderLeft: existsSync(join(project.testDir, 'migrations', EXT_SPACE_ID)),
          }).toEqual({
            exitCode: 0,
            removed: [
              { spaceId: EXT_SPACE_ID, path: join(project.testDir, 'migrations', EXT_SPACE_ID) },
            ],
            folderLeft: false,
          });

          const leaveExtensionSignature = () =>
            withClient(connectionString, async (client) => {
              await client.query(
                'INSERT INTO prisma.signatures (space, core_hash, profile_hash) VALUES ($1, $2, $2)',
                [EXT_SPACE_ID, EXT_HEAD_HASH],
              );
            });
          const signatureSpaces = () =>
            withClient(connectionString, async (client) => {
              const { rows } = await client.query<{ space: string }>(
                'SELECT space FROM prisma.signatures ORDER BY space',
              );
              return rows.map(({ space }) => space);
            });
          await withClient(connectionString, bootstrapPostgresSignTables);
          await leaveExtensionSignature();

          const init = await run(['db', 'init']);
          expect({
            exitCode: init.exitCode,
            removed: documentOf(init)?.['removedSignatures'],
          }).toEqual({
            exitCode: 0,
            removed: [{ spaceId: EXT_SPACE_ID, storageHash: EXT_HEAD_HASH }],
          });
          expect(await signatureSpaces()).not.toContain(EXT_SPACE_ID);

          await leaveExtensionSignature();
          const verifyWithLeftover = await run(['db', 'verify']);
          expect({
            exitCode: verifyWithLeftover.exitCode,
            leftover: documentOf(verifyWithLeftover)?.['leftoverSignatures'],
          }).toEqual({
            exitCode: 0,
            leftover: [{ spaceId: EXT_SPACE_ID, storageHash: EXT_HEAD_HASH }],
          });

          const dryRun = await run(['db', 'update', '--dry-run']);
          expect(documentOf(dryRun)?.['signaturesToRemove']).toEqual([
            { spaceId: EXT_SPACE_ID, storageHash: EXT_HEAD_HASH },
          ]);
          expect(await signatureSpaces()).toContain(EXT_SPACE_ID);

          const update = await run(['db', 'update']);
          expect({
            exitCode: update.exitCode,
            removed: documentOf(update)?.['removedSignatures'],
          }).toEqual({
            exitCode: 0,
            removed: [{ spaceId: EXT_SPACE_ID, storageHash: EXT_HEAD_HASH }],
          });
          expect(await signatureSpaces()).not.toContain(EXT_SPACE_ID);

          const verifyAfter = await run(['db', 'verify']);
          expect({
            exitCode: verifyAfter.exitCode,
            leftover: documentOf(verifyAfter)?.['leftoverSignatures'],
          }).toEqual({ exitCode: 0, leftover: undefined });

          await leaveExtensionSignature();
          const sign = await run(['db', 'sign']);
          expect({
            exitCode: sign.exitCode,
            removed: documentOf(sign)?.['removedSignatures'],
          }).toEqual({
            exitCode: 0,
            removed: [{ spaceId: EXT_SPACE_ID, storageHash: EXT_HEAD_HASH }],
          });
          expect(await signatureSpaces()).not.toContain(EXT_SPACE_ID);
        });
      },
      timeouts.spinUpPpgDev,
    );
  });
  describe.each([
    { policy: 'data-loss-with-consent', consent: ['--delete', 'public.test_box'] },
    { policy: 'data-loss-permitted', consent: [] },
  ])(
    'db update after an extension with a table is removed, under $policy',
    ({ policy, consent }) => {
      it(
        'says that it drops the table it drops, and that the rest stays',
        async () => {
          await withDevDatabase(async ({ connectionString }) => {
            const project = setupTestDirectoryFromFixtures(
              createTempDir,
              'db-init-with-contract-space',
              'prisma.config.with-db.ts',
              { '{{DB_URL}}': connectionString },
            );
            const run = async (...argv: readonly string[]) => {
              const ran = await runOnEngine(project, [...argv, '--no-interactive', '--no-color']);
              expect(ran.exitCode, `${argv.join(' ')}: ${ran.stdout}\n${ran.stderr}`).toBe(0);
              return `${ran.stdout}\n${ran.stderr}`;
            };
            await run('contract', 'emit');
            writeFileSync(
              project.configPath,
              readFileSync(project.configPath, 'utf-8').replace(
                'extensions: [testContractSpaceExtension],',
                'extensions: [],',
              ),
            );
            await run('contract', 'emit');
            await run('db', 'update');
            await withClient(connectionString, async (client) => {
              await client.query('CREATE TABLE test_box (x int4 NOT NULL, y int4 NOT NULL)');
              await client.query('INSERT INTO test_box VALUES (1, 2)');
              await client.query('CREATE VIEW test_box_view AS SELECT 1 AS x');
              await client.query(
                'INSERT INTO prisma.signatures (space, core_hash, profile_hash) VALUES ($1, $2, $2)',
                [EXT_SPACE_ID, EXT_HEAD_HASH],
              );
              await client.query('DELETE FROM prisma.config');
              await client.query('INSERT INTO prisma.config (policies) VALUES ($1)', [
                JSON.stringify({
                  change: ['migrate', 'reconcile'],
                  dataProtection: {
                    dataLoss: policy,
                    accessWidening: 'access-widening-with-consent',
                  },
                }),
              ]);
            });
            const leftOfExtension = () =>
              withClient(connectionString, async (client) => {
                const { rows } = await client.query<{ relname: string }>(
                  "SELECT relname FROM pg_class WHERE relname LIKE 'test_box%' ORDER BY relname",
                );
                return rows.map(({ relname }) => relname);
              });

            const initDryRun = await run('db', 'init', '--dry-run');
            expect(initDryRun).toContain('The database objects it created stay in the database;');

            const dryRun = await run('db', 'update', '--dry-run');
            expect(dryRun).toContain('Drop table "test_box"');
            expect(dryRun).toContain(
              'To keep the object, declare it in your own contract first, with its indexes.',
            );
            expect(dryRun).not.toContain('The database objects it created stay');
            expect(await leftOfExtension()).toEqual(['test_box', 'test_box_view']);

            const update = await run('db', 'update', ...consent);
            expect(update).toContain('that is listed as a drop above is gone');
            expect(update).not.toContain('The database objects it created stay');
            expect(await leftOfExtension()).toEqual(['test_box_view']);
          });
        },
        timeouts.spinUpPpgDev,
      );
    },
  );

  describe('removing an extension whose signature a real apply wrote', () => {
    it(
      'leaves the row while db migrate has nothing to apply, and removes it with the next migration',
      async () => {
        await withDevDatabase(async ({ connectionString }) => {
          const project = setupTestDirectoryFromFixtures(
            createTempDir,
            'migrate-external-space',
            'prisma.config.with-db.ts',
            { '{{DB_URL}}': connectionString },
          );
          const signatureSpaces = () =>
            withClient(connectionString, async (client) => {
              const { rows } = await client.query<{ space: string }>(
                'SELECT space FROM prisma.signatures ORDER BY space',
              );
              return rows.map(({ space }) => space);
            });

          expect((await runOnEngine(project, ['contract', 'emit', '--json'])).exitCode).toBe(0);
          await planMigration(project, 'initial');
          expect((await runOnEngine(project, ['db', 'migrate', '--json'])).exitCode).toBe(0);
          expect(await signatureSpaces()).toContain(TEST_EXTERNAL_SPACE_ID);

          const withoutExtensionPath = join(project.testDir, 'prisma.config.without-extension.ts');
          writeFileSync(
            withoutExtensionPath,
            readFileSync(project.configPath, 'utf-8').replace(
              'extensions: [testExternalSpaceExtension],',
              'extensions: [],',
            ),
          );
          const withoutExtension = { ...project, configPath: withoutExtensionPath };
          const run = (argv: readonly string[]) =>
            runOnEngine(withoutExtension, [
              ...argv,
              '--config',
              withoutExtensionPath,
              '--json',
              '--no-color',
            ]);

          const emit = await run(['contract', 'emit']);
          expect(documentOf(emit)?.['removedSpaceFolders']).toEqual([
            {
              spaceId: TEST_EXTERNAL_SPACE_ID,
              path: join(project.testDir, 'migrations', TEST_EXTERNAL_SPACE_ID),
            },
          ]);

          const upToDate = await run(['db', 'migrate']);
          expect({
            exitCode: upToDate.exitCode,
            removed: documentOf(upToDate)?.['removedSignatures'],
          }).toEqual({ exitCode: 0, removed: undefined });
          expect(await signatureSpaces()).toContain(TEST_EXTERNAL_SPACE_ID);

          const verifyBefore = await run(['db', 'verify']);
          expect({
            exitCode: verifyBefore.exitCode,
            leftover: documentOf(verifyBefore)?.['leftoverSignatures'],
          }).toEqual({
            exitCode: 0,
            leftover: [{ spaceId: TEST_EXTERNAL_SPACE_ID, storageHash: TEST_EXTERNAL_HEAD_HASH }],
          });

          const contractPath = join(project.testDir, 'contract.ts');
          writeFileSync(
            contractPath,
            readFileSync(contractPath, 'utf-8').replace(
              "}).sql({ table: 'user' }),",
              "}).sql({ table: 'user' }),\n    Post: model('Post', { fields: { id: field.column(int4Column).id() } }).sql({ table: 'post' }),",
            ),
          );
          expect((await run(['contract', 'emit'])).exitCode).toBe(0);
          await planMigration(withoutExtension, 'post');
          const applied = await run(['db', 'migrate']);
          expect({
            exitCode: applied.exitCode,
            removed: documentOf(applied)?.['removedSignatures'],
          }).toEqual({
            exitCode: 0,
            removed: [{ spaceId: TEST_EXTERNAL_SPACE_ID, storageHash: TEST_EXTERNAL_HEAD_HASH }],
          });
          expect(await signatureSpaces()).not.toContain(TEST_EXTERNAL_SPACE_ID);

          const verifyAfter = await run(['db', 'verify']);
          expect({
            exitCode: verifyAfter.exitCode,
            leftover: documentOf(verifyAfter)?.['leftoverSignatures'],
          }).toEqual({ exitCode: 0, leftover: undefined });
        });
      },
      timeouts.spinUpPpgDev,
    );
  });
});
