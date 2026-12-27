import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'pathe';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MigrationToolsError } from '../src/errors';
import {
  errorContractSnapshotMissing,
  errorHashNotInGraph,
  errorInvalidRefValue,
  errorRefNotResolvable,
} from '../src/errors';
import type { MigrationGraph } from '../src/graph';
import { deleteRef, readRef, resolveRef } from '../src/refs';

const emptyGraph: MigrationGraph = {
  nodes: new Set(),
  forwardChain: new Map(),
  reverseChain: new Map(),
  migrationByHash: new Map(),
};

describe('errors.ts — converted factories carry typed nextActions', () => {
  it('errorInvalidRefValue', () => {
    const error = errorInvalidRefValue('not-a-hash');

    expect(error.nextActions).toEqual([
      {
        kind: 'run-command',
        label: 'Emit the contract to obtain a valid storage hash',
        command: '{bin} contract emit',
      },
      {
        kind: 'run-command',
        label: 'Or list existing migrations to reuse one of their hashes',
        command: '{bin} migration list',
      },
    ]);
  });

  it('errorRefNotResolvable', () => {
    const error = errorRefNotResolvable('staging');

    expect(error.nextActions).toEqual([
      {
        kind: 'run-command',
        label:
          'If a migration on disk ends at the contract that the ref "staging" should name, create the ref',
        command: '{bin} migration ref set staging <hash>',
      },
      {
        kind: 'user-choice',
        label: 'Or pass a hash that is already a node in the migration graph',
      },
      {
        kind: 'user-choice',
        label:
          'Or, on a database whose migration history does not need to be kept, bring the database and the ref "staging" to the emitted contract with `{bin} db update --advance-ref staging`, and the --db and --config that you gave, if any; this changes the database and writes no migration',
      },
    ]);
  });

  it('errorHashNotInGraph', () => {
    const error = errorHashNotInGraph('abc123', emptyGraph);

    expect(error.nextActions).toEqual([
      {
        kind: 'user-choice',
        label:
          'Pass a hash that is the from-or-to of an on-disk migration bundle, or use --from with a graph-node hash',
        reason: 'Graph nodes: (none).',
      },
      {
        kind: 'user-choice',
        label: 'Or introduce "abc123" by planning a migration that ends at it',
      },
    ]);
  });

  it('errorContractSnapshotMissing', () => {
    const error = errorContractSnapshotMissing('abc123', 'migrations/snapshots/abc123.json');

    expect(error.nextActions).toEqual([
      {
        kind: 'run-command',
        label:
          'For an app-space migration planned to the emitted contract, re-emit the contract snapshot: emit that contract again, then run this command, the `migration plan` that wrote the migration ending at abc123, with its `--from` and no `--to`, then delete the new migration directory it writes, which repeats the existing migration; the snapshot stays. A plan with `--to` reads the snapshot, so it cannot re-emit it',
        command: '{bin} migration plan --from <contract>',
      },
      {
        kind: 'run-command',
        label:
          "For an extension's snapshot in an application, run this command without `--output-path`, which writes the head snapshot of each installed extension again",
        command: '{bin} contract emit',
      },
      {
        kind: 'user-choice',
        label:
          "For an extension's snapshot in an extension package, re-run its contract-space build",
      },
      {
        kind: 'user-choice',
        label:
          'Or restore migrations/snapshots/ from version control; a snapshot of an earlier version of an extension can only be restored from version control',
      },
    ]);
  });
});

describe('refs.ts — converted raise sites carry typed nextActions', () => {
  let refsDir: string;

  beforeEach(async () => {
    refsDir = await mkdtemp(join(tmpdir(), 'refs-next-actions-'));
  });

  afterEach(async () => {
    await rm(refsDir, { recursive: true, force: true });
  });

  it('readRef on a missing ref file', async () => {
    await expect(readRef(refsDir, 'staging')).rejects.toMatchObject({
      code: 'MIGRATION.UNKNOWN_REF',
      nextActions: [
        {
          kind: 'run-command',
          label: 'Create the ref "staging"',
          command: '{bin} migration ref set staging <hash>',
        },
      ],
    });
  });

  it('deleteRef on a missing ref file', async () => {
    await expect(deleteRef(refsDir, 'staging')).rejects.toMatchObject({
      code: 'MIGRATION.UNKNOWN_REF',
      nextActions: [
        {
          kind: 'run-command',
          label: 'List the available refs',
          command: '{bin} migration ref list',
        },
      ],
    });
  });

  it('resolveRef on a name absent from the loaded refs, listing what is available', () => {
    let thrown: MigrationToolsError | undefined;
    try {
      resolveRef({ production: { hash: 'a'.repeat(64), invariants: [] } }, 'staging');
    } catch (error) {
      thrown = error as MigrationToolsError;
    }

    expect(thrown?.code).toBe('MIGRATION.UNKNOWN_REF');
    expect(thrown?.why).toBe('No ref named "staging" exists. Available refs: production.');
    expect(thrown?.nextActions).toEqual([
      {
        kind: 'run-command',
        label: 'Create the ref "staging"',
        command: '{bin} migration ref set staging <hash>',
        reason: 'Available refs: production.',
      },
    ]);
  });
});
