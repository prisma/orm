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
  // Two versions with equal lists, as PostgreSQL's are today, and a newer one that adds a capability.
  const equalRows = {
    15: ['db.returning'],
    16: ['db.returning'],
    17: ['db.lateral', 'db.returning'],
  } as const satisfies CapabilitiesByVersion;
  const onePerRow = [
    { name: 'postgres15', keys: ['db.returning'] },
    { name: 'postgres16', keys: ['db.returning'] },
    { name: 'postgres17', keys: ['db.lateral', 'db.returning'] },
    { name: 'postgresDriver', keys: ['conn.interactiveTransactions'] },
  ];

  function listsOn(versionText: string | undefined, supplied = onePerRow) {
    return capabilityListsFor({
      table: equalRows,
      databaseVersion: versionText === undefined ? undefined : parseDatabaseVersion(versionText),
      supplied,
    });
  }

  it.each([
    ['15.4', ['postgres15', 'postgresDriver']],
    ['16.2', ['postgres16', 'postgresDriver']],
    ['17.0', ['postgres17', 'postgresDriver']],
    ['18.1', ['postgres17', 'postgresDriver']],
    [undefined, ['postgres15', 'postgresDriver']],
  ])(
    "names the list of the server's own version for %s, even where lists are equal",
    (version, lists) => {
      expect(listsOn(version)).toEqual(lists);
    },
  );

  it('names the last equal list when the lists are not one per row', () => {
    expect(
      listsOn('15.4', [
        { name: 'returningA', keys: ['db.returning'] },
        { name: 'returningB', keys: ['db.returning'] },
        { name: 'driver', keys: ['conn.interactiveTransactions'] },
      ]),
    ).toEqual(['returningB', 'driver']);
  });

  it('names no list when no supplied list equals what the database provides', () => {
    expect({
      different: listsOn('15.4', [{ name: 'other', keys: ['db.lateral'] }]),
      none: listsOn('15.4', []),
    }).toEqual({ different: undefined, none: undefined });
  });

  it('never names a list that mixes database and connection capabilities', () => {
    expect(
      listsOn('15.4', [
        { name: 'mixed', keys: ['db.returning', 'conn.interactiveTransactions'] },
        { name: 'database', keys: ['db.returning'] },
      ]),
    ).toEqual(['database']);
  });
});
