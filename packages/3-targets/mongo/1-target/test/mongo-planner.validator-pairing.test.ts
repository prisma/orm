import { describe, expect, it } from 'vitest';
import {
  contract,
  type FieldTypeSpec,
  type ModelSpec,
  plan,
  planned,
  schemaCollection,
} from './mongo-statement-fixtures';

type Types = Readonly<Record<string, 'string' | 'int' | 'long'>>;

const CODEC = { string: 'mongo/string@1', int: 'mongo/int32@1', long: 'mongo/int64@1' };

function closedSchema(types: Types) {
  return {
    bsonType: 'object',
    required: ['_id', ...Object.keys(types)],
    properties: {
      _id: { bsonType: 'objectId' },
      ...Object.fromEntries(
        Object.entries(types).map(([field, bsonType]) => [field, { bsonType }]),
      ),
    },
    additionalProperties: false,
  };
}

function schemaOf(models: Readonly<Record<string, Types>>) {
  const schemas = Object.keys(models)
    .sort()
    .map((name) => closedSchema(models[name] ?? {}));
  return schemas.length === 1 ? closedSchema(Object.values(models)[0] ?? {}) : { anyOf: schemas };
}

/** The plan of `db update` for collection `items` when the saved contract is missing. */
function planWithoutOrigin(
  from: Readonly<Record<string, Types>>,
  to: Readonly<Record<string, Types>>,
) {
  const models = Object.fromEntries(
    Object.entries(to).map(([name, types]): [string, ModelSpec] => [
      name,
      {
        collection: 'items',
        fields: ['_id', ...Object.keys(types)],
        types: {
          _id: { codecId: 'mongo/objectId@1' },
          ...Object.fromEntries(
            Object.entries(types).map(([field, type]): [string, FieldTypeSpec] => [
              field,
              { codecId: CODEC[type] },
            ]),
          ),
        },
      },
    ]),
  );
  const { labels, dataLoss } = planned(
    plan({
      from: null,
      to: contract('to', models, { items: { jsonSchema: schemaOf(to) } }),
      schema: [schemaCollection('items', { jsonSchema: schemaOf(from) })],
    }),
  );
  return { labels, dataLoss };
}

describe('MongoMigrationPlanner, several root models in a collection and no origin contract', () => {
  const member: Types = { name: 'string', level: 'int' };
  const ticket: Types = { title: 'string', level: 'string' };

  it('plans nothing when a renamed model changes the order of the models', () => {
    expect(
      planWithoutOrigin({ Member: member, Ticket: ticket }, { Member: member, Issue: ticket }),
    ).toEqual({ labels: [], dataLoss: [] });
  });

  it('claims no field change when one model is removed and another added', () => {
    expect(
      planWithoutOrigin(
        { Member: member, Ticket: ticket },
        { Member: member, Audit: { level: 'long', at: 'string' } },
      ),
    ).toEqual({
      labels: ['Update validator on items (changed: level; added: at; removed: title)'],
      dataLoss: [],
    });
  });

  it('claims no field change of a model that is removed beside an unchanged one', () => {
    expect(planWithoutOrigin({ Member: member, Ticket: ticket }, { Member: member })).toEqual({
      labels: ['Update validator on items (changed: level; removed: title)'],
      dataLoss: [],
    });
  });

  it('fills no field of a model it cannot find in the origin', () => {
    expect(planWithoutOrigin({ Member: member }, { Member: member, Ticket: ticket })).toEqual({
      labels: ['Update validator on items (changed: level; added: title)'],
      dataLoss: [],
    });
  });

  it("does not read a change of a model as one of another that has the first one's fields", () => {
    const small: Types = { name: 'string' };
    const large: Types = { name: 'string', level: 'int' };

    expect([
      planWithoutOrigin(
        { Small: small, Large: large },
        { Small: { name: 'string', level: 'string' }, Large: large },
      ),
      planWithoutOrigin(
        { Small: small, Large: large },
        { Small: small, Large: { ...large, note: 'string' } },
      ),
    ]).toEqual([
      { labels: ['Update validator on items (changed: level)'], dataLoss: [] },
      { labels: ['Update validator on items (added: note)'], dataLoss: [] },
    ]);
  });

  it('casts a field of the only model the documents can belong to when another model is added', () => {
    expect(
      planWithoutOrigin(
        { Member: member },
        { Member: { ...member, level: 'long' }, Audit: { at: 'string' } },
      ).labels,
    ).toEqual([
      'Cast field level in collection items from int to long',
      'Update validator on items (changed: level; added: at)',
    ]);
  });
});
