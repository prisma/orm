import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020';
import { join } from 'pathe';
import { describe, expect, it } from 'vitest';
import { generateDataContractJsonSchema } from '../src/data-contract-json-schema';
import { validSqlContractJson } from './sql-contract-json-fixture';
import { storageWithNamespacedTables } from './storage-with-namespaced-tables';

const text = { kind: 'scalar', codecId: 'pg/text@1' };

const userTable = {
  columns: { id: { codecId: 'pg/text@1', dataType: 'pg/text', nullable: false, many: false } },
  primaryKey: { columns: ['id'] },
  uniques: [],
  indexes: [],
  foreignKeys: [],
};

const checkedInSchemaPath = join(import.meta.dirname, '..', 'schemas', 'data-contract-sql-v1.json');

function compileGeneratedSchema() {
  const ajv = new Ajv2020({ strict: false });
  return ajv.compile(generateDataContractJsonSchema());
}

describe('data contract JSON schema', () => {
  it('accepts omitted cardinality on model and value-object fields', () => {
    const validate = new Ajv2020({ strict: false }).compile(
      JSON.parse(readFileSync(checkedInSchemaPath, 'utf8')),
    );
    const field = { type: { kind: 'scalar', codecId: 'pg/text@1' }, nullable: false };
    const contract = validSqlContractJson({
      domain: {
        namespaces: {
          unbound: {
            models: {
              User: {
                storage: { namespaceId: 'unbound', table: 'User', fields: {} },
                fields: { name: field },
              },
            },
          },
        },
      },
      storage: {
        storageHash: 'test',
        namespaces: {
          unbound: {
            id: 'unbound',
            entries: {
              table: { User: userTable },
              valueObject: { Address: { fields: { city: field } } },
            },
          },
        },
      },
    });
    expect({ valid: validate(contract), errors: validate.errors }).toEqual({
      valid: true,
      errors: null,
    });
  });

  describe.each(['domain field', 'storage column'])('%s many metadata', (location) => {
    it.each([
      { many: false, valid: true },
      { many: { elementNullable: false }, valid: true },
      { many: { elementNullable: true }, valid: true },
      { many: { elementNullable: false, elementNullabe: true }, valid: false },
      { many: {}, valid: false },
      { many: { elementNullable: 'false' }, valid: false },
    ])('validates $many as $valid', ({ many, valid }) => {
      const validate = new Ajv2020({ strict: false }).compile(
        JSON.parse(readFileSync(checkedInSchemaPath, 'utf8')),
      );
      const contract = validSqlContractJson(
        location === 'domain field'
          ? {
              models: {
                User: {
                  storage: { namespaceId: 'unbound', table: 'User', fields: {} },
                  fields: { tags: { type: text, nullable: false, many } },
                },
              },
            }
          : {
              storage: storageWithNamespacedTables({
                storageHash: 'test',
                tables: {
                  User: {
                    columns: {
                      tags: { codecId: 'pg/text@1', dataType: 'pg/text', nullable: false, many },
                    },
                    uniques: [],
                    indexes: [],
                    foreignKeys: [],
                  },
                },
              }),
            },
      );
      expect(validate(contract)).toBe(valid);
    });
  });

  it('checked-in schemas/data-contract-sql-v1.json matches the generated output', () => {
    const checkedIn = JSON.parse(readFileSync(checkedInSchemaPath, 'utf8'));
    expect(checkedIn).toEqual(generateDataContractJsonSchema());
  });

  it('accepts a valid contract envelope including wire-only keys', () => {
    const validate = compileGeneratedSchema();
    const contract = {
      $schema: '../../schemas/data-contract-sql-v1.json',
      ...validSqlContractJson(),
      _generated: { warning: 'generated file' },
    };
    expect({ valid: validate(contract), errors: validate.errors }).toEqual({
      valid: true,
      errors: null,
    });
  });

  it('accepts columns with many, control, valueSet, default, and table checks', () => {
    const validate = compileGeneratedSchema();
    const contract = validSqlContractJson({
      storage: storageWithNamespacedTables({
        storageHash: 'test',
        tables: {
          User: {
            columns: {
              id: { codecId: 'pg/text@1', dataType: 'pg/text', nullable: false, many: false },
              tags: {
                codecId: 'pg/text@1',
                dataType: 'pg/text',
                nullable: false,
                many: { elementNullable: false },
              },
              status: {
                codecId: 'pg/text@1',
                dataType: 'pg/text',
                nullable: false,
                control: 'managed',
                valueSet: {
                  plane: 'storage',
                  namespaceId: 'unbound',
                  entityKind: 'valueSet',
                  entityName: 'user_status',
                },
                default: { kind: 'literal', value: 'active' },
              },
            },
            primaryKey: { columns: ['id'] },
            uniques: [],
            indexes: [],
            foreignKeys: [],
            control: 'managed',
            checks: [{ name: 'user_status_check', expression: "status IN ('active')" }],
          },
        },
      }),
    });
    expect({ valid: validate(contract), errors: validate.errors }).toEqual({
      valid: true,
      errors: null,
    });
  });

  it.each([
    {
      kind: 'a bare and an ordered column',
      columns: ['id', { name: 'score', direction: 'desc' }],
      valid: true,
    },
    {
      kind: 'a column that only sets nulls',
      columns: [{ name: 'score', nulls: 'first' }],
      valid: true,
    },
    { kind: 'an object column with only a name', columns: [{ name: 'score' }], valid: false },
    {
      kind: 'an object column with an unknown key',
      columns: [{ name: 'score', direction: 'desc', collate: 'C' }],
      valid: false,
    },
  ])('index columns: $kind', ({ columns, valid }) => {
    const validate = compileGeneratedSchema();
    const contract = validSqlContractJson({
      storage: storageWithNamespacedTables({
        storageHash: 'test',
        tables: {
          User: {
            columns: {
              id: { codecId: 'pg/text@1', dataType: 'pg/text', nullable: false },
              score: { codecId: 'pg/text@1', dataType: 'pg/text', nullable: false },
            },
            primaryKey: { columns: ['id'] },
            uniques: [],
            indexes: [{ name: 'user_score_idx', columns, unique: false }],
            foreignKeys: [],
          },
        },
      }),
    });
    expect(validate(contract)).toBe(valid);
  });

  it('rejects a column with an unknown property', () => {
    const validate = compileGeneratedSchema();
    const contract = validSqlContractJson({
      storage: storageWithNamespacedTables({
        storageHash: 'test',
        tables: {
          User: {
            columns: {
              id: {
                codecId: 'pg/text@1',
                dataType: 'pg/text',
                nullable: false,
                noSuchColumnField: true,
              },
            },
            primaryKey: { columns: ['id'] },
            uniques: [],
            indexes: [],
            foreignKeys: [],
          },
        },
      }),
    });
    expect(validate(contract)).toBe(false);
  });

  it.each([
    { kind: 'a scalar', member: { nullable: false, type: text }, valid: true },
    {
      kind: 'a union',
      member: { nullable: false, type: { kind: 'union', members: [text] } },
      valid: false,
    },
    { kind: 'a dictionary', member: { nullable: false, type: text, dict: true }, valid: false },
  ])('validates a storage value object member that is $kind as $valid', ({ member, valid }) => {
    const validate = new Ajv2020({ strict: false }).compile(
      JSON.parse(readFileSync(checkedInSchemaPath, 'utf8')),
    );
    const contract = validSqlContractJson({
      storage: {
        storageHash: 'test',
        namespaces: {
          unbound: {
            id: 'unbound',
            entries: { table: {}, valueObject: { Shape: { fields: { either: member } } } },
          },
        },
      },
    });
    expect(validate(contract)).toBe(valid);
  });

  it('accepts pack-contributed entry kinds as generic entity maps', () => {
    const validate = compileGeneratedSchema();
    const contract = validSqlContractJson({
      storage: {
        storageHash: 'test',
        namespaces: {
          unbound: {
            id: 'unbound',
            entries: {
              table: {},
              rls: { User: { kind: 'rls', tableName: 'User', enabled: true } },
            },
          },
        },
      },
    });
    expect({ valid: validate(contract), errors: validate.errors }).toEqual({
      valid: true,
      errors: null,
    });
  });

  describe('a model read from a view', () => {
    const validate = compileGeneratedSchema();
    const withView = (storage: Record<string, unknown>, view: Record<string, unknown> = {}) =>
      validSqlContractJson({
        domain: {
          namespaces: {
            unbound: { models: { Totals: { storage: { namespaceId: 'unbound', ...storage } } } },
          },
        },
        storage: {
          storageHash: 'test',
          namespaces: {
            unbound: {
              id: 'unbound',
              entries: {
                table: {},
                view: {
                  totals: {
                    columns: { id: userTable.columns.id },
                    uniqueKeys: [{ columns: ['id'] }],
                    control: 'external',
                    ...view,
                  },
                },
              },
            },
          },
        },
      });

    it('is accepted with its view', () => {
      validate(withView({ view: 'totals', fields: {} }));
      expect(validate.errors).toBeNull();
    });

    it.each([
      ['both a table and a view', { table: 'totals', view: 'totals', fields: {} }, {}],
      ['a view Prisma manages', { view: 'totals', fields: {} }, { control: 'managed' }],
      ['a view with indexes', { view: 'totals', fields: {} }, { indexes: [] }],
    ])('is refused with %s', (_, storage, view) => {
      expect(validate(withView(storage, view))).toBe(false);
    });
  });
});
