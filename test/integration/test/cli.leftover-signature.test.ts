import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { timeouts, withClient, withDevDatabase } from '@repo/test-utils';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import testContractSpaceExtension from './contract-space-fixture/control';
import { bootstrapPostgresSignTables } from './postgres-bootstrap';
import { runOnEngine, setupTestDirectoryFromFixtures, withTempDir } from './utils/cli-test-helpers';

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
        });
      },
      timeouts.spinUpPpgDev,
    );
  });
});
