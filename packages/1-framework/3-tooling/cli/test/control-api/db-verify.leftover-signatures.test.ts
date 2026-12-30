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

  it('reports a signature whose contract the repository does not hold as db init and db update refuse it, with the fix once', async () => {
    const drift = (await verifyWith(new Map([['pgvector', rowAt(UNKNOWN_HASH)]]))).assertOk()
      .signatureDrift;
    const fix = drift?.fix ?? '';

    expect({
      code: drift?.code,
      message: drift?.message,
      why: drift?.why,
      meta: drift?.meta,
      fixOnce: fix.split('If neither applies').length === 2,
      labelled: fix.includes(
        'delete the record from `prisma.signatures` yourself: the record of space "pgvector" whose storage hash is',
      ),
      neverCommitted: fix.includes('was never committed, so go on to the next step'),
    }).toEqual({
      code: 'MIGRATION.CONTRACT_SPACE_VIOLATION',
      message:
        'The database records extension "pgvector", which this project does not use, and the repository has no copy of the contract it recorded',
      why: expect.stringContaining('a record, called a signature'),
      meta: { violations: [{ kind: 'orphanSignature', spaceId: 'pgvector' }] },
      fixOnce: true,
      labelled: true,
      neverCommitted: true,
    });
    expect(drift?.why).not.toContain('If neither applies');
  });
});
