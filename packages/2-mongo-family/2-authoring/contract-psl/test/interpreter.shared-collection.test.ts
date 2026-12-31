import { mongoCodecLookup } from '@internal/mongo-contract/test';
import { describe, expect, it } from 'vitest';
import { interpretMongoContract } from './interpreter-test-helpers';
import { mongoDataTypeSupport } from './mongo-type-lookups';

const schema = `
model User {
  id    ObjectId @id @map("_id")
  email String
  @@map("users")
}

model Admin {
  id    ObjectId @id @map("_id")
  level Int
  @@map("users")
}
`;

describe('a PSL MongoDB collection that stores two models', () => {
  it('lists the documents of each model, and gets a validator that accepts either', () => {
    const result = interpretMongoContract(schema, {
      scalarTypes: new Map([
        ['String', 'mongo/string@1'],
        ['Int', 'mongo/int32@1'],
        ['ObjectId', 'mongo/objectId@1'],
      ]),
      defaultFunctionRegistry: new Map(),
      codecLookup: mongoCodecLookup,
      dataTypes: mongoDataTypeSupport,
    });
    if (!result.ok) throw new Error(result.failure.summary);

    expect(
      JSON.parse(JSON.stringify(result.value.storage)).namespaces.unbound.entries.collection,
    ).toEqual({
      users: {
        kind: 'mongo-collection',
        documentShapes: [
          {
            fields: {
              _id: {
                nullable: false,
                type: { kind: 'scalar', codecId: 'mongo/objectId@1', dataType: 'mongo/objectid' },
              },
              email: {
                nullable: false,
                type: { kind: 'scalar', codecId: 'mongo/string@1', dataType: 'mongo/string' },
              },
            },
          },
          {
            fields: {
              _id: {
                nullable: false,
                type: { kind: 'scalar', codecId: 'mongo/objectId@1', dataType: 'mongo/objectid' },
              },
              level: {
                nullable: false,
                type: { kind: 'scalar', codecId: 'mongo/int32@1', dataType: 'mongo/int32' },
              },
            },
          },
        ],
        validator: {
          kind: 'mongo-validator',
          validationLevel: 'strict',
          validationAction: 'error',
          jsonSchema: {
            bsonType: 'object',
            anyOf: [
              {
                bsonType: 'object',
                additionalProperties: false,
                required: ['_id', 'level'],
                properties: { _id: { bsonType: 'objectId' }, level: { bsonType: 'int' } },
              },
              {
                bsonType: 'object',
                additionalProperties: false,
                required: ['_id', 'email'],
                properties: { _id: { bsonType: 'objectId' }, email: { bsonType: 'string' } },
              },
            ],
          },
        },
      },
    });
  });
});
