import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { PrismaConfig } from '@internal/config/config-types';
import { contractSnapshotDir } from '@internal/migration-tools/contract-snapshot-store';
import { notOk, ok, type Result } from '@internal/utils/result';
import { join, relative } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  recordStorageContract,
  SHARED_SNAPSHOT_ANSWER,
} from '../../src/control-api/operations/storage-contract';
import { CliStructuredError } from '../../src/utils/cli-errors';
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

/** The sections with a target serializer, so every read checks a snapshot's content against its hash. */
function withContentCheck(sections: Record<string, unknown>): Record<string, unknown> {
  return {
    ...sections,
    target: {
      ...Object(sections['target']),
      contractSerializer: { normalizeStorage: (storage: unknown) => storage },
    },
  };
}

async function filesIn(directory: string): Promise<Record<string, string>> {
  const names = await readdir(directory);
  return Object.fromEntries(
    await Promise.all(
      names.map(async (name) => [name, await readFile(join(directory, name), 'utf-8')] as const),
    ),
  );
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

describe('recordStorageContract when the stored contract exists but cannot be read', () => {
  const directory = () => contractSnapshotDir(migrationsDir, HASH);
  it.each([
    {
      failure: 'its contract.json does not parse',
      seed: () => writeStoredFile('{ not json'),
      sections: offlinePlannerSections(true),
      reason: 'Failed to parse',
      advice: 'Restore it from version control',
    },
    {
      failure: 'its contract.json is empty',
      seed: () => writeStoredFile(''),
      sections: offlinePlannerSections(true),
      reason: 'Failed to parse',
      advice: 'Restore it from version control',
    },
    {
      failure: 'it has no format version',
      seed: () => writeStoredFile(JSON.stringify({ storage: { storageHash: HASH } })),
      sections: offlinePlannerSections(true),
      reason: 'format version',
      advice: 'No release of Prisma wrote this file. Restore it from version control.',
      remedied: true,
    },
    {
      failure: 'it is not a contract',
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
      advice: 'Restore it from version control',
    },
    {
      failure: 'its content does not match its hash',
      seed: () => seedEarlierSnapshot(migrationsDir, HASH),
      sections: withContentCheck(offlinePlannerSections(true)),
      reason: 'its content recomputes to',
      advice:
        'If the project was upgraded from an earlier release of Prisma 8, follow the app upgrade instructions',
      remedied: true,
    },
    {
      failure: 'its folder has no contract.json',
      seed: async () => {
        await mkdir(directory(), { recursive: true });
        await writeFile(join(directory(), 'contract.d.ts'), '// earlier\n');
      },
      sections: offlinePlannerSections(true),
      reason: 'has no contract.json',
      advice: 'Restore it from version control',
    },
  ])(
    'keeps it and warns, naming the file and the fix for its cause first: $failure',
    async ({ seed, sections, reason, advice, remedied }) => {
      await seed();
      const before = await filesIn(directory());

      const recorded = await record(sections, true);

      expect(recorded.ok && recorded.value.kind).toBe('kept');
      const warning = recorded.ok ? (recorded.value.warning ?? '') : '';
      expect(warning).toContain(reason);
      expect(warning).toContain(relative(process.cwd(), join(directory(), 'contract.json')));
      expect(warning).toContain(advice);
      const folder = relative(process.cwd(), directory());
      const refCost =
        'loses the snapshot: a ref, or migration plan --from, that names the contract in it would then find nothing, and db update could not tell when your contract removes a model, field or enum value and adds a new one in the same place.';
      const cost = remedied
        ? `Deleting the folder ${folder}, by that fix or by hand, ${refCost}`
        : `If no good copy exists, delete the folder ${folder}. That ${refCost}`;
      expect(warning).toContain(cost);
      expect(warning.indexOf(advice)).toBeLessThan(warning.indexOf(cost));
      expect(
        warning.split(
          'Without a readable snapshot, db update cannot tell when your contract removes a model, field or enum value and adds a new one in the same place. It would not ask what to do with the data already there, and the app would read that data as belonging to the new one.',
        ),
      ).toHaveLength(2);
      expect(warning).not.toMatch(/If you delete the folder .* instead/);
      expect(warning).toContain('migration plan --from');
      expect(warning).not.toContain('writes it again from its own contract');
      expect(warning).not.toMatch(/\w\.\.(\s|$)/);
      expect(await filesIn(directory())).toEqual(before);
    },
  );
});

describe('recordStorageContract when the stored contract asks', () => {
  it('says the answer is recorded for every database at the storage, and to answer on one that holds the earlier data', async () => {
    await seedEarlierSnapshot(migrationsDir, HASH);

    const recorded = await record(offlinePlannerSections(true));

    expect(SHARED_SNAPSHOT_ANSWER).toBe(
      "Your change needs nothing in the database's structure to change, so the databases whose structure already matches your contract share one answer: db update records the first answer and will not ask this question on any of them again. So answer while connected to a database that still holds the data this question is about.",
    );
    expect(recorded.ok && recorded.value.kind === 'kept' ? recorded.value.warning : '').toBe(
      `This run kept the contract snapshot in ${relative(process.cwd(), contractSnapshotDir(migrationsDir, HASH))}/, an earlier version of your contract that describes the same database structure, which db update compares your contract with. The comparison raises questions this run did not answer. The next db update against a database whose structure matches your contract asks them, and its answers count for all such databases, so run it against one that still holds the data the questions are about.`,
    );
  });
});

describe('recordStorageContract with declarations rendered only if it writes', () => {
  function pending(render: () => Promise<Result<string, CliStructuredError>>) {
    let calls = 0;
    return {
      calls: () => calls,
      contractIR: {
        contract: targetedContractJson(HASH),
        renderContractDts: () => {
          calls += 1;
          return render();
        },
      },
    };
  }

  it('never renders when it keeps the stored contract', async () => {
    await seedEarlierSnapshot(migrationsDir, HASH);
    const deferred = pending(async () => ok('// new\n'));

    const recorded = await recordStorageContract({
      config: configOf(offlinePlannerSections(true)),
      migrationsDir,
      hash: HASH,
      contractIR: deferred.contractIR,
      answered: false,
    });

    expect([recorded.ok && recorded.value.kind, deferred.calls()]).toEqual(['kept', 0]);
  });

  it('returns the render failure and writes nothing', async () => {
    const failure = notOk(
      new CliStructuredError('CONTRACT.TYPES_RENDER_FAILED', 'Failed to render contract types'),
    );
    const deferred = pending(async () => failure);

    const recorded = await recordStorageContract({
      config: configOf(offlinePlannerSections(false)),
      migrationsDir,
      hash: HASH,
      contractIR: deferred.contractIR,
      answered: false,
    });

    expect([recorded, deferred.calls()]).toEqual([failure, 1]);
    expect(await readdir(migrationsDir)).toEqual([]);
  });

  it('writes the same files as declarations rendered up front', async () => {
    const eager = await record(offlinePlannerSections(false));
    expect(eager.ok && eager.value.kind).toBe('written');
    const written = await filesIn(contractSnapshotDir(migrationsDir, HASH));
    await rm(contractSnapshotDir(migrationsDir, HASH), { recursive: true });

    const recorded = await recordStorageContract({
      config: configOf(offlinePlannerSections(false)),
      migrationsDir,
      hash: HASH,
      contractIR: pending(async () => ok('// new\n')).contractIR,
      answered: false,
    });

    expect(recorded.ok && recorded.value.kind).toBe('written');
    expect(await filesIn(contractSnapshotDir(migrationsDir, HASH))).toEqual(written);
  });
});
