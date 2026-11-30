import { describe, expect, it } from 'vitest';
import {
  contractUnreadableFinding,
  missingInvariantsFinding,
  signatureNotInHistoryFinding,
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
    const finding = signatureNotInHistoryFinding('app', ['reconcile'], noConnection);
    expect({
      hints: 'hints' in finding.document ? finding.document.hints : undefined,
      commands: finding.diagnostic.nextActions?.map((action) =>
        action.kind === 'run-command' ? action.command : action.label,
      ),
    }).toEqual({
      hints: [
        "Run '{bin} db sign --db <url>' to overwrite the contract signature if the database already matches the contract",
        "Run '{bin} db update --db <url>' to push the current contract to the database",
      ],
      commands: ['{bin} db sign --db <url>', '{bin} db update --db <url>'],
    });
  });

  it('names the database in the db migrate that provides missing invariants when db.connection in the config has no value', () => {
    expect(
      missingInvariantsFinding({
        missing: ['backfill'],
        refName: undefined,
        invocation: noConnection,
      }).diagnostic.nextActions,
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
        .diagnostic.nextActions,
    ).toEqual([
      {
        kind: 'run-command',
        label: 'Regenerate the contract',
        command: '{bin} contract emit --config app/prisma.config.ts',
      },
    ]);
  });
});
