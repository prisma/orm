import { describe, expect, it } from 'vitest';
import { postgresDatabaseCapabilitiesNotProvided } from '../src/core/database-capabilities-not-provided';
import {
  type CapabilitiesByVersion,
  postgresCapabilitiesByVersion,
} from '../src/core/server-version';

// Every row of the shipped table is the same, since no PostgreSQL feature Prisma supports needs a version above 15. This table has rows that differ.
const table = {
  15: { db: { returning: true } },
  16: { db: { returning: true, jsonTable: true } },
  17: { db: { returning: true, jsonTable: true, mergeReturning: true } },
} as const;

const forVersion17 = {
  db: { returning: true, jsonTable: true, mergeReturning: true },
  conn: { interactiveTransactions: true },
};

function notProvidedOn(
  serverVersionNumber: number | undefined,
  capabilities: Record<string, Record<string, boolean>> = forVersion17,
) {
  return postgresDatabaseCapabilitiesNotProvided({ capabilities, table, serverVersionNumber });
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
      notProvidedOn(150004, { db: { mergeReturning: true, returning: true, jsonTable: true } })
        ?.findings[0],
    ).toMatchObject({
      capabilities: [
        { capability: 'db.jsonTable', firstVersion: 16 },
        { capability: 'db.mergeReturning', firstVersion: 17 },
      ],
    });
  });

  it('skips the connection’s capabilities, which the client checks', () => {
    expect(
      notProvidedOn(160004, {
        db: { returning: true },
        conn: { interactiveTransactions: true },
      }),
    ).toBeUndefined();
  });

  it('reports the database capabilities no row provides as unrecognized', () => {
    expect(
      notProvidedOn(170002, { db: { returning: true, someNewThing: true, retuning: true } }),
    ).toEqual({
      database: 'PostgreSQL',
      findings: [
        { kind: 'unrecognized-capabilities', capabilities: ['db.someNewThing', 'db.retuning'] },
      ],
    });
  });

  it('reports the capabilities a later row provides, and then those no row provides', () => {
    expect(
      notProvidedOn(160004, { db: { returning: true, someNewThing: true, mergeReturning: true } }),
    ).toEqual({
      database: 'PostgreSQL',
      findings: [
        {
          kind: 'missing-capabilities',
          databaseVersion: '16.4',
          capabilities: [{ capability: 'db.mergeReturning', firstVersion: 17 }],
        },
        { kind: 'unrecognized-capabilities', capabilities: ['db.someNewThing'] },
      ],
    });
  });

  it('reports the capabilities no row provides on a server older than the first row', () => {
    expect(notProvidedOn(140010, { db: { someNewThing: true } })).toEqual({
      database: 'PostgreSQL',
      findings: [
        { kind: 'older-than-supported', databaseVersion: '14.10', oldestSupported: 15 },
        { kind: 'unrecognized-capabilities', capabilities: ['db.someNewThing'] },
      ],
    });
  });

  it('reports the capabilities no row provides beside a version that could not be read, since they do not depend on the version', () => {
    expect(notProvidedOn(undefined, { db: { someNewThing: true } })).toEqual({
      database: 'PostgreSQL',
      findings: [
        { kind: 'version-not-read', versionQuery: 'SHOW server_version_num' },
        { kind: 'unrecognized-capabilities', capabilities: ['db.someNewThing'] },
      ],
    });
  });

  it('skips the capabilities the contract turns off', () => {
    expect(
      notProvidedOn(150004, { db: { returning: true, mergeReturning: false, unknown: false } }),
    ).toBeUndefined();
  });

  it("is a server older than the table's first version, whatever the contract requires", () => {
    expect(notProvidedOn(140010, { conn: { interactiveTransactions: true } })).toEqual({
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

  it('counts a flag the table holds only by inheritance, such as constructor, as provided by no row, and skips a namespace other than db', () => {
    expect(
      notProvidedOn(160004, {
        db: { returning: true, constructor: true },
        constructor: { name: true },
      }),
    ).toEqual({
      database: 'PostgreSQL',
      findings: [{ kind: 'unrecognized-capabilities', capabilities: ['db.constructor'] }],
    });
  });

  it('names the row before the server for a server whose major version has no row', () => {
    const tableWithAGap = {
      15: { db: { returning: true } },
      17: { db: { returning: true, mergeReturning: true } },
    } as const;

    expect(
      postgresDatabaseCapabilitiesNotProvided({
        capabilities: { db: { returning: true, mergeReturning: true } },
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
        capabilities: {
          ...postgresCapabilitiesByVersion[15],
          conn: { interactiveTransactions: true },
        },
        table: postgresCapabilitiesByVersion,
        serverVersionNumber: 150000,
      }),
    ).toBeUndefined();
  });
});

/** The flags the table names that no row turns on. */
function flagsOnInNoRow(capabilitiesByVersion: CapabilitiesByVersion): readonly string[] {
  const rows = Object.values(capabilitiesByVersion);
  const named = new Set(
    rows.flatMap((row) =>
      Object.entries(row).flatMap(([namespace, flags]) =>
        Object.keys(flags).map((flag) => `${namespace}.${flag}`),
      ),
    ),
  );
  const on = new Set(
    rows.flatMap((row) =>
      Object.entries(row).flatMap(([namespace, flags]) =>
        Object.entries(flags).flatMap(([flag, value]) => (value ? [`${namespace}.${flag}`] : [])),
      ),
    ),
  );
  return [...named].filter((flag) => !on.has(flag));
}

/** The pairs of a version and the one before it whose flags that are on the later version does not keep on. */
function versionsDroppingAFlag(capabilitiesByVersion: CapabilitiesByVersion) {
  const versions = Object.keys(capabilitiesByVersion).map(Number);
  const flagsOn = (version: number) =>
    Object.entries(capabilitiesByVersion[version] ?? {}).flatMap(([namespace, flags]) =>
      Object.entries(flags).flatMap(([flag, on]) => (on ? [`${namespace}.${flag}`] : [])),
    );
  return versions.slice(1).flatMap((version, index) => {
    const previous = versions[index] ?? version;
    const dropped = flagsOn(previous).filter((flag) => !flagsOn(version).includes(flag));
    return dropped.length === 0 ? [] : [{ version, previous, dropped }];
  });
}

describe("PostgreSQL's table of versions", () => {
  it('gives each version every flag that is on in the version before it, which "first available in PostgreSQL N" depends on: a version that drops a flag needs its own wording', () => {
    expect(versionsDroppingAFlag(postgresCapabilitiesByVersion)).toEqual([]);
  });

  it('names every capability as the database’s', () => {
    for (const row of Object.values(postgresCapabilitiesByVersion)) {
      expect(Object.keys(row)).toEqual(['db']);
    }
  });

  it('turns on every flag it names in some row: signing reports a required flag on in no row as unrecognized, so a flag the table names but never turns on is a mistake in the table', () => {
    expect(flagsOnInNoRow(postgresCapabilitiesByVersion)).toEqual([]);
    expect(
      flagsOnInNoRow({
        15: { db: { returning: true, never: false } },
        16: { db: { never: false } },
      }),
    ).toEqual(['db.never']);
  });

  it('counts a flag written off and then turned on as gained, and one turned off as dropped', () => {
    expect(
      versionsDroppingAFlag({
        15: { db: { returning: true, mergeReturning: false } },
        16: { db: { returning: true, mergeReturning: true } },
        17: { db: { returning: false, mergeReturning: true } },
      }),
    ).toEqual([{ version: 17, previous: 16, dropped: ['db.returning'] }]);
  });
});
