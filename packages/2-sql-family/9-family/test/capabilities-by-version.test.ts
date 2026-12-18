import type { CapabilitiesByVersion } from '@internal/sql-contract/capability-providers';
import { describe, expect, it } from 'vitest';
import {
  capabilityListsFor,
  databaseCapabilitiesProvidedByVersion,
  parseDatabaseVersion,
} from '../src/core/capabilities-by-version';

const table = {
  '8.4': ['db.defaultInInsert'],
  '9.1': ['db.defaultInInsert', 'db.returning'],
  '9.3': ['db.defaultInInsert', 'db.lateral', 'db.returning'],
} as const satisfies CapabilitiesByVersion;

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

describe('capabilityListsFor', () => {
  const supplied = [
    { name: 'mysql8_4', keys: ['db.defaultInInsert', 'db.returning'] },
    { name: 'mysql9_1', keys: ['db.returning', 'db.defaultInInsert'] },
    { name: 'mysql9_3', keys: ['db.defaultInInsert', 'db.lateral', 'db.returning'] },
    { name: 'mysqlDriver', keys: ['conn.interactiveTransactions'] },
  ];

  it('names the database list equal to what the database provides, then the connection list', () => {
    expect(
      capabilityListsFor({
        provided: ['db.defaultInInsert', 'db.lateral', 'db.returning'],
        supplied,
      }),
    ).toEqual(['mysql9_3', 'mysqlDriver']);
  });

  it('names the first of several lists with the same keys', () => {
    expect(
      capabilityListsFor({ provided: ['db.returning', 'db.defaultInInsert'], supplied }),
    ).toEqual(['mysql8_4', 'mysqlDriver']);
  });

  it('names no list when no supplied list equals what the database provides', () => {
    expect({
      different: capabilityListsFor({ provided: ['db.returning'], supplied }),
      none: capabilityListsFor({ provided: ['db.returning'], supplied: [] }),
    }).toEqual({ different: undefined, none: undefined });
  });

  it('never names a list that mixes database and connection capabilities', () => {
    expect(
      capabilityListsFor({
        provided: ['db.returning'],
        supplied: [
          { name: 'mixed', keys: ['db.returning', 'conn.interactiveTransactions'] },
          { name: 'database', keys: ['db.returning'] },
        ],
      }),
    ).toEqual(['database']);
  });
});
