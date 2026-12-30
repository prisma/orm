import { describe, expect, it } from 'vitest';
import { sqliteDatabaseCapabilitiesNotProvided } from '../src/core/migrations/database-capabilities';
import { sqliteCapabilitiesByVersion } from '../src/exports/server-version';

const sqlite3_39 = sqliteCapabilitiesByVersion['3.39'];

function notProvided(versionText: string) {
  return sqliteDatabaseCapabilitiesNotProvided({
    table: sqliteCapabilitiesByVersion,
    required: [...sqlite3_39],
    versionText,
  });
}

describe('a contract that requires the SQLite 3.39 list', () => {
  it('is provided by SQLite 3.39 and by any newer library', () => {
    expect([notProvided('3.39.0'), notProvided('3.53.4')]).toEqual([undefined, undefined]);
  });

  it('is refused by SQLite 3.38, naming FULL JOIN and RIGHT JOIN as first available in 3.39', () => {
    expect(notProvided('3.38.5')).toMatchObject({
      findings: [
        {
          kind: 'missing-capabilities',
          capabilities: [
            { capability: 'db.fullJoin', firstVersion: '3.39' },
            { capability: 'db.rightJoin', firstVersion: '3.39' },
          ],
        },
      ],
    });
  });
});
