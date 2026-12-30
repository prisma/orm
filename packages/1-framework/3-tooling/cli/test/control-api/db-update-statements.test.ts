import { writeFileSync } from 'node:fs';
import { asNamespaceId } from '@internal/contract/types';
import { contractSnapshotDir } from '@internal/migration-tools/contract-snapshot-store';
import { MigrationToolsError } from '@internal/migration-tools/errors';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { chooseAction, runCommandAction } from '../../src/utils/next-actions';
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

  it('refuses statements when the snapshot of the signature hash cannot be read, naming why', async () => {
    const { migrations, calls } = recordingMigrations();
    await expect(
      update({
        migrationsDir: await migrationsDirWithSnapshot(origin),
        signature: signatureAt(ORIGIN_HASH),
        renames: ['Profile:User'],
        unreadableOrigin: true,
        migrations,
      }),
    ).rejects.toMatchObject({
      code: 'MIGRATION.STATEMENT_ORIGIN_UNKNOWN',
      why: expect.stringContaining('unknown contract format'),
    });
    expect(calls).toEqual([]);
  });

  it('says the snapshot cannot be read when its contract.json is not JSON, rather than that it is missing', async () => {
    const { migrations, calls } = recordingMigrations();
    const migrationsDir = await migrationsDirWithSnapshot(origin);
    writeFileSync(
      join(contractSnapshotDir(migrationsDir, ORIGIN_HASH), 'contract.json'),
      '{ not json',
    );
    const refusal = await update({
      migrationsDir,
      signature: signatureAt(ORIGIN_HASH),
      renames: ['Profile:User'],
      migrations,
    }).catch((error: unknown) => error);
    expect(refusal).toMatchObject({
      code: 'MIGRATION.STATEMENT_ORIGIN_UNKNOWN',
      why: expect.stringMatching(
        /^The contract snapshot for hash "a+" in .* could not be read: Failed to parse/,
      ),
      nextActions: [
        chooseAction('Restore migrations/snapshots/ from version control'),
        chooseAction(
          `Or, if no good copy exists, move ${contractSnapshotDir(migrationsDir, ORIGIN_HASH)} out of migrations/snapshots/, because a snapshot that is there is never replaced`,
        ),
        chooseAction(
          'Then store the snapshot again from the contract the database is at: put the contract source back to the version the database is at',
        ),
        runCommandAction('Then emit it', '{bin} contract emit'),
        runCommandAction(
          'Then run this command, and check that it plans no operations; if it does plan any, the database has drifted from that contract, so settle that before you go on. Replace any <url> with the URL of the database. db is the ref for your development database: for any other database, give in this and the next steps a ref name no ref in your migrations uses yet, never a ref a deploy runs to, such as production',
          '{bin} db update --advance-ref db --dry-run',
        ),
        runCommandAction(
          'Then store its snapshot, which changes nothing in the database, because the database matches that contract',
          '{bin} db update --advance-ref db',
        ),
        chooseAction('Then put the new contract source back'),
        runCommandAction('Then emit it', '{bin} contract emit'),
        chooseAction(
          'Then run the refused command again with --advance-ref db, or with the ref name you used above',
        ),
      ],
      meta: { unreadable: expect.stringContaining('Failed to parse') },
    });
    expect(calls).toEqual([]);
  });

  it('says the snapshot cannot be read when its content does not match its hash', async () => {
    const { migrations } = recordingMigrations();
    const migrationsDir = await migrationsDirWithSnapshot(origin);
    const refusal = await update({
      migrationsDir,
      signature: signatureAt(ORIGIN_HASH),
      renames: ['Profile:User'],
      migrations,
      verifySnapshotContent: {
        assertSnapshotContentMatches: (_json, storageHash, jsonPath) => {
          throw new MigrationToolsError(
            'MIGRATION.CONTRACT_SNAPSHOT_CONTENT_MISMATCH',
            'Contract snapshot content does not match its hash',
            {
              why: `The contract snapshot at "${jsonPath}" is addressed by storage hash ${storageHash}, but its content recomputes to ${'c'.repeat(64)}.`,
              nextActions: [chooseAction('Restore migrations/snapshots/ from version control.')],
            },
          );
        },
      },
    }).catch((error: unknown) => error);
    expect(refusal).toMatchObject({
      code: 'MIGRATION.STATEMENT_ORIGIN_UNKNOWN',
      why: expect.stringContaining('could not be read: The contract snapshot at'),
      meta: { unreadable: expect.stringContaining('its content recomputes to') },
    });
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
      meta: {
        storageHash: ORIGIN_HASH,
        snapshotDirectory: join(migrationsDir, 'snapshots', ORIGIN_HASH),
      },
      nextActions: [
        chooseAction(
          'Store the snapshot of the contract the database is at, then run the rename: put the contract source back to the version the database is at',
        ),
        runCommandAction('Then emit it', '{bin} contract emit'),
        runCommandAction(
          'Then run this command, and check that it plans no operations; if it does plan any, the database has drifted from that contract, so settle that before you go on. Replace any <url> with the URL of the database. db is the ref for your development database: for any other database, give in this and the next steps a ref name no ref in your migrations uses yet, never a ref a deploy runs to, such as production',
          '{bin} db update --advance-ref db --dry-run',
        ),
        runCommandAction(
          'Then store its snapshot, which changes nothing in the database, because the database matches that contract',
          '{bin} db update --advance-ref db',
        ),
        chooseAction('Then put the new contract source back'),
        runCommandAction('Then emit it', '{bin} contract emit'),
        chooseAction(
          'Then run the refused command again with --advance-ref db, or with the ref name you used above',
        ),
      ],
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
        expect.objectContaining({ command: '{bin} contract emit' }),
        expect.objectContaining({
          command: '{bin} db update --advance-ref db --dry-run --db <url>',
        }),
        expect.objectContaining({ command: '{bin} db update --advance-ref db --db <url>' }),
        expect.objectContaining({ kind: 'user-choice' }),
        expect.objectContaining({ command: '{bin} contract emit' }),
        expect.objectContaining({ kind: 'user-choice' }),
      ],
    });
  });

  it('refuses statements when the database has no contract signature', async () => {
    const { migrations } = recordingMigrations();
    const migrationsDir = await migrationsDirWithSnapshot(undefined);
    const refusal = await update({
      migrationsDir,
      signature: undefined,
      renames: ['Profile:User'],
      migrations,
    }).catch((error: unknown) => error);
    expect(refusal).toMatchObject({
      code: 'MIGRATION.STATEMENT_ORIGIN_UNKNOWN',
      why: expect.stringContaining('no earlier contract'),
      nextActions: [
        chooseAction(
          'Leave out the statements. If the database already holds data under the old names, preview the plan with --dry-run first. A plan made without statements drops the storage of each renamed model or field with its data and creates it again under the new name, and asks for consent before it does, unless the database permits data loss.',
        ),
        chooseAction(
          'Or keep the data of what was renamed: write the contract source so that it describes the database as it is now, before your change, and declares each model or field whose data you want to keep, stored under the name it has in the database',
        ),
        runCommandAction('Then emit it', '{bin} contract emit'),
        runCommandAction(
          "Then record it as the contract the database is at and store its snapshot: db sign checks that the database has everything that contract declares. Replace any <url> with the URL of the database. db is the ref for your development database: for any other database, give in this and the next steps a ref name no ref in your migrations uses yet, never a ref a deploy runs to, such as production. If it reports that the database lacks something your application's contract declares, change the contract source until it does not; an extension it reports as not signed is set up by the last step",
          '{bin} db sign --advance-ref db',
        ),
        chooseAction('Then put the new contract source back'),
        runCommandAction('Then emit it', '{bin} contract emit'),
        chooseAction(
          'Then run the refused command again with --advance-ref db, or with the ref name you used above',
        ),
      ],
    });
    expect(Reflect.get(Object(refusal), 'meta')).toEqual({
      snapshotDirectory: join(migrationsDir, 'snapshots'),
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

  it('reads no snapshot without statements, and plans from no origin contract', async () => {
    const withSnapshot = recordingMigrations();
    const result = await update({
      migrationsDir: await migrationsDirWithSnapshot(origin),
      signature: signatureAt(ORIGIN_HASH),
      renames: [],
      unreadableOrigin: true,
      migrations: withSnapshot.migrations,
    });
    expect(result.ok).toBe(true);
    expect(withSnapshot.calls).toEqual([{ fromContract: null, origin: null, statements: [] }]);

    const without = recordingMigrations();
    const withoutSnapshot = await update({
      migrationsDir: await migrationsDirWithSnapshot(undefined),
      signature: signatureAt(ORIGIN_HASH),
      renames: [],
      migrations: without.migrations,
    });
    expect(without.calls).toEqual([{ fromContract: null, origin: null, statements: [] }]);
    expect(withoutSnapshot.ok && withoutSnapshot.value.appliedStatements).toEqual([]);
  });

  it('says which origin snapshot it could not read and why, and plans on without it', async () => {
    const { migrations, calls } = recordingMigrations();
    const migrationsDir = await migrationsDirWithSnapshot(origin);
    const warnings: { readonly path: string; readonly reason: string }[] = [];
    const result = await update({
      migrationsDir,
      signature: signatureAt(ORIGIN_HASH),
      renames: [],
      unreadableOrigin: true,
      onUnreadableOrigin: (unreadable) => warnings.push(unreadable),
      migrations,
    });

    expect(result.ok).toBe(true);
    expect(calls).toEqual([{ fromContract: null, origin: null, statements: [] }]);
    expect(warnings).toEqual([
      {
        path: join(contractSnapshotDir(migrationsDir, ORIGIN_HASH), 'contract.json'),
        reason: expect.stringContaining('unknown contract format'),
      },
    ]);
  });

  it('says nothing when the origin snapshot is absent', async () => {
    const { migrations } = recordingMigrations();
    const warnings: unknown[] = [];
    await update({
      migrationsDir: await migrationsDirWithSnapshot(undefined),
      signature: signatureAt(ORIGIN_HASH),
      renames: [],
      onUnreadableOrigin: (unreadable) => warnings.push(unreadable),
      migrations,
    });

    expect(warnings).toEqual([]);
  });
});
