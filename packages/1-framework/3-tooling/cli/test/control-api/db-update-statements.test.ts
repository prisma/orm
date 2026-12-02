import { rmSync, writeFileSync } from 'node:fs';
import { asNamespaceId } from '@internal/contract/types';
import {
  contractSnapshotDir,
  createSnapshotContentVerifier,
} from '@internal/migration-tools/contract-snapshot-store';
import { join, relative } from 'pathe';
import { describe, expect, it } from 'vitest';
import {
  DESTINATION_HASH,
  destination,
  migrationsDirWithSnapshot,
  ORIGIN_HASH,
  origin,
  recordingMigrations,
  signatureAt,
  update,
} from './db-update-statement-fixtures';

const REF_COST =
  'loses the snapshot: a ref, or migration plan --from, that names the contract in it would then find nothing, and db update could not tell when your contract removes a model, field or enum value and adds a new one in the same place.';

const DELETING_COSTS = new RegExp(
  `^Deleting the folder \\S+, by that fix or by hand, ${escaped(REF_COST)}$`,
);

const WITHOUT_SNAPSHOT =
  'Without a readable snapshot, db update cannot tell when your contract removes a model, field or enum value and adds a new one in the same place. It would not ask what to do with the data already there, and the app would read that data as belonging to the new one.';

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function withOriginFile(migrationsDir: string, text: string): string {
  writeFileSync(join(contractSnapshotDir(migrationsDir, ORIGIN_HASH), 'contract.json'), text);
  return migrationsDir;
}

describe('executeDbUpdate with statements', () => {
  it('plans from the snapshot of the signature hash and hands the planner the resolved statements', async () => {
    const { migrations, calls } = recordingMigrations();
    const result = await update({
      migrationsDir: await migrationsDirWithSnapshot(origin),
      signature: signatureAt(ORIGIN_HASH),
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
      signature: signatureAt(ORIGIN_HASH),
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
      advice: 'Restore it from version control',
    },
    {
      failure: 'its contract.json does not parse',
      seed: async () => withOriginFile(await migrationsDirWithSnapshot(origin), '{ not json'),
      reason: 'Failed to parse',
      advice: 'Restore it from version control',
    },
    {
      failure: 'its contract.json is empty',
      seed: async () => withOriginFile(await migrationsDirWithSnapshot(origin), ''),
      reason: 'Failed to parse',
      advice: 'Restore it from version control',
    },
    {
      failure: 'it has no format version',
      seed: async () =>
        withOriginFile(
          await migrationsDirWithSnapshot(origin),
          JSON.stringify({ storage: { storageHash: ORIGIN_HASH } }),
        ),
      reason: 'format version',
      advice: 'No release of Prisma wrote this file. Restore it from version control.',
      remedied: true,
    },
    {
      failure: 'its folder has no contract.json',
      seed: async () => {
        const migrationsDir = await migrationsDirWithSnapshot(origin);
        rmSync(join(contractSnapshotDir(migrationsDir, ORIGIN_HASH), 'contract.json'));
        return migrationsDir;
      },
      reason: 'has no contract.json',
      advice: 'Restore it from version control',
    },
  ])(
    'refuses to plan, with or without statements, when the snapshot the signature names exists but cannot be read: $failure',
    async ({ seed, unreadableOrigin, reason, advice, remedied }) => {
      for (const renames of [['Profile:User'], []]) {
        const { migrations, calls } = recordingMigrations();
        const migrationsDir = await seed();
        const result = await update({
          migrationsDir,
          signature: signatureAt(ORIGIN_HASH),
          renames,
          unreadableOrigin: unreadableOrigin ?? false,
          migrations,
        });
        expect(result.ok ? undefined : result.failure).toMatchObject({
          code: 'MIGRATION.CONTRACT_SNAPSHOT_UNREADABLE',
          message: `Cannot update the database: the contract snapshot in ${relative(process.cwd(), contractSnapshotDir(migrationsDir, ORIGIN_HASH))}/ cannot be read`,
          why: expect.stringMatching(
            new RegExp(
              `^The contract snapshot \\S+, an earlier version of your contract that db update compares your contract with, cannot be read: .*${escaped(reason)}.*\\. ${escaped(WITHOUT_SNAPSHOT)}$`,
            ),
          ),
          fix: expect.stringMatching(
            new RegExp(
              `^${escaped(advice)}.* ${remedied ? 'Deleting the folder \\S+, by that fix or by hand,' : 'If no good copy exists, delete the folder \\S+\\. That'} ${escaped(REF_COST)}$`,
            ),
          ),
          nextActions: remedied
            ? [
                expect.objectContaining({ label: 'Restore the snapshot from version control' }),
                expect.objectContaining({ label: expect.stringMatching(DELETING_COSTS) }),
              ]
            : [
                expect.objectContaining({ label: expect.stringMatching(/^Restore /) }),
                expect.objectContaining({
                  label: expect.stringMatching(
                    new RegExp(
                      `^If no good copy exists, delete the folder \\S+\\. That ${escaped(REF_COST)}$`,
                    ),
                  ),
                }),
              ],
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

  it('refuses to plan when the content of the snapshot does not match its hash, leading with the upgrade instructions', async () => {
    const { migrations, calls } = recordingMigrations();
    const migrationsDir = await migrationsDirWithSnapshot(origin);
    const result = await update({
      migrationsDir,
      signature: signatureAt(ORIGIN_HASH),
      renames: [],
      migrations,
      verifySnapshotContent: createSnapshotContentVerifier((storage) => storage),
    });
    const failure = result.ok ? undefined : result.failure;
    expect(failure).toMatchObject({
      code: 'MIGRATION.CONTRACT_SNAPSHOT_UNREADABLE',
      why: expect.stringContaining('its content recomputes to'),
      fix: expect.stringMatching(
        /^If the project was upgraded from an earlier release of Prisma 8, follow the app upgrade instructions .* Deleting the folder \S+, by that fix or by hand, loses the snapshot: a ref, or migration plan --from, that names the contract in it would then find nothing, and db update could not tell when your contract removes a model, field or enum value and adds a new one in the same place\.$/,
      ),
    });
    expect(failure?.nextActions?.[0]).toMatchObject({
      kind: 'open-url',
      label:
        'If the project was upgraded from an earlier release of Prisma 8, follow the app upgrade instructions, which rewrite every contract hash',
    });
    expect(failure?.nextActions?.at(-1)?.label).toMatch(DELETING_COSTS);
    expect(failure?.fix).not.toMatch(/If you delete the folder .* instead/);
    expect(failure?.fix?.split(REF_COST)).toHaveLength(2);
    expect(failure?.why?.split(WITHOUT_SNAPSHOT)).toHaveLength(2);
    expect(calls).toEqual([]);
  });

  it('reports the applied statements on an apply', async () => {
    const { migrations } = recordingMigrations();
    const result = await update({
      migrationsDir: await migrationsDirWithSnapshot(origin),
      signature: signatureAt(ORIGIN_HASH),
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
      signature: signatureAt(ORIGIN_HASH),
      renames: ['Profile:User'],
      mode: 'apply',
      migrations,
    });
    expect(result.ok).toBe(true);
    expect(calls.every((call) => call.statements.length === 1)).toBe(true);
  });

  it('refuses statements when the snapshot store has no contract for the signature hash', async () => {
    const { migrations, calls } = recordingMigrations();
    const migrationsDir = await migrationsDirWithSnapshot(undefined);
    await expect(
      update({
        migrationsDir,
        signature: signatureAt(ORIGIN_HASH),
        renames: ['Profile:User'],
        migrations,
      }),
    ).rejects.toMatchObject({
      code: 'MIGRATION.STATEMENT_ORIGIN_UNKNOWN',
      meta: { hash: ORIGIN_HASH, snapshotDirectory: join(migrationsDir, 'snapshots', ORIGIN_HASH) },
      fix: expect.stringContaining('run `{bin} db update --dry-run`'),
    });
    expect(calls).toEqual([]);
  });

  it('names the database in the db update commands that store a missing snapshot, when given --db', async () => {
    const { migrations } = recordingMigrations();
    await expect(
      update({
        migrationsDir: await migrationsDirWithSnapshot(undefined),
        signature: signatureAt(ORIGIN_HASH),
        renames: ['Profile:User'],
        invocation: { cwd: '/work/app', configPath: undefined, dbGiven: true },
        migrations,
      }),
    ).rejects.toMatchObject({
      code: 'MIGRATION.STATEMENT_ORIGIN_UNKNOWN',
      nextActions: [
        expect.objectContaining({ kind: 'user-choice' }),
        expect.objectContaining({ command: '{bin} db update --dry-run --db <url>' }),
        expect.objectContaining({ command: '{bin} db update --db <url>' }),
        expect.objectContaining({ kind: 'user-choice' }),
      ],
    });
  });

  it('refuses statements when the database has no contract signature', async () => {
    const { migrations } = recordingMigrations();
    await expect(
      update({
        migrationsDir: await migrationsDirWithSnapshot(undefined),
        signature: undefined,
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
        signature: signatureAt(DESTINATION_HASH),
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
      signature: signatureAt(ORIGIN_HASH),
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
      signature: signatureAt(ORIGIN_HASH),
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

  it('plans from no origin contract when the snapshot the signature names is absent', async () => {
    const { migrations, calls } = recordingMigrations();
    const result = await update({
      migrationsDir: await migrationsDirWithSnapshot(undefined),
      signature: signatureAt(ORIGIN_HASH),
      renames: [],
      migrations,
    });
    expect(calls).toEqual([{ fromContract: null, origin: null, statements: [] }]);
    expect(result.ok && result.value.appliedStatements).toEqual([]);
  });
});
