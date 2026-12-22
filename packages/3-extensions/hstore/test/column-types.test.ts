import { defineContract, postgres18, postgresDriver } from '@internal/postgres/contract-builder';
import { describe, expect, it } from 'vitest';
import { hstore } from '../src/exports/column-types';
import hstorePack from '../src/exports/pack';

describe('hstore column type', () => {
  it('describes a pg/hstore@1 column', () => {
    expect(hstore()).toEqual({ codecId: 'pg/hstore@1' });
  });

  it('builds a column of the hstore/hstore data type', () => {
    const contract = defineContract(
      {
        requiredCapabilities: [...postgres18, ...postgresDriver],
        extensions: { hstore: hstorePack },
      },
      ({ field, model, type }) => ({
        models: {
          Item: model('Item', {
            fields: { id: field.column(type.Int()).id(), attributes: field.column(hstore()) },
          }).sql({ table: 'item' }),
        },
      }),
    );

    const [namespace] = Object.values(contract.storage.namespaces);
    expect(namespace?.entries.table?.['item']?.columns['attributes']).toMatchObject({
      dataType: 'hstore/hstore',
      codecId: 'pg/hstore@1',
    });
  });

  it('fails to build without the pack in extensions', () => {
    expect(() =>
      defineContract(
        { requiredCapabilities: [...postgres18, ...postgresDriver] },
        ({ field, model, type }) => ({
          models: {
            Item: model('Item', {
              fields: { id: field.column(type.Int()).id(), attributes: field.column(hstore()) },
            }).sql({ table: 'item' }),
          },
        }),
      ),
    ).toThrow('No codec "pg/hstore@1" is registered');
  });
});
