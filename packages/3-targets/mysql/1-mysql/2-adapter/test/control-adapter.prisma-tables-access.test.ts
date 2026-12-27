import { describe, expect, it } from 'vitest';
import {
  catalogDriver,
  createAdapter,
  ER_NO_SUCH_TABLE,
  ER_TABLEACCESS_DENIED_ERROR,
  PRISMAS_SIGNATURE_COLUMNS,
  probedTable,
  recordingDriver,
  serverError,
  signatureColumnsAnswer,
  signatureRow,
} from './helpers';

/** A database a release candidate left, read by a role that may read its `_prisma_marker` alone, to which the server answers `signaturesErrno` for `prisma_signatures`. */
function releaseCandidateMarkerOnly(signaturesErrno: number) {
  return recordingDriver((sql, params) => {
    const probed = probedTable(sql);
    if (probed === 'prisma_signatures') {
      throw serverError(
        signaturesErrno,
        `SELECT command denied to user 'app'@'%' for table '${probed}'`,
      );
    }
    if (probed === '_prisma_ledger') {
      throw serverError(
        ER_TABLEACCESS_DENIED_ERROR,
        `SELECT command denied to user 'app'@'%' for table '${probed}'`,
      );
    }
    if (probed === '_prisma_marker') return [];
    if (probed !== undefined) {
      throw serverError(ER_NO_SUCH_TABLE, `Table 'db.${probed}' doesn't exist`);
    }
    return params[0] === '_prisma_marker' ? [{ TABLE_NAME: '_prisma_marker' }] : [];
  });
}

describe("MysqlControlAdapter's reads of the Prisma contract space's tables, beside those of its earlier contract, the release candidates', and under the role's grants", () => {
  it("reads the _prisma space's own row through the columns every release of Prisma 8 reads it through", async () => {
    const driver = recordingDriver((sql, params) => {
      if (sql.includes('information_schema.TABLES')) return [{ TABLE_NAME: 'prisma_signatures' }];
      if (sql.includes('information_schema.COLUMNS')) {
        return signatureColumnsAnswer(PRISMAS_SIGNATURE_COLUMNS, params);
      }
      return [{ space: '_prisma', core_hash: 'h', profile_hash: 'p', invariants: '[]' }];
    });
    expect(await createAdapter().readSignature(driver, '_prisma')).toMatchObject({
      storageHash: 'h',
      invariants: [],
    });
    expect(driver.statements.at(-1)).toBe(
      'SELECT `space`, `core_hash`, `profile_hash`, `invariants` FROM `prisma_signatures` WHERE `space` = ?',
    );
  });

  it.each([
    ['lacks a column every release reads it through', { space: 'varchar' }],
    [
      'has such a column with another data type, as the first migration also checks',
      { ...PRISMAS_SIGNATURE_COLUMNS, invariants: 'json' },
    ],
  ])(
    "reads no _prisma row from a prisma_signatures that %s, so the space's first migration runs and names the table",
    async (_name, columns) => {
      const driver = recordingDriver((sql, params) => {
        if (sql.includes('information_schema.TABLES')) return [{ TABLE_NAME: 'prisma_signatures' }];
        if (sql.includes('information_schema.COLUMNS'))
          return signatureColumnsAnswer(columns, params);
        return [{ space: '_prisma' }];
      });
      expect(await createAdapter().readSignature(driver, '_prisma')).toBeNull();
    },
  );

  it('says the space is behind when a release candidate of Prisma 8 left its tables, for every read but that of the _prisma space', async () => {
    const adapter = createAdapter();
    const driver = catalogDriver(['_prisma_marker', '_prisma_ledger'], []);
    const behind = { code: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND' };
    await expect(adapter.readSignature(driver, 'app')).rejects.toMatchObject(behind);
    await expect(adapter.readAllSignatures(driver)).rejects.toMatchObject(behind);
    await expect(adapter.readLedger(driver, 'app')).rejects.toMatchObject(behind);
    await expect(adapter.readDatabaseConfig(driver)).rejects.toMatchObject(behind);
    expect({
      signature: await adapter.readSignature(driver, '_prisma'),
      ledger: await adapter.readLedger(driver, '_prisma'),
    }).toEqual({ signature: null, ledger: [] });
  });

  it.each([['_prisma_marker'], ['_prisma_ledger']])(
    "says the space is behind while the release candidates' %s is left beside the tables of this release's contract, so a migration of the space that stopped part way is never read as finished",
    async (left) => {
      const adapter = createAdapter();
      const driver = catalogDriver(
        ['prisma_signatures', 'prisma_config', 'prisma_ledger', left],
        [{ ...signatureRow, policies: '{}' }],
      );
      const behind = { code: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND' };
      await expect(adapter.readSignature(driver, 'app')).rejects.toMatchObject(behind);
      await expect(adapter.readAllSignatures(driver)).rejects.toMatchObject(behind);
      await expect(adapter.readLedger(driver, 'app')).rejects.toMatchObject(behind);
      await expect(adapter.readDatabaseConfig(driver)).rejects.toMatchObject(behind);
    },
  );

  it('explains a behind database by the release candidate tables it found, reading them once', async () => {
    let markerAsked = 0;
    const driver = recordingDriver((sql, params) => {
      if (sql.includes('information_schema.TABLES') && params[0] === '_prisma_marker') {
        markerAsked += 1;
        return markerAsked === 1 ? [{ TABLE_NAME: '_prisma_marker' }] : [];
      }
      return [];
    });
    const error = await createAdapter()
      .readSignature(driver, 'app')
      .catch((thrown: unknown) => thrown);
    expect({ error, markerAsked }).toEqual({
      error: expect.objectContaining({
        code: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
        why: expect.stringMatching(/^The database still has the table `_prisma_marker`,/),
      }),
      markerAsked: 1,
    });
  });

  it.each([
    [
      "has the columns every release reads the _prisma row through, as after a run of the space's migration that stopped part way",
      '1',
    ],
    ['is a project table without them', '0'],
  ])(
    "says the space is behind, with only its id, when prisma_signatures beside the release candidates' _prisma_marker %s",
    async (_name, hasColumns) => {
      const driver = recordingDriver((sql, params) => {
        if (sql.includes('information_schema.TABLES')) {
          return ['_prisma_marker', 'prisma_signatures'].includes(String(params[0]))
            ? [{ TABLE_NAME: params[0] }]
            : [];
        }
        if (sql.includes('information_schema.COLUMNS')) return [{ result: hasColumns }];
        if (sql.includes('FROM `prisma_signatures`')) return [{ result: '0' }];
        return [];
      });
      const error = await createAdapter()
        .readSignature(driver, 'app')
        .catch((thrown: unknown) => thrown);
      expect(error).toMatchObject({
        code: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
        meta: { spaceId: '_prisma' },
      });
      expect(Object(error).meta).toEqual({ spaceId: '_prisma' });
    },
  );

  it('fails closed, naming prisma_config, when the role has no grant on prisma_config, which information_schema then hides', async () => {
    const driver = recordingDriver((sql) => {
      if (probedTable(sql) === 'prisma_config') {
        throw serverError(
          ER_TABLEACCESS_DENIED_ERROR,
          "SELECT command denied to user 'app'@'%' for table 'prisma_config'",
        );
      }
      return [];
    });
    await expect(createAdapter().readDatabaseConfig(driver)).rejects.toMatchObject({
      code: 'CONTRACT.DATABASE_POLICIES_READ_FAILED',
      why: expect.stringContaining('SELECT command denied'),
    });
  });

  it('fails, not reading an unsigned database, when the role has no grant on prisma_signatures', async () => {
    const driver = recordingDriver((sql) => {
      if (probedTable(sql) === 'prisma_signatures') {
        throw serverError(
          ER_TABLEACCESS_DENIED_ERROR,
          "SELECT command denied to user 'app'@'%' for table 'prisma_signatures'",
        );
      }
      return [];
    });
    const adapter = createAdapter();
    const failed = {
      code: 'CONTRACT.SIGNATURE_READ_FAILED',
      why: expect.stringContaining('SELECT command denied'),
    };
    await expect(adapter.readSignature(driver, 'app')).rejects.toMatchObject(failed);
    await expect(adapter.readAllSignatures(driver)).rejects.toMatchObject(failed);
  });

  it("says the space is behind when the role may read only the release candidates' _prisma_marker of the Prisma contract space's tables and the server says there is no prisma_signatures", async () => {
    const driver = releaseCandidateMarkerOnly(ER_NO_SUCH_TABLE);
    const adapter = createAdapter();
    const behind = {
      code: 'CONTRACT.PRISMA_CONTRACT_SPACE_BEHIND',
      why: 'The database still has the table `_prisma_marker`, where the release candidates of Prisma 8 kept them, and Prisma has not yet moved them to where this release keeps them, `prisma_signatures`, `prisma_config` and `prisma_ledger`. Until it has, this release cannot read which contract the database matches.',
    };
    await expect(adapter.readSignature(driver, 'app')).rejects.toMatchObject(behind);
    await expect(adapter.readAllSignatures(driver)).rejects.toMatchObject(behind);
    await expect(adapter.readLedger(driver, 'app')).rejects.toMatchObject(behind);
    await expect(adapter.readDatabaseConfig(driver)).rejects.toMatchObject(behind);
  });

  it("fails the read, as for any space, when the role may read the release candidates' _prisma_marker but the server refuses prisma_signatures", async () => {
    const driver = releaseCandidateMarkerOnly(ER_TABLEACCESS_DENIED_ERROR);
    const adapter = createAdapter();
    const failed = {
      code: 'CONTRACT.SIGNATURE_READ_FAILED',
      why: expect.stringContaining("for table 'prisma_signatures'"),
    };
    await expect(adapter.readSignature(driver, 'app')).rejects.toMatchObject(failed);
    await expect(adapter.readAllSignatures(driver)).rejects.toMatchObject(failed);
    await expect(adapter.readLedger(driver, 'app')).rejects.toMatchObject({
      ...failed,
      code: 'CONTRACT.LEDGER_READ_FAILED',
    });
    await expect(adapter.readDatabaseConfig(driver)).rejects.toMatchObject({
      code: 'CONTRACT.DATABASE_POLICIES_READ_FAILED',
      why: expect.stringContaining("for table 'prisma_signatures'"),
    });
  });

  it("reports a failed connection after its first statement, without asking about the release candidates' tables", async () => {
    const driver = recordingDriver(() => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:1');
    });
    await expect(createAdapter().readSignature(driver, 'app')).rejects.toMatchObject({
      code: 'CONTRACT.SIGNATURE_READ_FAILED',
      why: expect.stringContaining('ECONNREFUSED'),
    });
    expect(driver.statements).toEqual(['SELECT 1 FROM `prisma_signatures` LIMIT 0']);
  });

  it("reports a failed connection while it asks about the release candidates' _prisma_ledger, not that the tables are behind, though it saw _prisma_marker", async () => {
    const driver = recordingDriver((sql, params) => {
      const probed = probedTable(sql);
      if (probed === '_prisma_ledger')
        throw new Error('Connection lost: The server closed the connection.');
      if (probed === '_prisma_marker') return [];
      if (probed !== undefined) {
        throw serverError(ER_NO_SUCH_TABLE, `Table 'db.${probed}' doesn't exist`);
      }
      return params[0] === '_prisma_marker' ? [{ TABLE_NAME: '_prisma_marker' }] : [];
    });
    await expect(createAdapter().readSignature(driver, 'app')).rejects.toMatchObject({
      code: 'CONTRACT.SIGNATURE_READ_FAILED',
      why: expect.stringContaining('Connection lost'),
    });
  });

  it("fails closed when the role has no grant on the release candidates' _prisma_marker, which information_schema then hides", async () => {
    const driver = recordingDriver((sql) => {
      const probed = probedTable(sql);
      if (probed === '_prisma_marker') {
        throw serverError(
          ER_TABLEACCESS_DENIED_ERROR,
          "SELECT command denied to user 'app'@'%' for table '_prisma_marker'",
        );
      }
      if (probed !== undefined) {
        throw serverError(ER_NO_SUCH_TABLE, `Table 'db.${probed}' doesn't exist`);
      }
      return [];
    });
    const adapter = createAdapter();
    await expect(adapter.readSignature(driver, 'app')).rejects.toMatchObject({
      code: 'CONTRACT.SIGNATURE_READ_FAILED',
      why: expect.stringContaining('_prisma_marker'),
    });
    await expect(adapter.readDatabaseConfig(driver)).rejects.toMatchObject({
      code: 'CONTRACT.DATABASE_POLICIES_READ_FAILED',
      why: expect.stringContaining('_prisma_marker'),
    });
  });

  it("does not look at the release candidates' tables once the _prisma row is written, so a role need not read one a release candidate's tool created again", async () => {
    const asked: string[] = [];
    const driver = recordingDriver((sql, params) => {
      if ([sql, ...params.map(String)].some((text) => text.includes('_prisma_marker'))) {
        asked.push(sql);
      }
      if (probedTable(sql) !== undefined) return [];
      if (sql.includes('information_schema.TABLES')) return [{ TABLE_NAME: params[0] }];
      if (sql.includes('AS result')) return [{ result: '1' }];
      return [signatureRow];
    });
    const record = await createAdapter().readSignature(driver, 'app');
    expect({ storageHash: record?.storageHash, asked }).toEqual({
      storageHash: 'sha256:core',
      asked: [],
    });
  });

  it('fails, not reading an empty history, when the role has no grant on prisma_ledger', async () => {
    const driver = recordingDriver((sql) => {
      const probed = probedTable(sql);
      if (probed === 'prisma_ledger') {
        throw serverError(
          ER_TABLEACCESS_DENIED_ERROR,
          "SELECT command denied to user 'app'@'%' for table 'prisma_ledger'",
        );
      }
      if (probed !== undefined) return [];
      return [{ result: '1' }];
    });
    await expect(createAdapter().readLedger(driver, 'app')).rejects.toMatchObject({
      code: 'CONTRACT.LEDGER_READ_FAILED',
      message: 'Could not read the ledger of applied migrations',
      why: expect.stringMatching(
        /SELECT command denied.*\. Could not read the ledger at .*prisma_ledger.* for space "app"\.$/,
      ),
      nextActions: [
        {
          kind: 'user-choice',
          label: 'Verify read permissions, connectivity, and locks, then retry.',
        },
      ],
    });
  });
});
