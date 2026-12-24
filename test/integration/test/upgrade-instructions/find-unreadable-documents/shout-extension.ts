import type { ExtensionPackRef } from '@internal/framework-components/components';
import { mongoCodec, mongoCodecDescriptor } from '@internal/mongo-codec';
import { mongoDataType } from '@internal/mongo-contract/data-type';
import type { MongoRuntimeExtensionDescriptor } from '@internal/mongo-runtime';

const shoutType = mongoDataType('shout/text', { bsonTypes: ['string'], read: (json) => json });

/** Reads text in capitals, refuses other text, and breaks on `BREAK`. */
const shoutCodec = mongoCodec({
  typeId: 'shout/text@1',
  dataType: shoutType,
  toWire: (value: string) => value.toUpperCase(),
  fromWire: (wire: string) => {
    if (wire === 'BREAK') {
      throw Object.assign(new Error('The codec broke.'), { code: 'SHOUT.BROKE' });
    }
    if (wire !== wire.toUpperCase()) throw new Error('it is not in capitals');
    return wire.toLowerCase();
  },
  fromDataTypeValue: (value) => String(value.value),
});

export const shoutPack = {
  kind: 'extension',
  id: 'shout',
  familyId: 'mongo',
  targetId: 'mongo',
  version: '0.0.1',
  dataTypes: [shoutType],
  authoring: {
    type: { shout: { Text: { kind: 'typeConstructor', output: { codecId: 'shout/text@1' } } } },
  },
  types: { codecTypes: { codecDescriptors: [mongoCodecDescriptor(shoutCodec, { traits: [] })] } },
} as const satisfies ExtensionPackRef<'mongo', 'mongo'>;

const shoutRuntime: MongoRuntimeExtensionDescriptor<'mongo'> = {
  ...shoutPack,
  create: () => ({ familyId: 'mongo', targetId: 'mongo' }),
};

export const extensions = [shoutRuntime];
