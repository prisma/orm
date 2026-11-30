import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { PrismaConfig } from '@internal/config/config-types';
import { contractSnapshotDir } from '@internal/migration-tools/contract-snapshot-store';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  recordStorageContract,
  SHARED_SNAPSHOT_ANSWER,
} from '../../src/control-api/operations/storage-contract';
import {
  offlinePlannerSections,
  seedEarlierSnapshot,
  targetedContractJson,
} from '../orm/fixtures/snapshot-planner';

const HASH = 'a'.repeat(64);

let migrationsDir: string;

beforeEach(async () => {
  migrationsDir = join(await mkdtemp(join(tmpdir(), 'storage-contract-')), 'migrations');
  await mkdir(migrationsDir, { recursive: true });
});

afterEach(async () => {
  await rm(join(migrationsDir, '..'), { recursive: true, force: true });
});

function configOf(sections: Record<string, unknown>): PrismaConfig {
  return { ...sections, extensions: [] } as unknown as PrismaConfig;
}

async function record(sections: Record<string, unknown>, answered = false) {
  return recordStorageContract({
    config: configOf(sections),
    migrationsDir,
    hash: HASH,
    contractIR: { contract: targetedContractJson(HASH), contractDts: '// new\n' },
    answered,
  });
}

async function writeStoredFile(text: string) {
  await mkdir(contractSnapshotDir(migrationsDir, HASH), { recursive: true });
  await writeFile(join(contractSnapshotDir(migrationsDir, HASH), 'contract.json'), text);
}

const storedJson = () =>
  readFile(join(contractSnapshotDir(migrationsDir, HASH), 'contract.json'), 'utf-8');

describe('recordStorageContract when it cannot tell whether a plan from the stored contract asks', () => {
  it.each([
    {
      failure: 'the planner throws',
      sections: offlinePlannerSections(false, {
        plan: () => {
          throw new Error('the planner fell over');
        },
      }),
      reason: 'the planner fell over',
    },
    {
      failure: 'the planner refuses',
      sections: offlinePlannerSections(false, {
        plan: () => ({
          kind: 'failure',
          conflicts: [{ kind: 'unsupportedOperation', summary: 'Cannot rebuild table "accounts"' }],
        }),
      }),
      reason: 'Cannot rebuild table "accounts"',
    },
  ])(
    'keeps the stored contract and warns with the reason: $failure',
    async ({ sections, reason }) => {
      await seedEarlierSnapshot(migrationsDir, HASH);

      const recorded = await record(sections);

      expect(recorded.ok && recorded.value.kind).toBe('kept');
      expect(recorded.ok && recorded.value.kind === 'kept' ? recorded.value.warning : '').toContain(
        reason,
      );
      expect(await storedJson()).toContain('"Account"');
    },
  );

  it('keeps the stored contract and warns with the reason when the space aggregate cannot be built', async () => {
    await seedEarlierSnapshot(migrationsDir, HASH);
    const broken = join(migrationsDir, 'app', '20260102T0000_broken');
    await mkdir(broken, { recursive: true });
    await writeFile(join(broken, 'migration.json'), '{ not json');
    await writeFile(join(broken, 'ops.json'), '[]');

    const recorded = await record(offlinePlannerSections(false));

    expect(recorded.ok && recorded.value.kind === 'kept' ? recorded.value.warning : '').toContain(
      '20260102T0000_broken',
    );
    expect(await storedJson()).toContain('"Account"');
  });

  it('keeps the stored contract and warns with the reason when this release cannot read its format', async () => {
    await mkdir(contractSnapshotDir(migrationsDir, HASH), { recursive: true });
    await writeFile(
      join(contractSnapshotDir(migrationsDir, HASH), 'contract.json'),
      JSON.stringify({
        ...targetedContractJson(HASH),
        formatVersion: 999,
        models: { Account: {} },
      }),
    );

    const recorded = await record(offlinePlannerSections(false), true);

    expect(recorded.ok && recorded.value.kind).toBe('kept');
    expect(recorded.ok && recorded.value.kind === 'kept' ? recorded.value.warning : '').toContain(
      'written by a newer release of Prisma',
    );
    expect(await storedJson()).toContain('"Account"');
  });
});

describe('recordStorageContract when no command can read the stored contract', () => {
  it.each([
    {
      failure: 'its contract.json does not parse',
      seed: () => writeStoredFile('{ not json'),
      sections: offlinePlannerSections(true),
      reason: 'Failed to parse',
    },
    {
      failure: 'it does not deserialize',
      seed: () => seedEarlierSnapshot(migrationsDir, HASH),
      sections: offlinePlannerSections(true, {
        deserializeContract: (json) => {
          if (JSON.stringify(json).includes('"Account"')) {
            throw new Error('unknown model kind');
          }
          return json;
        },
      }),
      reason: 'unknown model kind',
    },
  ])('replaces it and says so in one line: $failure', async ({ seed, sections, reason }) => {
    await seed();

    const recorded = await record(sections);

    expect(recorded.ok && recorded.value.kind).toBe('replaced-unreadable');
    const warning = recorded.ok ? (recorded.value.warning ?? '') : '';
    expect(warning).toContain(reason);
    expect(warning).not.toContain('\n');
    expect(await storedJson()).not.toContain('"Account"');
    expect(await storedJson()).toContain(HASH);
  });
});

describe('recordStorageContract when the stored contract asks', () => {
  it('says the answer is recorded for every database at the storage, and to answer on one that holds the earlier data', async () => {
    await seedEarlierSnapshot(migrationsDir, HASH);

    const recorded = await record(offlinePlannerSections(true));

    expect(SHARED_SNAPSHOT_ANSWER).toBe(
      'Every database at this storage plans from one contract snapshot, so db update records the first answer given for all of them and does not ask the others. A database created at the new contract holds data written for it, not data of the earlier contract, so give the answer on a database that holds the earlier data; --rename keeps the rows in either.',
    );
    expect(recorded.ok && recorded.value.kind === 'kept' ? recorded.value.warning : '').toBe(
      `Kept the contract snapshot of this storage: it holds an earlier contract, and a plan from it to this contract asks questions this run did not answer. ${SHARED_SNAPSHOT_ANSWER}`,
    );
  });
});
