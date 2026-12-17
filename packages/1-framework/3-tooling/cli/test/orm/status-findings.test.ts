import { describe, expect, it } from 'vitest';
import {
  contractUnreadableFinding,
  missingInvariantsFinding,
  signatureNotInGraphFinding,
} from '../../src/orm/migration/status-findings';
import type { CliInvocation } from '../../src/utils/printed-command';

const noConnection: CliInvocation = {
  cwd: '/work',
  configPath: undefined,
  dbGiven: false,
  configLacksConnection: true,
};

describe('migration status findings', () => {
  it('names the database in db sign and db update for a signature off the graph when db.connection in the config has no value', () => {
    const finding = signatureNotInGraphFinding('app', ['reconcile'], noConnection, undefined);
    expect(
      finding.nextActions.map((action) =>
        action.kind === 'run-command' ? action.command : action.label,
      ),
    ).toEqual(['{bin} db sign --db <url>', '{bin} db update --db <url>']);
  });

  it('gives the cause and the signing advice db migrate gives when the ledger shows an earlier release', () => {
    const earlierRelease = {
      cause: 'Every migration its ledger records is still on disk under the same name.',
      fix: 'Sign it as the upgrade instructions say.',
      nextActions: [
        { kind: 'user-choice', label: 'Sign it as the upgrade instructions say.' },
      ] as const,
    };

    expect(
      signatureNotInGraphFinding('pgvector', ['migrate'], noConnection, earlierRelease),
    ).toMatchObject({
      code: 'MIGRATION.SIGNATURE_NOT_IN_GRAPH',
      summary:
        'The database was migrated by an earlier release that gave its contracts other hashes (contract signature for space "pgvector" does not match any migration)',
      why: "The database's contract signature names no contract in the on-disk migration graph. Every migration its ledger records is still on disk under the same name.",
      nextActions: [{ kind: 'user-choice', label: 'Sign it as the upgrade instructions say.' }],
    });
  });

  it('names the database in the db migrate that provides missing invariants when db.connection in the config has no value', () => {
    expect(
      missingInvariantsFinding({
        missing: ['backfill'],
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
