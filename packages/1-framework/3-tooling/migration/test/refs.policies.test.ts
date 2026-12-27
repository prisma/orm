import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RefEntry } from '../src/refs';
import { advanceRef, readRef, readRefs, writeRef } from '../src/refs';

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

const PRODUCTION: RefEntry = {
  hash: HASH_A,
  invariants: ['split-user-name'],
  policies: {
    change: ['migrate'],
    dataProtection: {
      dataLoss: 'data-loss-with-consent',
      accessWidening: 'access-widening-forbidden',
    },
  },
};

let refsDir: string;

beforeEach(async () => {
  refsDir = join(
    tmpdir(),
    `test-refs-policies-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  await mkdir(refsDir, { recursive: true });
});

afterEach(async () => {
  await rm(refsDir, { recursive: true, force: true });
});

async function fileContent(name: string): Promise<unknown> {
  return JSON.parse(await readFile(join(refsDir, `${name}.json`), 'utf-8'));
}

describe('a ref that declares policies', () => {
  it('round-trips through writeRef and readRef', async () => {
    await writeRef(refsDir, 'production', PRODUCTION);
    expect(await fileContent('production')).toEqual({ formatVersion: 1, ...PRODUCTION });
    expect(await readRef(refsDir, 'production')).toEqual(PRODUCTION);
  });

  it('reads a version 1 ref file as this release writes it', async () => {
    await writeFile(
      join(refsDir, 'production.json'),
      '{ "formatVersion": 1, "hash": "ab4b37f4e30e5935f5e9dc3b6cffb6fca4827e975950a41dfe30a10ed89f5cc3", "invariants": ["backfill-exit-code"], "policies": { "change": ["migrate"], "dataProtection": { "dataLoss": "data-loss-with-consent", "accessWidening": "access-widening-forbidden" } } }\n',
    );
    expect(await readRef(refsDir, 'production')).toEqual({
      hash: 'ab4b37f4e30e5935f5e9dc3b6cffb6fca4827e975950a41dfe30a10ed89f5cc3',
      invariants: ['backfill-exit-code'],
      policies: {
        change: ['migrate'],
        dataProtection: {
          dataLoss: 'data-loss-with-consent',
          accessWidening: 'access-widening-forbidden',
        },
      },
    });
  });

  it('reads a partial declaration', async () => {
    const entry = { hash: HASH_A, invariants: [], policies: { change: ['migrate'] } };
    await writeFile(
      join(refsDir, 'production.json'),
      JSON.stringify({ formatVersion: 1, ...entry }),
    );
    expect(await readRef(refsDir, 'production')).toEqual(entry);
  });

  it('writes no policies key when the entry has none', async () => {
    await writeRef(refsDir, 'staging', { hash: HASH_A, invariants: [] });
    expect(await fileContent('staging')).toEqual({
      formatVersion: 1,
      hash: HASH_A,
      invariants: [],
    });
  });

  it.each([
    [
      'an unknown key',
      { change: ['migrate'], dataloss: 'data-loss-forbidden' },
      'Remove policies.dataloss.',
    ],
    [
      'an unknown data protection key',
      { dataProtection: { dataloss: 'data-loss-forbidden' } },
      'Remove policies.dataProtection.dataloss.',
    ],
    [
      'an unknown strategy',
      { change: ['deploy'] },
      'Set policies.change[0] to "migrate" or "reconcile".',
    ],
    [
      'an empty change policy',
      { change: [] },
      'Set policies.change to a non-empty list whose items are "migrate" or "reconcile".',
    ],
    [
      'an unknown level',
      { dataProtection: { accessWidening: 'open' } },
      'Set policies.dataProtection.accessWidening to "access-widening-forbidden", "access-widening-with-consent" or "access-widening-permitted".',
    ],
    [
      'a list instead of an object',
      [],
      'Set policies to an object with "change" and "dataProtection", each optional.',
    ],
    [
      'a list as data protection',
      { dataProtection: [] },
      'Set policies.dataProtection to an object with "dataLoss" and "accessWidening", each optional.',
    ],
  ])(
    'is rejected as an invalid ref file, naming the key to correct, when its policies carry %s',
    async (_, policies, label) => {
      await writeFile(
        join(refsDir, 'production.json'),
        JSON.stringify({ formatVersion: 1, hash: HASH_A, invariants: [], policies }),
      );
      await expect(readRef(refsDir, 'production')).rejects.toMatchObject({
        code: 'MIGRATION.INVALID_REF_FILE',
        nextActions: [{ kind: 'user-choice', label }],
      });
      await expect(readRefs(refsDir)).rejects.toMatchObject({
        code: 'MIGRATION.INVALID_REF_FILE',
        nextActions: [{ kind: 'user-choice', label }],
      });
    },
  );
});

describe('advanceRef', () => {
  it('writes a new ref with no invariants', async () => {
    const written = await advanceRef(refsDir, 'db', HASH_B);
    expect(written).toEqual({ hash: HASH_B, invariants: [] });
    expect(await fileContent('db')).toEqual({ formatVersion: 1, hash: HASH_B, invariants: [] });
  });

  it('moves an existing ref and keeps its invariants and policies', async () => {
    await writeRef(refsDir, 'production', PRODUCTION);
    const written = await advanceRef(refsDir, 'production', HASH_B);
    expect(written).toEqual({ ...PRODUCTION, hash: HASH_B });
    expect(await fileContent('production')).toEqual({
      formatVersion: 1,
      ...PRODUCTION,
      hash: HASH_B,
    });
  });

  it('returns the invariants as it writes them, sorted and each once', async () => {
    await writeFile(
      join(refsDir, 'production.json'),
      JSON.stringify({
        formatVersion: 1,
        hash: HASH_A,
        invariants: ['split-user-name', 'backfill-user-phone', 'split-user-name'],
      }),
    );
    const written = await advanceRef(refsDir, 'production', HASH_B);
    expect(written.invariants).toEqual(['backfill-user-phone', 'split-user-name']);
    expect(await fileContent('production')).toMatchObject({ invariants: written.invariants });
  });

  it('moves a nested ref', async () => {
    await writeRef(refsDir, 'envs/production', PRODUCTION);
    expect(await advanceRef(refsDir, 'envs/production', HASH_B)).toEqual({
      ...PRODUCTION,
      hash: HASH_B,
    });
  });
});
