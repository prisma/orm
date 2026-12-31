import { describe, expect, it } from 'vitest';
import { mongoCodecDescriptors } from '../src/core/codecs';

/** The storage hash of every MongoDB contract covers the data type of each codec it uses (ADR 360), so a pair that a release has written never changes within Prisma 8. */
const DATA_TYPE_OF_CODEC = {
  'mongo/binary@1': 'mongo/binary',
  'mongo/bool@1': 'mongo/bool',
  'mongo/bson@1': 'mongo/bson',
  'mongo/date-instant-string@1': 'mongo/date',
  'mongo/date-instant@1': 'mongo/date',
  'mongo/date-string@1': 'mongo/calendar-date',
  'mongo/date-temporal@1': 'mongo/calendar-date',
  'mongo/date@1': 'mongo/date',
  'mongo/decimal128-bignumber@1': 'mongo/decimal128',
  'mongo/decimal128@1': 'mongo/decimal128',
  'mongo/double@1': 'mongo/double',
  'mongo/duration-string@1': 'mongo/duration',
  'mongo/int32@1': 'mongo/int32',
  'mongo/int64@1': 'mongo/int64',
  'mongo/int64Number@1': 'mongo/int64',
  'mongo/json@1': 'mongo/json',
  'mongo/objectId@1': 'mongo/objectid',
  'mongo/string@1': 'mongo/string',
  'mongo/time-string@1': 'mongo/time',
  'mongo/time-temporal@1': 'mongo/time',
  'mongo/uuid@1': 'mongo/uuid',
  'mongo/vector@1': 'mongo/vector',
};

describe('the data type each built-in codec stores', () => {
  it('stays the same in every release of Prisma 8', () => {
    expect(
      Object.fromEntries(mongoCodecDescriptors.map(({ codecId, dataType }) => [codecId, dataType])),
    ).toEqual(DATA_TYPE_OF_CODEC);
  });
});
