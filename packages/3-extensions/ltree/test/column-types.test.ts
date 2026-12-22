import { defineContract, postgres18, postgresDriver } from '@internal/postgres/contract-builder';
import { describe, expect, it } from 'vitest';
import { ltreeColumn } from '../src/core/codecs';
import { ltree } from '../src/exports/column-types';
import ltreePack from '../src/exports/pack';

describe('ltree column type', () => {
  it('describes a pg/ltree@1 column', () => {
    expect(ltree()).toEqual({ codecId: 'pg/ltree@1' });
  });

  it('describes a pg/ltree@1 column through the codec column helper', () => {
    expect(ltreeColumn()).toMatchObject({ codecId: 'pg/ltree@1' });
  });

  it('builds a column of the ltree/ltree data type', () => {
    const contract = defineContract(
      {
        requiredCapabilities: [...postgres18, ...postgresDriver],
        extensions: { ltree: ltreePack },
      },
      ({ field, model, type }) => ({
        models: {
          Category: model('Category', {
            fields: { id: field.column(type.Int()).id(), path: field.column(ltree()) },
          }).sql({ table: 'category' }),
        },
      }),
    );

    const [namespace] = Object.values(contract.storage.namespaces);
    expect(namespace?.entries.table?.['category']?.columns['path']).toMatchObject({
      dataType: 'ltree/ltree',
      codecId: 'pg/ltree@1',
    });
  });

  it('fails to build without the pack in extensions', () => {
    expect(() =>
      defineContract(
        { requiredCapabilities: [...postgres18, ...postgresDriver] },
        ({ field, model, type }) => ({
          models: {
            Category: model('Category', {
              fields: { id: field.column(type.Int()).id(), path: field.column(ltree()) },
            }).sql({ table: 'category' }),
          },
        }),
      ),
    ).toThrow('No codec "pg/ltree@1" is registered');
  });
});
