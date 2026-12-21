import { EMPTY_CONTRACT_HASH } from '@internal/migration-tools/constants';
import { describe, expect, it } from 'vitest';
import {
  contractUnreadableFinding,
  missingInvariantsFinding,
  signatureNotInGraphFinding,
} from '../../src/orm/migration/status-findings';
import type { CliInvocation } from '../../src/utils/printed-command';
import { buildGraph, entry } from '../utils/graph-helpers';

const noConnection: CliInvocation = {
  cwd: '/work',
  configPath: undefined,
  dbGiven: false,
  configLacksConnection: true,
};

describe('migration status findings', () => {
  it('names the database in the db update it advises for a signature off the graph when db.connection in the config has no value', () => {
    const target = 'b'.repeat(64);
    const finding = signatureNotInGraphFinding({
      spaceId: 'app',
      owner: { kind: 'application', emittedContractHash: target },
      signatureHash: 'd'.repeat(64),
      targetHash: target,
      graph: buildGraph([entry(EMPTY_CONTRACT_HASH, target, '20261001T0000_initial')]),
      migrationsDir: '/work/migrations',
      ledger: [],
      invocation: noConnection,
      change: ['reconcile'],
      targetRefName: undefined,
    });
    expect(
      finding.nextActions.map((action) =>
        action.kind === 'run-command' ? action.command : action.label,
      ),
    ).toEqual([
      `{bin} db update --to ${target} --dry-run --db <url>`,
      `{bin} db update --to ${target} --db <url>`,
    ]);
  });

  it('names the database in the db migrate that provides missing invariants when db.connection in the config has no value', () => {
    expect(
      missingInvariantsFinding({
        required: ['backfill'],
        refName: undefined,
        invocation: noConnection,
      }).nextActions,
    ).toEqual([
      {
        kind: 'run-command',
        label: 'Apply the migrations that provide them',
        command: '{bin} db migrate --db <url>',
      },
    ]);
  });

  it('names the ref in the db migrate that provides missing invariants', () => {
    expect(
      missingInvariantsFinding({
        required: ['backfill'],
        refName: 'production',
        invocation: { ...noConnection, configLacksConnection: false },
      }).nextActions,
    ).toEqual([
      {
        kind: 'run-command',
        label: 'Apply the migrations that provide them',
        command: '{bin} db migrate --to production',
      },
    ]);
  });

  it('repeats --config in the contract emit it advises for an unreadable contract', () => {
    expect(
      contractUnreadableFinding('bad json', { ...noConnection, configPath: 'app/prisma.config.ts' })
        .nextActions,
    ).toEqual([
      {
        kind: 'run-command',
        label: 'Regenerate the contract',
        command: '{bin} contract emit --config app/prisma.config.ts',
      },
    ]);
  });
});
