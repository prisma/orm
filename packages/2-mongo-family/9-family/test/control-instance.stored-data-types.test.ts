import { UNBOUND_NAMESPACE_ID } from '@internal/contract/types';
import { createControlStack } from '@internal/framework-components/control';
import { mongoCodecLookup } from '@internal/mongo-contract/test';
import { describe, expect, it } from 'vitest';
import { mongoFamilyDescriptor } from '../src/core/control-descriptor';
import { createMongoFamilyInstance } from '../src/core/control-instance';
import { mongoContractJson } from './mongo-contract-json-fixture';
import { stubMongoTargetDescriptor } from './test-target-descriptor';

const stack = createControlStack({
  family: mongoFamilyDescriptor,
  target: stubMongoTargetDescriptor,
});
const family = createMongoFamilyInstance({
  ...stack,
  codecLookup: { ...stack.codecLookup, ...mongoCodecLookup },
});

const scalar = (codecId: string, dataType?: string) => ({
  nullable: false,
  type: { kind: 'scalar', codecId, ...(dataType === undefined ? {} : { dataType }) },
});

const read = (fields: Record<string, unknown>, member: object) => () =>
  family.deserializeContract(
    mongoContractJson({
      storageCollections: { items: { kind: 'mongo-collection', documentShapes: [{ fields }] } },
      storageValueObjects: { Point: { fields: { x: member } } },
    }),
  );

const text = scalar('mongo/string@1', 'mongo/string');
const entries = `storage.namespaces.${UNBOUND_NAMESPACE_ID}.entries`;

describe('deserializeContract checks the data types in storage against the codecs', () => {
  it('accepts the data type a codec represents, and any for a codec that is not registered', () => {
    expect(read({ a: text, b: scalar('acme/money@1', 'mongo/decimal128') }, text)).not.toThrow();
  });

  it.each([
    [
      'a field',
      read({ a: scalar('mongo/string@1', 'mongo/int32') }, text),
      `${entries}.collection.items.documentShapes[0].fields.a.type`,
    ],
    [
      'a field of an embedded model',
      read(
        {
          a: {
            nullable: true,
            type: { kind: 'document', fields: { b: scalar('mongo/string@1', 'mongo/int32') } },
          },
        },
        text,
      ),
      `${entries}.collection.items.documentShapes[0].fields.a.type.fields.b.type`,
    ],
    [
      'a member of a value object',
      read({ a: text }, scalar('mongo/string@1', 'mongo/int32')),
      `${entries}.valueObject.Point.fields.x.type`,
    ],
  ])('refuses another data type on %s', (_label, load, path) => {
    expect(load).toThrow(
      expect.objectContaining({
        code: 'CONTRACT.VALIDATION_FAILED',
        message: expect.stringContaining(
          `${path}: the contract records data type mongo/int32, but codec mongo/string@1 stores mongo/string. Another version of the extension`,
        ),
      }),
    );
  });
});
