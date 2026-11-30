import { rmSync, writeFileSync } from 'node:fs';
import { asNamespaceId } from '@internal/contract/types';
import { contractSnapshotDir } from '@internal/migration-tools/contract-snapshot-store';
import { MigrationToolsError } from '@internal/migration-tools/errors';
import { join, relative } from 'pathe';
import { describe, expect, it } from 'vitest';
import {
  DESTINATION_HASH,
  destination,
  markerAt,
  migrationsDirWithSnapshot,
  ORIGIN_HASH,
  origin,
  recordingMigrations,
  update,
} from './db-update-statement-fixtures';

function withOriginFile(migrationsDir: string, text: string): string {
  writeFileSync(join(contractSnapshotDir(migrationsDir, ORIGIN_HASH), 'contract.json'), text);
  return migrationsDir;
}

describe('executeDbUpdate with statements', () => {
  it('plans from the snapshot of the marker hash and hands the planner the resolved statements', async () => {
    const { migrations, calls } = recordingMigrations();
    const result = await update({
      migrationsDir: await migrationsDirWithSnapshot(origin),
      marker: markerAt(ORIGIN_HASH),
      renames: ['Profile:User'],
      migrations,
    });

    expect(calls).toEqual([
      {
        fromContract: origin,
        origin: null,
        statements: [
          {
            kind: 'rename',
            entity: 'model',
            from: { namespaceId: 'app', model: 'Profile' },
            to: { namespaceId: 'app', model: 'User' },
          },
        ],
      },
    ]);
    expect(result.ok && result.value.appliedStatements).toEqual([
      expect.objectContaining({
        description: 'rename model "Profile" to "User"',
        operationIndexes: [0],
      }),
    ]);
  });

  it('hands the runner a plan with no origin, as without statements', async () => {
    const { migrations, execute } = recordingMigrations();
    await update({
      migrationsDir: await migrationsDirWithSnapshot(origin),
      marker: markerAt(ORIGIN_HASH),
      renames: ['Profile:User'],
      mode: 'apply',
      migrations,
    });
    const [runnerOptions] = execute.mock.calls[0] ?? [];
    expect(runnerOptions.perSpaceOptions[0].plan.origin).toBeNull();
  });

  it.each([
    {
      failure: 'it is not a contract',
      seed: async () => migrationsDirWithSnapshot(origin),
      unreadableOrigin: true,
      reason: 'unknown contract format',
    },
    {
      failure: 'its contract.json does not parse',
      seed: async () => withOriginFile(await migrationsDirWithSnapshot(origin), '{ not json'),
      reason: 'Failed to parse',
    },
    {
      failure: 'its contract.json is empty',
      seed: async () => withOriginFile(await migrationsDirWithSnapshot(origin), ''),
      reason: 'Failed to parse',
    },
    {
      failure: 'it has no format version',
      seed: async () =>
        withOriginFile(
          await migrationsDirWithSnapshot(origin),
          JSON.stringify({ storage: { storageHash: ORIGIN_HASH } }),
        ),
      reason: 'format version',
    },
    {
      failure: 'its folder has no contract.json',
      seed: async () => {
        const migrationsDir = await migrationsDirWithSnapshot(origin);
        rmSync(join(contractSnapshotDir(migrationsDir, ORIGIN_HASH), 'contract.json'));
        return migrationsDir;
      },
      reason: 'has no contract.json',
    },
  ])(
    'refuses to plan, with or without statements, when the snapshot the marker names exists but cannot be read: $failure',
    async ({ seed, unreadableOrigin, reason }) => {
      for (const renames of [['Profile:User'], []]) {
        const { migrations, calls } = recordingMigrations();
        const migrationsDir = await seed();
        const result = await update({
          migrationsDir,
          marker: markerAt(ORIGIN_HASH),
          renames,
          unreadableOrigin: unreadableOrigin ?? false,
          migrations,
        });
        expect(result.ok ? undefined : result.failure).toMatchObject({
          code: 'MIGRATION.CONTRACT_SNAPSHOT_UNREADABLE',
          why: expect.stringContaining(reason),
          fix: expect.stringContaining('Restore it from version control'),
          meta: {
            path: relative(
              process.cwd(),
              join(contractSnapshotDir(migrationsDir, ORIGIN_HASH), 'contract.json'),
            ),
            reason: expect.stringContaining(reason),
          },
        });
        expect(calls).toEqual([]);
      }
    },
  );

  it('refuses to plan when the content of the snapshot does not match its hash', async () => {
    const { migrations, calls } = recordingMigrations();
    const migrationsDir = await migrationsDirWithSnapshot(origin);
    const result = await update({
      migrationsDir,
      marker: markerAt(ORIGIN_HASH),
      renames: [],
      migrations,
      verifySnapshotContent: {
        assertSnapshotContentMatches: (_json, storageHash, jsonPath) => {
          throw new MigrationToolsError(
            'MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH',
            'Contract snapshot content does not match its hash',
            {
              why: `The contract snapshot at "${jsonPath}" is addressed by storage hash ${storageHash}, but its content recomputes to ${'c'.repeat(64)}.`,
              fix: 'Restore migrations/snapshots/ from version control.',
            },
          );
        },
      },
    });
    expect(result.ok ? undefined : result.failure).toMatchObject({
      code: 'MIGRATION.CONTRACT_SNAPSHOT_UNREADABLE',
      why: expect.stringContaining('its content recomputes to'),
    });
    expect(calls).toEqual([]);
  });

  it('reports the applied statements on an apply', async () => {
    const { migrations } = recordingMigrations();
    const result = await update({
      migrationsDir: await migrationsDirWithSnapshot(origin),
      marker: markerAt(ORIGIN_HASH),
      renames: ['Profile:User'],
      mode: 'apply',
      migrations,
    });
    expect(result.ok && result.value.mode).toBe('apply');
    expect(result.ok && result.value.appliedStatements).toHaveLength(1);
  });

  it('gives the destructive pre-plan the statements, so a rename is not refused as a drop', async () => {
    const { migrations, calls } = recordingMigrations('destructive');
    const result = await update({
      migrationsDir: await migrationsDirWithSnapshot(origin),
      marker: markerAt(ORIGIN_HASH),
      renames: ['Profile:User'],
      mode: 'apply',
      migrations,
    });
    expect(result.ok).toBe(true);
    expect(calls.every((call) => call.statements.length === 1)).toBe(true);
  });

  it('refuses statements when the snapshot store has no contract for the marker hash', async () => {
    const { migrations, calls } = recordingMigrations();
    const migrationsDir = await migrationsDirWithSnapshot(undefined);
    await expect(
      update({
        migrationsDir,
        marker: markerAt(ORIGIN_HASH),
        renames: ['Profile:User'],
        migrations,
      }),
    ).rejects.toMatchObject({
      code: 'MIGRATION.STATEMENT_ORIGIN_UNKNOWN',
      meta: { hash: ORIGIN_HASH, snapshotDirectory: join(migrationsDir, 'snapshots', ORIGIN_HASH) },
      fix: expect.stringContaining('--advance-ref db'),
    });
    expect(calls).toEqual([]);
  });

  it('names the database in the db update commands that store a missing snapshot, when given --db', async () => {
    const { migrations } = recordingMigrations();
    await expect(
      update({
        migrationsDir: await migrationsDirWithSnapshot(undefined),
        marker: markerAt(ORIGIN_HASH),
        renames: ['Profile:User'],
        invocation: { cwd: '/work/app', configPath: undefined, dbGiven: true },
        migrations,
      }),
    ).rejects.toMatchObject({
      code: 'MIGRATION.STATEMENT_ORIGIN_UNKNOWN',
      nextActions: [
        expect.objectContaining({ kind: 'user-choice' }),
        expect.objectContaining({
          command: '{bin} db update --advance-ref db --dry-run --db <url>',
        }),
        expect.objectContaining({ command: '{bin} db update --advance-ref db --db <url>' }),
        expect.objectContaining({ kind: 'user-choice' }),
      ],
    });
  });

  it('refuses statements when the database has no marker', async () => {
    const { migrations } = recordingMigrations();
    await expect(
      update({
        migrationsDir: await migrationsDirWithSnapshot(undefined),
        marker: undefined,
        renames: ['Profile:User'],
        migrations,
      }),
    ).rejects.toMatchObject({
      code: 'MIGRATION.STATEMENT_ORIGIN_UNKNOWN',
      meta: { hash: null },
      why: expect.stringContaining('no earlier contract'),
      fix: expect.not.stringContaining('--advance-ref'),
    });
  });

  it('refuses the same statements once the database is at the destination', async () => {
    const { migrations } = recordingMigrations();
    await expect(
      update({
        migrationsDir: await migrationsDirWithSnapshot(destination),
        marker: markerAt(DESTINATION_HASH),
        renames: ['Profile:User'],
        migrations,
      }),
    ).rejects.toMatchObject({ code: 'MIGRATION.STATEMENT_UNRESOLVED' });
  });

  it('names a dry run subject as the question would, through the renamed model', async () => {
    const { migrations } = recordingMigrations('additive', [
      {
        operationIndex: 0,
        subject: {
          kind: 'field',
          namespaceId: asNamespaceId('app'),
          model: 'Profile',
          field: 'nickname',
        },
        loss: 'drop',
        label: 'Drop column nickname',
      },
    ]);

    const result = await update({
      migrationsDir: await migrationsDirWithSnapshot(origin),
      marker: markerAt(ORIGIN_HASH),
      renames: ['Profile:User'],
      migrations,
    });

    expect(result.ok && result.value.dataLoss).toEqual([
      {
        operationIndex: 0,
        subject: { kind: 'field', namespaceId: 'app', model: 'Profile', field: 'nickname' },
        loss: 'drop',
        label: 'Drop column nickname',
        text: 'User.nickname',
      },
    ]);
  });

  it('lists a delete a dry run is given among its applied statements, as migration plan does', async () => {
    const { migrations } = recordingMigrations('additive', [
      {
        operationIndex: 0,
        subject: {
          kind: 'field',
          namespaceId: asNamespaceId('app'),
          model: 'Profile',
          field: 'nickname',
        },
        loss: 'drop',
        label: 'Drop column nickname',
      },
    ]);

    const result = await update({
      migrationsDir: await migrationsDirWithSnapshot(origin),
      marker: markerAt(ORIGIN_HASH),
      renames: ['Profile:User'],
      fieldStatements: [{ verb: 'delete', text: 'User.nickname' }],
      migrations,
    });

    expect(
      result.ok &&
        result.value.appliedStatements.map(({ verb, operationIndexes }) => ({
          verb,
          operationIndexes,
        })),
    ).toEqual([
      { verb: 'rename', operationIndexes: [0] },
      { verb: 'delete', operationIndexes: [0] },
    ]);
  });

  it('plans from no origin contract when the snapshot the marker names is absent', async () => {
    const { migrations, calls } = recordingMigrations();
    const result = await update({
      migrationsDir: await migrationsDirWithSnapshot(undefined),
      marker: markerAt(ORIGIN_HASH),
      renames: [],
      migrations,
    });
    expect(calls).toEqual([{ fromContract: null, origin: null, statements: [] }]);
    expect(result.ok && result.value.appliedStatements).toEqual([]);
  });
});
