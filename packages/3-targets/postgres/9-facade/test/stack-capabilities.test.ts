import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import { describe, expect, it, vi } from 'vitest';
import { defineContract, postgres18, postgresDriver } from '../src/exports/contract-builder';
import postgres from '../src/exports/runtime';

const url = 'postgres://localhost:5432/db';

// Each test builds its own contract: a warning is given once per process for a contract.
const providedByTheStack = () =>
  defineContract({ requiredCapabilities: [...postgres18, ...postgresDriver] });
// A contract whose list names what a driver over HTTP provides, which the facade's own driver is not.
const requiringBatches = () =>
  defineContract({ requiredCapabilities: [...postgres18, ...postgresDriver, 'conn.pipelining'] });

const leavingOutTheDriver = () => defineContract({ requiredCapabilities: [...postgres18] });

function spyLog() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

const notProvided = {
  code: 'CONTRACT.CAPABILITIES_NOT_PROVIDED',
  scope: 'stack-verification',
  missing: ['conn.pipelining'],
  message:
    "Your contract requires `conn.pipelining`, which this client's connection does not provide. Remove it from your contract's required capabilities, or connect with a driver that provides it.",
};

const notRequired = {
  code: 'CONTRACT.CAPABILITIES_NOT_REQUIRED',
  scope: 'stack-verification',
  notRequired: ['conn.interactiveTransactions'],
  message:
    "This client's connection provides `conn.interactiveTransactions`, which your contract declares no dependency on, so the features that need it are unavailable. To enable them, add it to your contract's required capabilities.",
};

// Typed as any contract, so the compile-time check, tested in stack-capabilities.types.test-d.ts, leaves the run-time one to be seen.
async function runtimeCreatedFor(contract: Contract<SqlStorage>, options: object): Promise<void> {
  const db = postgres({ contract, url, ...options });
  db.runtime();
  await db.close();
}

describe('postgres() checks its stack against the contract when its runtime is created', () => {
  it('warns nothing when the adapter and driver provide what the contract requires', async () => {
    const log = spyLog();
    await runtimeCreatedFor(providedByTheStack(), { log });
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('warns once, naming each capability the stack lacks', async () => {
    const log = spyLog();
    await runtimeCreatedFor(requiringBatches(), { log });
    expect(log.warn.mock.calls).toEqual([[notProvided]]);
  });

  it('warns once, naming each capability the driver provides that the contract leaves out', async () => {
    const log = spyLog();
    await runtimeCreatedFor(leavingOutTheDriver(), { log });
    expect(log.warn.mock.calls).toEqual([[notRequired]]);
  });

  it('warns nothing when the signature check is turned off', async () => {
    const log = spyLog();
    await runtimeCreatedFor(requiringBatches(), { log, verifyContractSignature: false });
    await runtimeCreatedFor(leavingOutTheDriver(), { log, verifyContractSignature: false });
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('creates the runtime when the log throws on the warning', async () => {
    const log = {
      ...spyLog(),
      warn: () => {
        throw new Error('logger failed');
      },
    };
    await expect(runtimeCreatedFor(requiringBatches(), { log })).resolves.toBeUndefined();
  });

  it('warns nothing before the runtime is created', () => {
    const log = spyLog();
    const contract: Contract<SqlStorage> = requiringBatches();
    postgres({ contract, url, log });
    expect(log.warn).not.toHaveBeenCalled();
  });
});
