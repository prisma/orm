import { mongoCodecLookup } from '@internal/mongo-contract/test';
import { describe, expect, it } from 'vitest';
import { interpretMongoContract } from './interpreter-test-helpers';
import { mongoDataTypeSupport } from './mongo-type-lookups';

const lookups = {
  scalarTypes: new Map([
    ['String', 'mongo/string@1'],
    ['ObjectId', 'mongo/objectId@1'],
  ]),
  defaultFunctionRegistry: new Map(),
  codecLookup: mongoCodecLookup,
  dataTypes: mongoDataTypeSupport,
} as const;

function shop(attributes: string, idAttributes = '') {
  return `model Shop {
  id   ObjectId @id @map("_id") ${idAttributes}
  name String
  ${attributes}
  @@map("shops")
}
`;
}

/** Each diagnostic with the schema text it points at. */
function refusalsOf(schema: string) {
  const result = interpretMongoContract(schema, lookups);
  if (result.ok) throw new Error('expected a refusal');
  return result.failure.diagnostics.map(({ code, message, span }) => ({
    code,
    message,
    at: span === undefined ? undefined : schema.slice(span.start.offset, span.end.offset),
  }));
}

describe('a PSL index on the id alone', () => {
  const message =
    'Model "Shop" indexes the field stored as _id alone. MongoDB has its own index on _id and creates no other. Remove this one.';

  it.each([
    '@@index([id])',
    '@@index([sort(id, Desc)])',
    '@@index([id], map: "by_id", sparse: true)',
    '@@unique([id])',
  ])('refuses %s', (attribute) => {
    expect(refusalsOf(shop(attribute))).toEqual([
      { code: 'PSL_INVALID_INDEX', message, at: attribute },
    ]);
  });

  it('refuses @unique on the id', () => {
    expect(refusalsOf(shop('', '@unique'))).toEqual([
      { code: 'PSL_INVALID_INDEX', message, at: '@unique' },
    ]);
  });

  it('accepts a hashed index on the id, and one with more fields', () => {
    const result = interpretMongoContract(
      shop('@@index([id], type: "hashed")\n  @@index([id, name])'),
      lookups,
    );
    if (!result.ok) throw new Error(JSON.stringify(result.failure.diagnostics));
    const storage = JSON.parse(JSON.stringify(result.value.storage));
    expect(storage.namespaces.unbound.entries.collection.shops.indexes).toMatchObject([
      { name: '_id_hashed' },
      { name: '_id_1_name_1' },
    ]);
  });
});
