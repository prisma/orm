import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { Contract } from '@internal/contract/types';
import type {
  ControlDriverInstance,
  ControlFamilyInstance,
} from '@internal/framework-components/control';
import { APP_SPACE_ID } from '@internal/framework-components/control';
import { createContract } from '@repo/test-utils';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { executeDbVerify } from '../../src/control-api/operations/db-verify';
import { chooseAction, runCommandAction } from '../../src/utils/next-actions';

const LEFTOVER_HASH = 'a'.repeat(64);
const UNKNOWN_HASH = 'b'.repeat(64);

const appContract = createContract();
const appRow = {
  storageHash: appContract.storage.storageHash,
  profileHash: appContract.profileHash,
  invariants: [],
};

function rowAt(storageHash: string) {
  return { storageHash, profileHash: storageHash, invariants: [] };
}

describe('db verify and signatures of spaces the project does not have', () => {
  let migrationsDir: string;

  beforeEach(async () => {
    migrationsDir = await mkdtemp(join(tmpdir(), 'db-verify-leftover-'));
    await mkdir(join(migrationsDir, 'snapshots', LEFTOVER_HASH), { recursive: true });
  });

  afterEach(async () => {
    await rm(migrationsDir, { recursive: true, force: true });
  });

  function verifyWith(signatures: ReadonlyMap<string, ReturnType<typeof rowAt>>) {
    const familyInstance = {
      readAllSignatures: async () => new Map([[APP_SPACE_ID, appRow], ...signatures]),
      signatureLocation: 'prisma.signatures',
      readDatabaseConfig: async () => ({ policies: undefined }),
      deserializeContract: (json: unknown) => json as Contract,
    } as unknown as ControlFamilyInstance<string, unknown>;
    return executeDbVerify({
      driver: {} as ControlDriverInstance<string, string>,
      familyInstance,
      contract: appContract,
      migrationsDir,
      targetId: 'postgres',
      extensions: [],
      frameworkComponents: [],
      mode: 'lenient',
      skipSchema: true,
      skipSignature: false,
    });
  }

  it('passes with a signature whose contract the repository holds, and lists it', async () => {
    const verified = (await verifyWith(new Map([['pgvector', rowAt(LEFTOVER_HASH)]]))).assertOk();

    expect({
      drift: verified.signatureDrift,
      leftover: verified.leftoverSignatures,
    }).toEqual({
      drift: null,
      leftover: [{ space: 'pgvector', storageHash: LEFTOVER_HASH }],
    });
  });

  it('reports a signature whose contract the repository does not hold as db init and db update refuse it, with the advice once', async () => {
    const drift = (await verifyWith(new Map([['pgvector', rowAt(UNKNOWN_HASH)]]))).assertOk()
      .signatureDrift;
    const snapshot = join(migrationsDir, 'snapshots', UNKNOWN_HASH);

    expect({
      code: drift?.code,
      message: drift?.message,
      why: drift?.why,
      meta: drift?.meta,
      nextActions: drift?.nextActions,
    }).toEqual({
      code: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
      message:
        'The database records extension "pgvector", which this project does not use, and the repository has no copy of the contract it recorded',
      why: expect.stringContaining('a record, called a signature'),
      meta: { violations: [{ kind: 'orphanSignature', spaceId: 'pgvector' }] },
      nextActions: [
        runCommandAction(
          'If this project used to have the extension, find the commit that deleted the snapshot of extension "pgvector"; if this command prints nothing, that snapshot was never committed, so go on to the advice for a shared database',
          `git log --diff-filter=D -- ${snapshot}`,
        ),
        runCommandAction(
          'Then restore the snapshot of extension "pgvector" from version control',
          `git checkout <commit>^ -- ${snapshot}`,
        ),
        chooseAction(
          'Then run the command that gave this error again, which then removes the record.',
        ),
        chooseAction(
          'If another deployment or branch of the project that uses the extension shares this database, such as a shared development database, run the command from that version, or use a database of your own.',
        ),
        chooseAction(
          `If neither applies, delete the record from \`prisma.signatures\` yourself: the record of space "pgvector" whose storage hash is "${UNKNOWN_HASH}". This is safe only when no version of the project that uses the extension runs against this database; the objects it created stay.`,
        ),
      ],
    });
    expect(drift?.why).not.toContain('If neither applies');
  });
});
