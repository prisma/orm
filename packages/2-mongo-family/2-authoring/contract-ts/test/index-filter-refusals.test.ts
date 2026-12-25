import type { MongoIndexFilter } from '@internal/mongo-contract';
import { describe, expect, it } from 'vitest';
import { defineContract, field, index, model } from '../src/contract-builder';
import { mongoFamilyPack, mongoTargetPack, type } from './mongo-test-packs';

function refusalOf(partialFilterExpression: MongoIndexFilter) {
  try {
    defineContract({
      family: mongoFamilyPack,
      target: mongoTargetPack,
      models: {
        User: model('User', {
          collection: 'users',
          fields: {
            _id: field.scalar(type.ObjectId()),
            email: field.scalar(type.String()),
            authorId: field.scalar(type.ObjectId()).mongo({ field: 'author_id' }),
          },
          indexes: [
            index(
              { email: 1 },
              {
                name: 'by_email',
                unique: true,
                partialFilterExpression,
              },
            ),
          ],
        }),
      },
    });
  } catch (error) {
    return error;
  }
  throw new Error('expected the contract to be refused');
}

const IMPORT = ' Import the class from "@prisma/orm-mongo/bson".';

describe('the refusal of an index filter in TypeScript', () => {
  it.each<[string, MongoIndexFilter, string]>([
    [
      'a date, without an import',
      { at: { $gte: { $date: 1577836800000 } } },
      'Write new Date("2020-01-01T00:00:00.000Z"), or {"$date":"2020-01-01T00:00:00Z"}.',
    ],
    [
      'an ObjectId, with its import',
      { by: { $oid: '64B00000000000000000000A' } },
      `Write new ObjectId("64b00000000000000000000a"), or {"$oid":"64b00000000000000000000a"}.${IMPORT}`,
    ],
    [
      'an example, when the text names no value',
      { by: { $oid: 'ann' } },
      `Write new ObjectId("64b000000000000000000001"), or {"$oid":"64b000000000000000000001"}, with your own value.${IMPORT}`,
    ],
    ['a plain number, without an import', { n: { $numberInt: '5' } }, 'Write 5, or 5.'],
    ['a stored name', { authorId: 'x' }, 'In the filter, write "author_id" instead.'],
  ])('advises %s', (_, filter, fix) => {
    expect(refusalOf(filter)).toMatchObject({ code: 'CONTRACT.INDEX_INVALID', fix });
  });

  it.each<[MongoIndexFilter]>([[{ authorId: 'x' }], [{ by: { $oid: 'ann' } }]])(
    'names the index by everything but its filter for %j',
    (filter) => {
      expect(refusalOf(filter)).toMatchObject({
        meta: {
          indexSignature: '{"fields":{"email":1},"options":{"name":"by_email","unique":true}}',
        },
      });
    },
  );
});
