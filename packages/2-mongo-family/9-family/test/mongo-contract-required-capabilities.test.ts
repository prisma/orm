import type { MongoContract } from '@internal/mongo-contract';
import { describe, expect, it } from 'vitest';
import { MongoContractSerializerBase } from '../src/core/ir/mongo-contract-serializer-base';
import { mongoContractJson } from './mongo-contract-json-fixture';

class PlainSerializer extends MongoContractSerializerBase<MongoContract> {
  protected constructTargetContract(validated: MongoContract): MongoContract {
    return validated;
  }
}

const serializer = new PlainSerializer();
const printed = serializer.serializeContract(serializer.deserializeContract(mongoContractJson({})));
const {
  requiredCapabilities: _requiredCapabilities,
  formatVersion: _formatVersion,
  ...withoutRequiredCapabilities
} = printed;

const writtenByEarlierRelease = expect.objectContaining({
  code: 'CONTRACT.VALIDATION_FAILED',
  message:
    'This contract was written by an earlier release of Prisma, in a format this release no longer reads. Prisma includes a tool that brings your stored contracts up to date. How to run it: https://docs.prisma.io/docs/orm/v8/reference/error-reference#CONTRACT.VALIDATION_FAILED',
});

describe('the required capabilities of a stored MongoDB contract', () => {
  it('are read from requiredCapabilities as a list, in a file of either format version', () => {
    for (const version of [{ formatVersion: 1 }, { schemaVersion: '1' }]) {
      expect(
        serializer.deserializeContract({
          ...withoutRequiredCapabilities,
          ...version,
          requiredCapabilities: ['db.transactions'],
        }).requiredCapabilities,
      ).toEqual(['db.transactions']);
    }
  });

  it('are refused, with what to run, when the file stores them as capabilities', () => {
    expect(() =>
      serializer.deserializeContract({
        ...withoutRequiredCapabilities,
        schemaVersion: '1',
        capabilities: {},
      }),
    ).toThrow(writtenByEarlierRelease);
  });

  it('are refused, with what to run, when the file groups them by provider', () => {
    expect(() =>
      serializer.deserializeContract({
        ...withoutRequiredCapabilities,
        formatVersion: 1,
        requiredCapabilities: {},
      }),
    ).toThrow(writtenByEarlierRelease);
  });

  it('are refused, naming the key, when it names a provider other than db and conn', () => {
    expect(() =>
      serializer.deserializeContract({
        ...withoutRequiredCapabilities,
        formatVersion: 1,
        requiredCapabilities: ['mongo.changeStreams'],
      }),
    ).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message:
          "This contract's required capabilities list `mongo.changeStreams`, which names no provider. A capability key starts with `db.` for a capability the database provides, or `conn.` for one the connection provides.",
      }),
    );
  });
});
