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

describe('MongoDB contract file format version 1', () => {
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

  it('refuses a file written by a newer release', () => {
    expect(refusal({ ...printed, formatVersion: 2 })).toMatchObject({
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

  describe('the filter of an index', () => {
    const documentShapes = [
      {
        fields: {
          _id: { nullable: false, type: { kind: 'scalar', codecId: 'mongo/objectId@1' } },
        },
      },
    ];
    const contractWith = (
      partialFilterExpression: Record<string, unknown>,
      shapes: { readonly items?: object; readonly posts?: object },
    ) =>
      mongoContractJson({
        storageCollections: {
          items: { kind: 'mongo-collection', ...shapes.items },
          posts: {
            kind: 'mongo-collection',
            ...shapes.posts,
            indexes: [
              {
                kind: 'mongo-index',
                name: 'by_1',
                keys: [{ field: 'by', direction: 1 }],
                partialFilterExpression,
              },
            ],
          },
        },
      });
    const withFilter = (filter: Record<string, unknown>) =>
      contractWith(filter, { items: { documentShapes }, posts: { documentShapes: [] } });

    it('is read as it is from a contract that 8.0.1 wrote, whatever its spelling', () => {
      const filter = { by: { $gte: { $date: 1577836800000 } } };
      const written = serializer.serializeContract(
        serializer.deserializeContract(contractWith(filter, {})),
      );
      expect(JSON.stringify(written)).toContain(JSON.stringify(filter));
    });

    it('is read and written as it is', () => {
      const filter = { by: { $gte: { $oid: '64b000000000000000000001' } } };
      const written = serializer.serializeContract(
        serializer.deserializeContract(withFilter(filter)),
      );
      expect(JSON.stringify(written)).toContain(JSON.stringify(filter));
    });

    it('is refused when it spells a value in another way', () => {
      expect(refusal(withFilter({ by: { $gte: { $date: 1577836800000 } } }))).toMatchObject({
        code: 'CONTRACT.VALIDATION_FAILED',
        message: expect.stringContaining(
          'Collection "posts" index "by_1": its filter holds a value in a form Prisma does not write, at by.$gte. Run prisma contract emit again',
        ),
      });
    });
  });
});
