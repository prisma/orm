import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { signaturesOutsideAggregate } from '../../src/aggregate/signatures-outside-aggregate';
import { contractSnapshotDir } from '../../src/contract-snapshot-store';

const KNOWN_HASH = 'a'.repeat(64);
const UNKNOWN_HASH = 'b'.repeat(64);
const APP_HASH = 'c'.repeat(64);

const aggregate = { app: { spaceId: 'app' }, extensions: [{ spaceId: 'audit' }] };

function row(storageHash: string) {
  return { storageHash, profileHash: storageHash, invariants: [] };
}

describe('signaturesOutsideAggregate', () => {
  let migrationsDir: string;

  beforeEach(async () => {
    migrationsDir = await mkdtemp(join(tmpdir(), 'signatures-outside-aggregate-'));
    await mkdir(contractSnapshotDir(migrationsDir, KNOWN_HASH), { recursive: true });
  });

  afterEach(async () => {
    await rm(migrationsDir, { recursive: true, force: true });
  });

  it('sorts signatures of spaces outside the aggregate by whether the repository holds their contract', async () => {
    const result = await signaturesOutsideAggregate({
      aggregate,
      signatures: new Map([
        ['app', row(APP_HASH)],
        ['audit', row(KNOWN_HASH)],
        ['pgvector', row(KNOWN_HASH)],
        ['citext', row(KNOWN_HASH)],
        ['other', row(UNKNOWN_HASH)],
        ['_prisma', row(KNOWN_HASH)],
      ]),
      migrationsDir,
    });

    expect(result).toEqual({
      leftover: [
        { space: 'citext', storageHash: KNOWN_HASH },
        { space: 'pgvector', storageHash: KNOWN_HASH },
      ],
      unknown: [{ spaceId: 'other', row: row(UNKNOWN_HASH) }],
    });
  });

  it('counts a signature whose hash is not a storage hash as unknown', async () => {
    const result = await signaturesOutsideAggregate({
      aggregate,
      signatures: new Map([['pgvector', row('not-a-hash')]]),
      migrationsDir,
    });

    expect(result).toEqual({
      leftover: [],
      unknown: [{ spaceId: 'pgvector', row: row('not-a-hash') }],
    });
  });

  it('finds nothing when every signature belongs to the aggregate', async () => {
    const result = await signaturesOutsideAggregate({
      aggregate,
      signatures: new Map([
        ['app', row(APP_HASH)],
        ['audit', row(KNOWN_HASH)],
      ]),
      migrationsDir,
    });

    expect(result).toEqual({ leftover: [], unknown: [] });
  });
});
