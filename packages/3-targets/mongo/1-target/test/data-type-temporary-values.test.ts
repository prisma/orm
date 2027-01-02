import { createDataTypeLookup } from '@internal/framework-components/codec';
import { temporaryValueOfCodec } from '@internal/mongo-contract/data-type';
import { describe, expect, it } from 'vitest';
import { mongoDescriptorById } from '../src/core/codecs';
import { mongoDataTypes } from '../src/core/data-types';

const lookups = {
  codecLookup: { descriptorFor: mongoDescriptorById },
  dataTypeLookup: createDataTypeLookup(mongoDataTypes),
};

const EPOCH = {
  expression: { $toDate: '1970-01-01T00:00:00.000Z' },
  text: '"1970-01-01T00:00:00.000Z"',
};
const EPOCH_DATE = { expression: { $toDate: '1970-01-01T00:00:00.000Z' }, text: '"1970-01-01"' };
const MIDNIGHT = { expression: { $literal: '00:00:00.000' }, text: '"00:00:00.000"' };

describe('the temporary value of each MongoDB codec', () => {
  it('is a typed expression for the scalar codecs, and none for binary, UUID, Bson or vector', () => {
    const codecs = [
      'mongo/string@1',
      'mongo/int32@1',
      'mongo/int64@1',
      'mongo/int64Number@1',
      'mongo/double@1',
      'mongo/decimal128@1',
      'mongo/bool@1',
      'mongo/date@1',
      'mongo/date-instant@1',
      'mongo/date-instant-string@1',
      'mongo/date-string@1',
      'mongo/date-temporal@1',
      'mongo/time-string@1',
      'mongo/time-temporal@1',
      'mongo/duration-string@1',
      'mongo/objectId@1',
      'mongo/binary@1',
      'mongo/uuid@1',
      'mongo/json@1',
      'mongo/bson@1',
      'mongo/vector@1',
    ];

    expect(
      Object.fromEntries(codecs.map((codec) => [codec, temporaryValueOfCodec(codec, lookups)])),
    ).toEqual({
      'mongo/string@1': { expression: { $literal: '' }, text: '""' },
      'mongo/int32@1': { expression: 0, text: '0' },
      'mongo/int64@1': { expression: { $toLong: 0 }, text: '0' },
      'mongo/int64Number@1': { expression: { $toLong: 0 }, text: '0' },
      'mongo/double@1': { expression: { $toDouble: 0 }, text: '0' },
      'mongo/decimal128@1': { expression: { $toDecimal: '0' }, text: '0' },
      'mongo/bool@1': { expression: false, text: 'false' },
      'mongo/date@1': EPOCH,
      'mongo/date-instant@1': EPOCH,
      'mongo/date-instant-string@1': EPOCH,
      'mongo/date-string@1': EPOCH_DATE,
      'mongo/date-temporal@1': EPOCH_DATE,
      'mongo/time-string@1': MIDNIGHT,
      'mongo/time-temporal@1': MIDNIGHT,
      'mongo/duration-string@1': { expression: { $literal: 'PT0S' }, text: '"PT0S"' },
      'mongo/objectId@1': {
        expression: { $toObjectId: '000000000000000000000000' },
        text: '"000000000000000000000000"',
      },
      'mongo/binary@1': undefined,
      'mongo/uuid@1': undefined,
      'mongo/json@1': { expression: { $literal: {} }, text: '{}' },
      'mongo/bson@1': undefined,
      'mongo/vector@1': undefined,
    });
  });
});
