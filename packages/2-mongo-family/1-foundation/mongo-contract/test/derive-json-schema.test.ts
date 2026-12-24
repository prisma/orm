import { describe, expect, it } from 'vitest';
import { documentJsonSchema } from '../src/derive-json-schema';
import { mongoTypeLookups } from '../src/fake-type-lookups';
import { scalarField } from './derive-json-schema-helpers';

const string = scalarField('mongo/string@1');
const sources = { lookups: mongoTypeLookups, storage: { namespaces: {} }, valueSets: {} };

describe('documentJsonSchema', () => {
  it('describes the variants of an embedded document as it does those of a root document', () => {
    const shape = {
      fields: { kind: string },
      discriminator: 'kind',
      variants: { circle: { fields: { radius: string } } },
    };

    expect(
      documentJsonSchema(
        { fields: { shape: { nullable: true, type: { kind: 'document', ...shape } } } },
        sources,
      ),
    ).toEqual({
      bsonType: 'object',
      properties: { shape: documentJsonSchema(shape, sources) },
      additionalProperties: false,
    });
    expect(documentJsonSchema(shape, sources)).toMatchObject({
      oneOf: [{ required: ['kind', 'radius'] }],
    });
  });
});
