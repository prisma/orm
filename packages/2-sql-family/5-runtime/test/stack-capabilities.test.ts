import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { SqlDriver } from '@internal/sql-relational-core/ast';
import { ifDefined } from '@internal/utils/defined';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SqlExecutionStackWithDriver, SqlRuntimeDriverInstance } from '../src/sql-context';
import type { Log } from '../src/sql-runtime';
import {
  assertInteractiveTransactionsListed,
  capabilitiesNotProvided,
} from '../src/stack-capabilities';
import {
  createStubAdapter,
  createTestAdapterDescriptor,
  createTestContext,
  createTestContract,
  createTestRuntime,
  createTestTargetDescriptor,
} from './utils';

type Capabilities = readonly string[];

function contractRequiring(requiredCapabilities: Capabilities): Contract<SqlStorage> {
  return createTestContract({ requiredCapabilities });
}

const unusedDriver: SqlDriver = {
  execute: async () => {
    throw new Error('not run in these tests');
  },
  query: () => {
    throw new Error('not run in these tests');
  },
  connect: async () => {},
  acquireConnection: async () => {
    throw new Error('not run in these tests');
  },
  close: async () => {},
};

function stackDeclaring(declared: {
  readonly adapter?: Capabilities;
  readonly driver?: Capabilities;
}): SqlExecutionStackWithDriver<'postgres'> {
  return {
    target: createTestTargetDescriptor(),
    adapter: {
      ...createTestAdapterDescriptor(createStubAdapter()),
      capabilities: declared.adapter ?? [],
    },
    driver: {
      kind: 'driver',
      id: 'test-driver',
      version: '0.0.1',
      familyId: 'sql',
      targetId: 'postgres',
      capabilities: declared.driver ?? [],
      create(): SqlRuntimeDriverInstance<'postgres'> {
        throw new Error('not created in these tests');
      },
    },
    extensions: [],
  };
}

describe('capabilitiesNotProvided', () => {
  it('is empty when the adapter and driver provide every connection capability', () => {
    const contract = contractRequiring([
      'conn.interactiveTransactions',
      'conn.pipelining',
      'db.returning',
    ]);
    const stack = stackDeclaring({
      adapter: ['conn.pipelining'],
      driver: ['conn.interactiveTransactions'],
    });

    expect(capabilitiesNotProvided(contract, stack)).toEqual([]);
  });

  it('names each connection capability the contract requires that neither the adapter nor the driver provides', () => {
    const contract = contractRequiring([
      'conn.interactiveTransactions',
      'conn.pipelining',
      'db.returning',
    ]);

    expect(capabilitiesNotProvided(contract, stackDeclaring({}))).toEqual([
      'conn.interactiveTransactions',
      'conn.pipelining',
    ]);
  });

  it('refuses a driver that declares its capabilities grouped by provider, as a development build did, naming it by its id', () => {
    const contract = contractRequiring(['conn.interactiveTransactions']);
    const stack = stackDeclaring({
      driver: { conn: { interactiveTransactions: true } } as unknown as Capabilities,
    });

    expect(() => capabilitiesNotProvided(contract, stack)).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        message: expect.stringContaining(
          'The component "test-driver" declares capabilities that are not a list of capability keys',
        ),
      }),
    );
  });

  it('names a driver instance that has no id by its family and target, and gives no pack id', () => {
    const contract = contractRequiring(['conn.interactiveTransactions']);
    const stack = stackDeclaring({});
    const driver = {
      familyId: 'sql',
      targetId: 'postgres',
      capabilities: { conn: { interactiveTransactions: true } } as unknown as Capabilities,
    };

    expect(() => capabilitiesNotProvided(contract, { adapter: stack.adapter, driver })).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.PACK_CONTRIBUTION_INVALID',
        message: expect.stringContaining(
          'The component "sql postgres driver" declares capabilities that are not a list of capability keys',
        ),
        meta: { reason: 'capabilities-not-a-list' },
      }),
    );
  });

  it("checks no database capability, known or not, which are the target's to check", () => {
    const contract = contractRequiring(['db.distinctOn', 'db.someNewThing']);

    expect(capabilitiesNotProvided(contract, stackDeclaring({}))).toEqual([]);
  });
});

describe('a SQL runtime whose adapter and driver lack a connection capability', () => {
  function spyLog() {
    return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  }

  function runtimeFor(
    requiredCapabilities: Capabilities,
    declared: { readonly adapter?: Capabilities; readonly driver?: Capabilities },
    options: { readonly log?: Log; readonly verifyContractSignature?: false },
  ) {
    const stub = createStubAdapter();
    const adapter = { ...stub, profile: { ...stub.profile, capabilities: declared.adapter ?? [] } };
    return createTestRuntime({
      stackInstance: { adapter, stack: { target: createTestTargetDescriptor() } },
      context: createTestContext(contractRequiring(requiredCapabilities), stub),
      driver: { ...unusedDriver, ...ifDefined('capabilities', declared.driver) },
      ...options,
    });
  }

  it('warns once when it is created, with the code, the missing capabilities and what to do', () => {
    const log = spyLog();
    runtimeFor(['conn.interactiveTransactions'], {}, { log });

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
    runtimeFor(['conn.interactiveTransactions', 'conn.pipelining'], {}, { log });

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

  it('warns nothing when its driver or its adapter provides them, or when verifyContractSignature is false', () => {
    const log = spyLog();
    runtimeFor(
      ['conn.interactiveTransactions'],
      { driver: ['conn.interactiveTransactions'] },
      { log },
    );
    runtimeFor(
      ['conn.interactiveTransactions'],
      { adapter: ['conn.interactiveTransactions'] },
      { log },
    );
    runtimeFor(['conn.interactiveTransactions'], {}, { log, verifyContractSignature: false });

    expect(log.warn).not.toHaveBeenCalled();
  });

  it('is created when the log throws on the warning', () => {
    const log = {
      ...spyLog(),
      warn: () => {
        throw new Error('logger failed');
      },
    };

    expect(() => runtimeFor(['conn.interactiveTransactions'], {}, { log })).not.toThrow();
  });

  describe('given no log', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('warns on console.warn', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      runtimeFor(['conn.interactiveTransactions'], {}, {});

      expect(warn.mock.calls).toEqual([
        [expect.objectContaining({ code: 'CONTRACT.CAPABILITIES_NOT_PROVIDED' })],
      ]);
    });
  });
});

describe('a SQL runtime whose connection provides capabilities its contract does not require', () => {
  function spyLog() {
    return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  }

  function runtimeFor(
    requiredCapabilities: Capabilities,
    declared: { readonly adapter?: Capabilities; readonly driver?: Capabilities },
    options: { readonly log?: Log; readonly verifyContractSignature?: false },
  ) {
    const stub = createStubAdapter();
    const adapter = { ...stub, profile: { ...stub.profile, capabilities: declared.adapter ?? [] } };
    return createTestRuntime({
      stackInstance: { adapter, stack: { target: createTestTargetDescriptor() } },
      context: createTestContext(contractRequiring(requiredCapabilities), stub),
      driver: { ...unusedDriver, ...ifDefined('capabilities', declared.driver) },
      ...options,
    });
  }

  it('warns once when it is created, naming the capability and what to add', () => {
    const log = spyLog();
    runtimeFor(['db.returning'], { driver: ['conn.interactiveTransactions'] }, { log });

    expect(log.warn.mock.calls).toEqual([
      [
        {
          code: 'CONTRACT.CAPABILITIES_NOT_REQUIRED',
          scope: 'stack-verification',
          notRequired: ['conn.interactiveTransactions'],
          message:
            "This client's connection provides `conn.interactiveTransactions`, which your contract declares no dependency on, so the features that need it are unavailable. To enable them, add it to your contract's required capabilities.",
        },
      ],
    ]);
  });

  it("names the adapter's and the driver's together, and uses the plural", () => {
    const log = spyLog();
    runtimeFor(
      ['db.returning'],
      { adapter: ['conn.pipelining'], driver: ['conn.interactiveTransactions'] },
      { log },
    );

    expect(log.warn.mock.calls).toEqual([
      [
        {
          code: 'CONTRACT.CAPABILITIES_NOT_REQUIRED',
          scope: 'stack-verification',
          notRequired: ['conn.interactiveTransactions', 'conn.pipelining'],
          message:
            "This client's connection provides `conn.interactiveTransactions` and `conn.pipelining`, which your contract declares no dependency on, so the features that need them are unavailable. To enable them, add them to your contract's required capabilities.",
        },
      ],
    ]);
  });

  it('warns nothing when the contract requires every one, or when verifyContractSignature is false', () => {
    const log = spyLog();
    runtimeFor(
      ['conn.interactiveTransactions', 'conn.pipelining'],
      { adapter: ['conn.pipelining'], driver: ['conn.interactiveTransactions'] },
      { log },
    );
    runtimeFor(
      ['db.returning'],
      { driver: ['conn.interactiveTransactions'] },
      { log, verifyContractSignature: false },
    );

    expect(log.warn).not.toHaveBeenCalled();
  });

  it('warns from each runtime created for one contract, unless its client has another runtime report them', () => {
    const log = spyLog();
    const contract = contractRequiring(['conn.pipelining']);
    const runtimeOf = (reportsConnectionCapabilities?: false) => {
      const stub = createStubAdapter();
      return createTestRuntime({
        stackInstance: { adapter: stub, stack: { target: createTestTargetDescriptor() } },
        context: createTestContext(contract, stub),
        driver: { ...unusedDriver, capabilities: ['conn.interactiveTransactions'] },
        log,
        ...ifDefined('reportsConnectionCapabilities', reportsConnectionCapabilities),
      });
    };
    runtimeOf();
    runtimeOf();
    runtimeOf(false);

    expect(log.warn.mock.calls.map(([warning]) => warning.code)).toEqual([
      'CONTRACT.CAPABILITIES_NOT_PROVIDED',
      'CONTRACT.CAPABILITIES_NOT_REQUIRED',
      'CONTRACT.CAPABILITIES_NOT_PROVIDED',
      'CONTRACT.CAPABILITIES_NOT_REQUIRED',
    ]);
  });

  it('warns of a capability not provided and one not required, each under its own code', () => {
    const log = spyLog();
    runtimeFor(['conn.pipelining'], { driver: ['conn.interactiveTransactions'] }, { log });

    expect(log.warn.mock.calls.map(([warning]) => warning.code)).toEqual([
      'CONTRACT.CAPABILITIES_NOT_PROVIDED',
      'CONTRACT.CAPABILITIES_NOT_REQUIRED',
    ]);
  });
});

describe('assertInteractiveTransactionsListed', () => {
  it('accepts a contract that lists interactive transactions', () => {
    const contract = contractRequiring(['conn.interactiveTransactions']);
    expect(() => assertInteractiveTransactionsListed(contract)).not.toThrow();
  });

  it('refuses one that does not, naming the capability', () => {
    expect(() => assertInteractiveTransactionsListed(contractRequiring(['db.returning']))).toThrow(
      expect.objectContaining({
        code: 'ORM.CAPABILITY_MISSING',
        message:
          "`transaction()` is unavailable: your contract declares no dependency on `conn.interactiveTransactions`. To enable it, add `conn.interactiveTransactions` to your contract's required capabilities.",
        meta: { capability: 'conn.interactiveTransactions', method: 'transaction' },
      }),
    );
  });
});
