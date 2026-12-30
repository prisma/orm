import { Binary, UUID } from 'bson';
import { describe, expect, it } from 'vitest';
import { mongoBinaryCodec, mongoUuidCodec } from '../src/core/codecs';

const text = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
const bytes = new Uint8Array(Buffer.from(text.replaceAll('-', ''), 'hex'));

const PRISMA_6 =
  'In a Prisma 6 schema, leave the field out with select instead, and load related documents with a query of their own, until the project moves to a Prisma 8 schema; Unsupported("...") is read as Bson there, but hides the field from the Prisma 6 client.';

const GUIDE =
  'How to: https://github.com/prisma/orm/blob/main/docs/reference/scalar-types.md#uuids-and-binary-subtypes';

const openGuide = {
  kind: 'open-url',
  label: 'Read how UUIDs and binary subtypes are stored and rewritten',
  url: 'https://github.com/prisma/orm/blob/main/docs/reference/scalar-types.md#uuids-and-binary-subtypes',
};
const declareBson = {
  kind: 'edit-file',
  label: 'Declare the field Bson, which keeps the subtype',
  reason: 'An _id cannot be Bson: read such an _id with db.raw.',
};
const leaveOut = {
  kind: 'edit-file',
  label: 'In a Prisma 6 schema, leave the field out with select instead',
  reason:
    'Load related documents with a query of their own. Unsupported("...") would hide the field from the Prisma 6 client.',
};

function untyped<T>(value: unknown): T {
  return value as T;
}

describe('mongoUuidCodec', () => {
  it.each([
    ['lower case with hyphens', text],
    ['upper case', text.toUpperCase()],
    ['no hyphens', text.replaceAll('-', '')],
    ['no version or variant bits', 'ffffffff-ffff-ffff-ffff-ffffffffffff'],
  ])('writes text in %s as subtype 4 and reads it in the canonical form', async (_name, value) => {
    const wire = await mongoUuidCodec.toWire(value, {});

    expect(wire).toBeInstanceOf(UUID);
    expect(wire.sub_type).toBe(4);
    expect(await mongoUuidCodec.fromWire(wire, {})).toBe(new UUID(value).toString());
  });

  it.each([
    ['a UUID', new UUID(text)],
    ['a Binary of subtype 4', new Binary(bytes, 4)],
    [
      'a UUID of another copy of bson',
      { _bsontype: 'Binary', sub_type: 4, buffer: bytes, position: 16, length: (): number => 16 },
    ],
  ])('writes %s', async (_name, value) => {
    expect((await mongoUuidCodec.toWire(untyped(value), {})).toString()).toBe(text);
  });

  it.each<[string, unknown, string]>([
    ['text of the wrong length', text.slice(1), `string ${JSON.stringify(text.slice(1))}`],
    ['text that is not hexadecimal', `z${text.slice(1)}`, `string "z${text.slice(1)}"`],
    ['text in braces', `{${text}}`, `string "{${text}}"`],
    ['text with misplaced hyphens', `a0ee-bc99${text.slice(8)}`, 'string "a0ee-bc99-9c0b'],
    ['text with a line break after it', `${text}\n`, `string "${text}\\n"`],
    ['a number', 5, '5'],
    ['null', null, 'null'],
    [
      'bytes',
      bytes,
      'a Uint8Array. Pass its text: new UUID(bytes).toString(), with UUID from @prisma/orm-mongo/bson',
    ],
    ['a Binary of subtype 0', new Binary(bytes), 'binary data of subtype 0'],
    ['a short Binary of subtype 4', new Binary(bytes.slice(0, 3), 4), 'binary data of subtype 4'],
  ])('refuses to write %s', async (_name, value, received) => {
    await expect(mongoUuidCodec.toWire(untyped(value), {})).rejects.toMatchObject({
      code: 'RUNTIME.ENCODE_FAILED',
      message: expect.stringContaining(
        `mongo/uuid@1 value must be a UUID as 32 hexadecimal digits, with or without hyphens as 8-4-4-4-12, or a UUID from the driver; received ${received}`,
      ),
      meta: { codecId: 'mongo/uuid@1' },
      nextActions: [
        {
          kind: 'edit-file',
          label:
            value === bytes
              ? 'Pass the text of the bytes: new UUID(bytes).toString(), with UUID from @prisma/orm-mongo/bson'
              : 'Pass the UUID as text of 32 hexadecimal digits, as in "a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11"',
        },
      ],
    });
  });

  it.each([
    [
      0,
      bytes,
      `mongo/uuid@1 wire value was written as plain binary data, subtype 0, and a UUID is subtype 4. If the bytes are a UUID, rewrite the stored value as one, or declare the field Bson, which reads both; an _id cannot be Bson. If they are not, declare the field Bytes. ${GUIDE}`,
      [
        {
          kind: 'user-choice',
          label:
            'Rewrite the stored value as a UUID of subtype 4, or declare the field Bson, or Bytes if the bytes are not a UUID',
          reason: 'Bson reads both, but an _id cannot be Bson.',
        },
        openGuide,
      ],
    ],
    [
      3,
      bytes,
      `mongo/uuid@1 wire value is a UUID in the old form, subtype 3. Drivers wrote its bytes in different orders, so which UUID it is cannot be known. Rewrite the stored value as subtype 4, reading the bytes in the order of the driver that wrote them. ${GUIDE}`,
      [
        {
          kind: 'user-choice',
          label:
            'Rewrite the stored value as subtype 4, reading the bytes in the order of the driver that wrote them',
          reason: 'Which driver wrote the value cannot be read from it.',
        },
        openGuide,
      ],
    ],
    [
      5,
      bytes,
      'mongo/uuid@1 wire value is binary data of subtype 5, and a UUID is subtype 4. Declare the field Bson, which keeps the subtype. An _id cannot be Bson: read such an _id with db.raw.',
      [declareBson],
    ],
    [
      4,
      bytes.slice(0, 3),
      'mongo/uuid@1 wire value is binary data of subtype 4 with 3 bytes, and a UUID has 16.',
      undefined,
    ],
  ])(
    'refuses to read subtype %i with the bytes %s',
    async (subtype, value, message, nextActions) => {
      const refused = mongoUuidCodec.fromWire(new Binary(value, subtype), {});
      await expect(refused).rejects.toMatchObject({
        code: 'RUNTIME.DECODE_FAILED',
        message,
        meta: { codecId: 'mongo/uuid@1', received: 'binData', subtype },
      });
      expect(await refused.catch((error) => error.nextActions)).toEqual(nextActions);
    },
  );

  it('says what to do about stored text', async () => {
    await expect(mongoUuidCodec.fromWire(untyped(text), {})).rejects.toMatchObject({
      nextActions: [
        {
          kind: 'user-choice',
          label: 'Rewrite the stored text as a UUID of subtype 4, or declare the field String',
        },
        openGuide,
      ],
    });
  });

  it.each<[string, unknown, string]>([
    ['text, as Prisma 6 stored uuid()', text, `string ${JSON.stringify(text)}`],
    ['bytes without a subtype', bytes, 'a Uint8Array'],
  ])('refuses to read %s', async (_name, value, received) => {
    await expect(mongoUuidCodec.fromWire(untyped(value), {})).rejects.toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      message: `mongo/uuid@1 wire value must be a UUID, binary data of subtype 4; received ${received}`,
    });
  });

  it('writes a contract value in the canonical form', () => {
    expect(mongoUuidCodec.toDataTypeValue(text.toUpperCase()).value).toBe(text);
  });
});

describe('mongoBinaryCodec', () => {
  it('refuses a stored UUID, naming the type Uuid', async () => {
    await expect(mongoBinaryCodec.fromWire(new UUID(text), {})).rejects.toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      message: `mongo/binary@1 wire value is a UUID, binary data of subtype 4, and a Uint8Array would lose the subtype. Declare the field Uuid, after rewriting any plain bytes the field also holds. If you cannot rewrite those, declare it Bson, which reads both; an _id cannot be Bson. ${PRISMA_6} ${GUIDE}`,
      meta: { codecId: 'mongo/binary@1', received: 'binData', subtype: 4 },
      nextActions: [
        {
          kind: 'user-choice',
          label:
            'In a Prisma 8 schema, declare the field Uuid after rewriting any plain bytes it also holds, or Bson if you cannot rewrite them',
          reason: 'Bson reads both, but an _id cannot be Bson.',
        },
        leaveOut,
        openGuide,
      ],
    });
  });

  it.each([
    [2, bytes],
    [3, bytes],
    [4, bytes.slice(0, 3)],
    [5, bytes],
    [128, bytes],
  ])('refuses to read subtype %i with the bytes %s, naming Bson', async (subtype, value) => {
    await expect(mongoBinaryCodec.fromWire(new Binary(value, subtype), {})).rejects.toMatchObject({
      code: 'RUNTIME.DECODE_FAILED',
      message: `mongo/binary@1 wire value is binary data of subtype ${subtype}, and a Uint8Array would lose the subtype. Declare the field Bson, which keeps it. An _id cannot be Bson: read such an _id with db.raw. ${PRISMA_6}`,
      meta: { codecId: 'mongo/binary@1', received: 'binData', subtype },
      nextActions: [
        {
          ...declareBson,
          label: 'In a Prisma 8 schema, declare the field Bson, which keeps the subtype',
        },
        leaveOut,
      ],
    });
  });
});
