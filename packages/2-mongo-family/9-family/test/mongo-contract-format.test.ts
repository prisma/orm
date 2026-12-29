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

function refusal(document: unknown): unknown {
  try {
    serializer.deserializeContract(document);
  } catch (error) {
    return error;
  }
  throw new Error('expected the contract to be refused');
}

describe('MongoDB contract file format', () => {
  it('prints the format version first', () => {
    expect(Object.keys(printed)[0]).toBe('formatVersion');
    expect(printed['formatVersion']).toBe(1);
  });

  it('parses what it prints into the same contract', () => {
    const parsed = serializer.deserializeContract(printed);
    expect(parsed).not.toHaveProperty('formatVersion');
    expect(JSON.parse(JSON.stringify(serializer.serializeContract(parsed)))).toEqual(
      JSON.parse(JSON.stringify(printed)),
    );
  });

  it('reads a version 2 file, to which version 2 adds nothing, and writes it as version 1', () => {
    const parsed = serializer.deserializeContract({ ...printed, formatVersion: 2 });
    expect(serializer.serializeContract(parsed)).toEqual(printed);
  });

  it('refuses a field it does not know in a version 2 file', () => {
    expect(refusal({ ...printed, formatVersion: 2, unknownField: true })).toMatchObject({
      code: 'CONTRACT.VALIDATION_FAILED',
    });
  });

  it('refuses a file written by a newer release', () => {
    expect(refusal({ ...printed, formatVersion: 3 })).toMatchObject({
      code: 'CONTRACT.FORMAT_VERSION_NEWER',
    });
  });

  it('refuses a file with no format version', () => {
    const { formatVersion: _, ...withoutVersion } = printed;
    expect(refusal(withoutVersion)).toMatchObject({ code: 'CONTRACT.FORMAT_VERSION_MISSING' });
  });

  it('refuses a file a release candidate wrote, with schemaVersion, advising the upgrade instructions', () => {
    const { formatVersion: _, ...withoutVersion } = printed;
    expect(refusal({ schemaVersion: '1', ...withoutVersion })).toMatchObject({
      code: 'CONTRACT.FORMAT_VERSION_MISSING',
      fix: expect.stringMatching(/^A pre-release of Prisma 8 wrote this file\./),
    });
  });

  it('refuses a file with neither formatVersion nor schemaVersion', () => {
    const { formatVersion: _, ...withoutVersion } = printed;
    expect(refusal(withoutVersion)).toMatchObject({ code: 'CONTRACT.FORMAT_VERSION_MISSING' });
  });

  it('refuses a field it does not know', () => {
    expect(refusal({ ...printed, unknownField: true })).toMatchObject({
      code: 'CONTRACT.VALIDATION_FAILED',
    });
  });
});
