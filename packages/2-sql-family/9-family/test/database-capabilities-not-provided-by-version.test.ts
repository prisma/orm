import type { CapabilitiesByVersion } from '@internal/sql-contract/capability-providers';
import { describe, expect, it } from 'vitest';
import {
  databaseCapabilitiesNotProvidedByVersion,
  databaseCapabilitiesProvidedByVersion,
  parseDatabaseVersion,
} from '../src/core/diff/database-capabilities-not-provided';

const table = {
  '8.4': ['db.defaultInInsert'],
  '9.1': ['db.defaultInInsert', 'db.returning'],
  '9.3': ['db.defaultInInsert', 'db.lateral', 'db.returning'],
} as const satisfies CapabilitiesByVersion;

function notProvided(required: readonly string[], versionText: string | undefined) {
  return databaseCapabilitiesNotProvidedByVersion({
    database: 'MySQL',
    table,
    required,
    databaseVersion: versionText === undefined ? undefined : parseDatabaseVersion(versionText),
    versionQuery: 'SELECT VERSION()',
  });
}

describe('parseDatabaseVersion', () => {
  it.each([
    ['8.4.3-log', [8, 4, 3], '8.4.3'],
    ['10.11.6-MariaDB-1:10.11.6+maria~ubu2204', [10, 11, 6], '10.11.6'],
    ['3.53.4', [3, 53, 4], '3.53.4'],
    ['8.4', [8, 4], '8.4'],
    ['15', [15], '15'],
  ])('reads %s', (text, version, label) => {
    expect(parseDatabaseVersion(text)).toEqual({ version, label });
  });

  it('reads no version from text that does not start with one', () => {
    expect(parseDatabaseVersion('MySQL 8.4')).toBeUndefined();
  });
});

describe('databaseCapabilitiesNotProvidedByVersion', () => {
  it('finds nothing when the version provides every database capability, and ignores the connection’s', () => {
    expect(
      notProvided(['db.defaultInInsert', 'conn.interactiveTransactions'], '8.4.3'),
    ).toBeUndefined();
  });

  it('names the first version that provides each missing capability, oldest first, by its key as written', () => {
    expect(notProvided(['db.lateral', 'db.returning'], '8.4.3-log')).toEqual({
      database: 'MySQL',
      findings: [
        {
          kind: 'missing-capabilities',
          databaseVersion: '8.4.3',
          capabilities: [
            { capability: 'db.returning', firstVersion: '9.1' },
            { capability: 'db.lateral', firstVersion: '9.3' },
          ],
        },
      ],
    });
  });

  it('reads a version between two rows with the older row, comparing part by part', () => {
    expect(notProvided(['db.returning'], '9.2.10')).toBeUndefined();
    expect(notProvided(['db.lateral'], '9.2.10')).toMatchObject({
      findings: [{ kind: 'missing-capabilities', databaseVersion: '9.2.10' }],
    });
  });

  it('reads a version newer than every row with the newest row', () => {
    expect(notProvided(['db.lateral'], '12.0.1')).toBeUndefined();
  });

  it('refuses a version older than the oldest row, whatever the contract requires', () => {
    expect(notProvided([], '8.0.36')).toEqual({
      database: 'MySQL',
      findings: [
        { kind: 'older-than-supported', databaseVersion: '8.0.36', oldestSupported: '8.4' },
      ],
    });
  });

  it('names the capabilities no row provides', () => {
    expect(notProvided(['db.notAThing'], '9.3.0')).toEqual({
      database: 'MySQL',
      findings: [{ kind: 'unrecognized-capabilities', capabilities: ['db.notAThing'] }],
    });
  });

  it('says the version could not be read, naming the statement that reports it', () => {
    expect(notProvided(['db.returning'], undefined)).toEqual({
      database: 'MySQL',
      findings: [{ kind: 'version-not-read', versionQuery: 'SELECT VERSION()' }],
    });
  });

  it('labels a whole-number row as a number, and compares versions of different lengths', () => {
    const byMajor = {
      15: ['db.returning'],
      16: ['db.jsonTable', 'db.returning'],
    } as const satisfies CapabilitiesByVersion;
    const result = (versionText: string, required: readonly string[]) =>
      databaseCapabilitiesNotProvidedByVersion({
        database: 'PostgreSQL',
        table: byMajor,
        required,
        databaseVersion: parseDatabaseVersion(versionText),
        versionQuery: 'SHOW server_version_num',
      });
    expect({
      row15: result('15.4', ['db.jsonTable']),
      older: result('14.9', []),
    }).toEqual({
      row15: {
        database: 'PostgreSQL',
        findings: [
          {
            kind: 'missing-capabilities',
            databaseVersion: '15.4',
            capabilities: [{ capability: 'db.jsonTable', firstVersion: 16 }],
          },
        ],
      },
      older: {
        database: 'PostgreSQL',
        findings: [{ kind: 'older-than-supported', databaseVersion: '14.9', oldestSupported: 15 }],
      },
    });
  });
});

describe('databaseCapabilitiesProvidedByVersion', () => {
  function provided(versionText: string | undefined) {
    return databaseCapabilitiesProvidedByVersion({
      table,
      databaseVersion: versionText === undefined ? undefined : parseDatabaseVersion(versionText),
    });
  }

  it('is the newest row not newer than the database', () => {
    expect(provided('9.2.1')).toEqual(['db.defaultInInsert', 'db.returning']);
  });

  it('is the row of the version itself', () => {
    expect(provided('9.1')).toEqual(['db.defaultInInsert', 'db.returning']);
  });

  it('is the newest row for a database newer than every row', () => {
    expect(provided('11.0')).toEqual(['db.defaultInInsert', 'db.lateral', 'db.returning']);
  });

  it('is the oldest row for a database older than every row, or of a version not read', () => {
    expect({ older: provided('8.0.36'), unread: provided(undefined) }).toEqual({
      older: ['db.defaultInInsert'],
      unread: ['db.defaultInInsert'],
    });
  });
});
