import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { describe, expect, it, vi } from 'vitest';
import type { SqlExecutionStackWithDriver, SqlRuntimeDriverInstance } from '../src/sql-context';
import {
  assertInteractiveTransactionsListed,
  capabilitiesNotProvided,
  warnOfCapabilitiesNotProvided,
} from '../src/stack-capabilities';
import {
  createStubAdapter,
  createTestAdapterDescriptor,
  createTestContract,
  createTestTargetDescriptor,
} from './utils';

type Capabilities = Record<string, Record<string, boolean>>;

function contractRequiring(requiredCapabilities: Capabilities): Contract<SqlStorage> {
  return createTestContract({ requiredCapabilities });
}

function stackDeclaring(declared: {
  readonly adapter?: Capabilities;
  readonly driver?: Capabilities;
  readonly extension?: Capabilities;
}): SqlExecutionStackWithDriver<'postgres'> {
  return {
    target: createTestTargetDescriptor(),
    adapter: {
      ...createTestAdapterDescriptor(createStubAdapter()),
      capabilities: declared.adapter ?? {},
    },
    driver: {
      kind: 'driver',
      id: 'test-driver',
      version: '0.0.1',
      familyId: 'sql',
      targetId: 'postgres',
      capabilities: declared.driver ?? {},
      create(): SqlRuntimeDriverInstance<'postgres'> {
        throw new Error('not created in these tests');
      },
    },
    extensions:
      declared.extension === undefined
        ? []
        : [
            {
              kind: 'extension',
              id: 'test-extension',
              version: '0.0.1',
              familyId: 'sql',
              targetId: 'postgres',
              capabilities: declared.extension,
              codecs: () => [],
              create: () => ({ familyId: 'sql', targetId: 'postgres' }),
            },
          ],
  };
}

describe('capabilitiesNotProvided', () => {
  it('is empty when the adapter and driver provide every connection capability', () => {
    const contract = contractRequiring({
      db: { returning: true },
      conn: { interactiveTransactions: true, pipelining: true },
    });
    const stack = stackDeclaring({
      adapter: { conn: { pipelining: true } },
      driver: { conn: { interactiveTransactions: true } },
    });

    expect(capabilitiesNotProvided(contract, stack)).toEqual([]);
  });

  it('names each connection capability the contract requires that neither the adapter nor the driver provides', () => {
    const contract = contractRequiring({
      db: { returning: true },
      conn: { interactiveTransactions: true, pipelining: true },
    });

    expect(capabilitiesNotProvided(contract, stackDeclaring({}))).toEqual([
      'conn.interactiveTransactions',
      'conn.pipelining',
    ]);
  });

  it('checks no database capability, known or not, which signing checks against the database', () => {
    const contract = contractRequiring({ db: { distinctOn: true, someNewThing: true } });

    expect(capabilitiesNotProvided(contract, stackDeclaring({}))).toEqual([]);
  });

  it('ignores a flag the contract turns off', () => {
    const contract = contractRequiring({ conn: { interactiveTransactions: false } });

    expect(capabilitiesNotProvided(contract, stackDeclaring({}))).toEqual([]);
  });

  it('counts a flag a component turns off as not provided', () => {
    const contract = contractRequiring({ conn: { interactiveTransactions: true } });
    const stack = stackDeclaring({ driver: { conn: { interactiveTransactions: false } } });

    expect(capabilitiesNotProvided(contract, stack)).toEqual(['conn.interactiveTransactions']);
  });

  it('does not count what an extension declares: the adapter and the driver provide the connection', () => {
    const contract = contractRequiring({ conn: { pipelining: true } });
    const stack = stackDeclaring({ extension: { conn: { pipelining: true } } });

    expect(capabilitiesNotProvided(contract, stack)).toEqual(['conn.pipelining']);
  });
});

describe('warnOfCapabilitiesNotProvided', () => {
  function spyLog() {
    return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  }
  const contract = contractRequiring({ conn: { interactiveTransactions: true } });

  it('warns once with the code, the missing capabilities and what to do, for a connection capability the driver lacks', () => {
    const log = spyLog();
    warnOfCapabilitiesNotProvided(contract, stackDeclaring({}), { log });
    expect(log.warn.mock.calls).toEqual([
      [
        {
          code: 'CONTRACT.CAPABILITIES_NOT_PROVIDED',
          scope: 'stack-verification',
          missing: ['conn.interactiveTransactions'],
          message:
            "Your contract requires `conn.interactiveTransactions`, which this client's connection does not provide. Remove it from your contract's required capabilities, or connect with a driver that provides it.",
        },
      ],
    ]);
  });

  it('lists several missing capabilities and uses the plural', () => {
    const log = spyLog();
    warnOfCapabilitiesNotProvided(
      contractRequiring({ conn: { interactiveTransactions: true, pipelining: true } }),
      stackDeclaring({}),
      { log },
    );
    expect(log.warn.mock.calls).toEqual([
      [
        {
          code: 'CONTRACT.CAPABILITIES_NOT_PROVIDED',
          scope: 'stack-verification',
          missing: ['conn.interactiveTransactions', 'conn.pipelining'],
          message:
            "Your contract requires `conn.interactiveTransactions` and `conn.pipelining`, which this client's connection does not provide. Remove them from your contract's required capabilities, or connect with a driver that provides them.",
        },
      ],
    ]);
  });

  it('warns nothing when the stack provides them, or when verifyMarker is false', () => {
    const log = spyLog();
    warnOfCapabilitiesNotProvided(
      contract,
      stackDeclaring({ driver: { conn: { interactiveTransactions: true } } }),
      { log },
    );
    warnOfCapabilitiesNotProvided(contract, stackDeclaring({}), { log, verifyMarker: false });
    expect(log.warn).not.toHaveBeenCalled();
  });
});

describe('assertInteractiveTransactionsListed', () => {
  it('accepts a contract that lists interactive transactions', () => {
    const contract = contractRequiring({ conn: { interactiveTransactions: true } });
    expect(() => assertInteractiveTransactionsListed(contract)).not.toThrow();
  });

  it('refuses one that does not, naming the capability', () => {
    expect(() =>
      assertInteractiveTransactionsListed(contractRequiring({ db: { returning: true } })),
    ).toThrow(
      expect.objectContaining({
        code: 'ORM.CAPABILITY_MISSING',
        message:
          "`transaction()` is unavailable: your contract declares no dependency on `conn.interactiveTransactions`. To enable it, add `conn.interactiveTransactions` to your contract's required capabilities.",
        meta: { capability: 'conn.interactiveTransactions', method: 'transaction' },
      }),
    );
  });
});
