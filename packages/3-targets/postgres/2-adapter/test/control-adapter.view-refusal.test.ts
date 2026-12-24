import type { SqlControlDriverInstance } from '@internal/sql-contract/types';
import { createPostgresBuiltinCodecLookup } from '@internal/target-postgres/codec-registry';
import { createPostgresBuiltinDataTypeLookup } from '@internal/target-postgres/test';
import { describe, expect, it } from 'vitest';
import { createTestPostgresControlAdapter } from './helpers/test-control-adapter';

/** A driver that records every statement it is sent. */
function recordingDriver() {
  const sent: string[] = [];
  const driver: SqlControlDriverInstance<'postgres'> = {
    familyId: 'sql',
    targetId: 'postgres',
    query: async (sql: string) => {
      sent.push(sql);
      return { rows: [] };
    },
    close: async () => {},
  };
  return { driver, sent };
}

describe('reading a database for a contract with a view', () => {
  it('is refused before anything is sent to the database, in whichever namespace the view is', async () => {
    const { driver, sent } = recordingDriver();
    const adapter = createTestPostgresControlAdapter(
      createPostgresBuiltinCodecLookup(),
      createPostgresBuiltinDataTypeLookup(),
    );
    const mergedNamespaces = {
      storage: {
        namespaces: {
          public: { id: 'public', entries: { table: {} } },
          audit: { id: 'audit', entries: { view: { events: {} } } },
        },
      },
    };

    await expect(adapter.introspect(driver, mergedNamespaces)).rejects.toEqual(
      expect.objectContaining({
        code: 'CONTRACT.ARGUMENT_INVALID',
        message: expect.stringContaining('the contract declares view "audit.events"'),
        meta: { view: 'events', namespaceId: 'audit' },
      }),
    );
    expect(sent).toEqual([]);
  });
});
