import { UNBOUND_NAMESPACE_ID } from '@internal/framework-components/ir';
import { createContract } from '@repo/test-utils';
import { describe, expect, it } from 'vitest';
import type { SqlStorage } from '../src/types';
import { validateSqlContractFully } from '../src/validators';

const { requiredCapabilities: _requiredCapabilities, ...contract } = createContract<SqlStorage>({
  storage: {
    namespaces: {
      [UNBOUND_NAMESPACE_ID]: {
        id: UNBOUND_NAMESPACE_ID,
        kind: 'test-sql-namespace',
        entries: { table: {} },
      },
    },
  },
});

const WRITTEN_BY_EARLIER_RELEASE =
  'This contract was written by an earlier release of Prisma, in a format this release no longer reads. Prisma includes a tool that brings your stored contracts up to date. How to run it: https://docs.prisma.io/docs/orm/v8/reference/error-reference#CONTRACT.VALIDATION_FAILED';

describe('the required capabilities of a stored contract', () => {
  it('are read as the list of keys the file stores, in a file of either format version', () => {
    const requiredCapabilities = ['conn.interactiveTransactions', 'db.returning'];
    for (const version of [{ formatVersion: 1 }, { schemaVersion: '1' }, {}]) {
      expect(
        validateSqlContractFully({ ...version, ...contract, requiredCapabilities })
          .requiredCapabilities,
      ).toEqual(requiredCapabilities);
    }
  });

  it('are refused, with what to run, when the file stores them as capabilities', () => {
    expect(() =>
      validateSqlContractFully({
        schemaVersion: '1',
        ...contract,
        capabilities: { sql: { returning: true }, postgres: { distinctOn: true } },
      }),
    ).toThrowError(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message: WRITTEN_BY_EARLIER_RELEASE,
      }) as unknown as Error,
    );
  });

  it('are refused, with what to run, when the file groups them by provider', () => {
    expect(() =>
      validateSqlContractFully({
        formatVersion: 1,
        ...contract,
        requiredCapabilities: {
          db: { returning: true },
          conn: { interactiveTransactions: true },
        },
      }),
    ).toThrowError(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message: WRITTEN_BY_EARLIER_RELEASE,
      }) as unknown as Error,
    );
  });

  it('are refused, naming the keys, when a key names a provider other than db and conn', () => {
    expect(() =>
      validateSqlContractFully({
        formatVersion: 1,
        ...contract,
        requiredCapabilities: ['db.returning', 'pg.x', 'sql.lateral'],
      }),
    ).toThrowError(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message:
          "This contract's required capabilities list `pg.x` and `sql.lateral`, which name no provider. A capability key starts with `db.` for a capability the database provides, or `conn.` for one the connection provides.",
      }) as unknown as Error,
    );
  });
});
