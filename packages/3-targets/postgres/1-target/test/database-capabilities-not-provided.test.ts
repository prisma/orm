import type { CapabilitiesByVersion } from '@internal/sql-contract/capability-providers';
import { describe, expect, it } from 'vitest';
import {
  postgresDatabaseCapabilitiesNotProvided,
  postgresDatabaseCapabilitiesProvided,
} from '../src/core/database-capabilities-not-provided';
import { postgresCapabilitiesByVersion } from '../src/core/server-version';

// Every row of the shipped table is the same, since no PostgreSQL feature Prisma supports needs a version above 15. This table has rows that differ.
const table = {
  15: ['db.returning'],
  16: ['db.jsonTable', 'db.returning'],
  17: ['db.jsonTable', 'db.mergeReturning', 'db.returning'],
} as const satisfies CapabilitiesByVersion;

const forVersion17 = [
  'conn.interactiveTransactions',
  'db.jsonTable',
  'db.mergeReturning',
  'db.returning',
];

function notProvidedOn(
  serverVersionNumber: number | undefined,
  required: readonly string[] = forVersion17,
) {
  return postgresDatabaseCapabilitiesNotProvided({ required, table, serverVersionNumber });
}

describe('what a PostgreSQL database does not provide of what a contract requires', () => {
  it('is nothing on a server whose row has every database capability the contract requires', () => {
    expect(notProvidedOn(170002)).toBeUndefined();
  });

  it('is nothing on a server newer than the last row, which is read as the last row', () => {
    expect(notProvidedOn(180001)).toBeUndefined();
  });

  it("is the capabilities a server's row lacks, each with the first version that provides it", () => {
    expect(notProvidedOn(150004)).toEqual({
      database: 'PostgreSQL',
      findings: [
        {
          kind: 'missing-capabilities',
          databaseVersion: '15.4',
          capabilities: [
            { capability: 'db.jsonTable', firstVersion: 16 },
            { capability: 'db.mergeReturning', firstVersion: 17 },
          ],
        },
      ],
    });
  });

  it('orders the missing capabilities by the first version that provides them', () => {
    expect(
      notProvidedOn(150004, ['db.mergeReturning', 'db.returning', 'db.jsonTable'])?.findings[0],
    ).toMatchObject({
      capabilities: [
        { capability: 'db.jsonTable', firstVersion: 16 },
        { capability: 'db.mergeReturning', firstVersion: 17 },
      ],
    });
  });

  it('skips the connection’s capabilities, which the client checks', () => {
    expect(notProvidedOn(160004, ['conn.interactiveTransactions', 'db.returning'])).toBeUndefined();
  });

  it('reports the database capabilities no row provides as unrecognized', () => {
    expect(notProvidedOn(170002, ['db.returning', 'db.someNewThing', 'db.retuning'])).toEqual({
      database: 'PostgreSQL',
      findings: [
        { kind: 'unrecognized-capabilities', capabilities: ['db.someNewThing', 'db.retuning'] },
      ],
    });
  });

  it('reports the capabilities a later row provides, and then those no row provides', () => {
    expect(notProvidedOn(160004, ['db.returning', 'db.someNewThing', 'db.mergeReturning'])).toEqual(
      {
        database: 'PostgreSQL',
        findings: [
          {
            kind: 'missing-capabilities',
            databaseVersion: '16.4',
            capabilities: [{ capability: 'db.mergeReturning', firstVersion: 17 }],
          },
          { kind: 'unrecognized-capabilities', capabilities: ['db.someNewThing'] },
        ],
      },
    );
  });

  it('reports the capabilities no row provides on a server older than the first row', () => {
    expect(notProvidedOn(140010, ['db.someNewThing'])).toEqual({
      database: 'PostgreSQL',
      findings: [
        { kind: 'older-than-supported', databaseVersion: '14.10', oldestSupported: 15 },
        { kind: 'unrecognized-capabilities', capabilities: ['db.someNewThing'] },
      ],
    });
  });

  it('reports the capabilities no row provides beside a version that could not be read, since they do not depend on the version', () => {
    expect(notProvidedOn(undefined, ['db.someNewThing'])).toEqual({
      database: 'PostgreSQL',
      findings: [
        { kind: 'version-not-read', versionQuery: 'SHOW server_version_num' },
        { kind: 'unrecognized-capabilities', capabilities: ['db.someNewThing'] },
      ],
    });
  });

  it("is a server older than the table's first version, whatever the contract requires", () => {
    expect(notProvidedOn(140010, ['conn.interactiveTransactions'])).toEqual({
      database: 'PostgreSQL',
      findings: [{ kind: 'older-than-supported', databaseVersion: '14.10', oldestSupported: 15 }],
    });
  });

  it('writes a version before PostgreSQL 10 with its two-part major version', () => {
    expect(notProvidedOn(90624)?.findings[0]).toEqual({
      kind: 'older-than-supported',
      databaseVersion: '9.6',
      oldestSupported: 15,
    });
  });

  it('counts a key no row lists, such as one named like an inherited property, as provided by no row, and skips a key not of the database', () => {
    expect(notProvidedOn(160004, ['db.returning', 'db.constructor', 'constructor.name'])).toEqual({
      database: 'PostgreSQL',
      findings: [{ kind: 'unrecognized-capabilities', capabilities: ['db.constructor'] }],
    });
  });

  it('names the row before the server for a server whose major version has no row', () => {
    const tableWithAGap = {
      15: ['db.returning'],
      17: ['db.mergeReturning', 'db.returning'],
    } as const satisfies CapabilitiesByVersion;

    expect(
      postgresDatabaseCapabilitiesNotProvided({
        required: ['db.returning', 'db.mergeReturning'],
        table: tableWithAGap,
        serverVersionNumber: 160004,
      }),
    ).toEqual({
      database: 'PostgreSQL',
      findings: [
        {
          kind: 'missing-capabilities',
          databaseVersion: '16.4',
          capabilities: [{ capability: 'db.mergeReturning', firstVersion: 17 }],
        },
      ],
    });
  });

  it('is a version that could not be read, with the statement that reports it', () => {
    expect(notProvidedOn(undefined)).toEqual({
      database: 'PostgreSQL',
      findings: [{ kind: 'version-not-read', versionQuery: 'SHOW server_version_num' }],
    });
  });

  it('does not check the connection’s capabilities, which the client checks', () => {
    expect(
      postgresDatabaseCapabilitiesNotProvided({
        required: [...postgresCapabilitiesByVersion[15], 'conn.interactiveTransactions'],
        table: postgresCapabilitiesByVersion,
        serverVersionNumber: 150000,
      }),
    ).toBeUndefined();
  });
});

/** The pairs of a version and the one before it whose keys the later version does not keep. */
function versionsDroppingAKey(capabilitiesByVersion: CapabilitiesByVersion) {
  const versions = Object.keys(capabilitiesByVersion).map(Number);
  const keysOf = (version: number) => capabilitiesByVersion[version] ?? [];
  return versions.slice(1).flatMap((version, index) => {
    const previous = versions[index] ?? version;
    const dropped = keysOf(previous).filter((key) => !keysOf(version).includes(key));
    return dropped.length === 0 ? [] : [{ version, previous, dropped }];
  });
}

describe("PostgreSQL's table of versions", () => {
  it('gives each version every key of the version before it, which "first available in PostgreSQL N" depends on: a version that drops a key needs its own wording', () => {
    expect(versionsDroppingAKey(postgresCapabilitiesByVersion)).toEqual([]);
  });

  it('names every capability as the database’s', () => {
    for (const row of Object.values(postgresCapabilitiesByVersion)) {
      expect(row.every((key) => key.startsWith('db.'))).toBe(true);
    }
  });

  it('counts a key a later version leaves out as dropped', () => {
    expect(
      versionsDroppingAKey({
        15: ['db.returning'],
        16: ['db.mergeReturning', 'db.returning'],
        17: ['db.mergeReturning'],
      }),
    ).toEqual([{ version: 17, previous: 16, dropped: ['db.returning'] }]);
  });
});

describe('what a PostgreSQL database provides', () => {
  function providedOn(serverVersionNumber: number | undefined) {
    return postgresDatabaseCapabilitiesProvided({ table, serverVersionNumber });
  }

  it("is its own version's row, so a contract inferred from it can be signed against it", () => {
    expect(providedOn(160004)).toEqual(['db.jsonTable', 'db.returning']);
    expect(
      postgresDatabaseCapabilitiesNotProvided({
        required: providedOn(160004),
        table,
        serverVersionNumber: 160004,
      }),
    ).toBeUndefined();
  });

  it('is the last row on a server newer than every row', () => {
    expect(providedOn(180001)).toEqual(['db.jsonTable', 'db.mergeReturning', 'db.returning']);
  });

  it('is the oldest row when the version could not be read', () => {
    expect(providedOn(undefined)).toEqual(['db.returning']);
  });
});
