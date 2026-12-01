import { expect, it } from 'vitest';
import { defineContract } from '../src/exports/contract-builder';
import { JsonNull } from '../src/exports/runtime';

it('authors JSON-null defaults into portable contract JSON', () => {
  const contract = defineContract({}, ({ model, field, type }) => ({
    models: {
      Defaults: model('Defaults', {
        fields: {
          id: field.column(type.Int()).id(),
          plain: field.column(type.PlainJson()).default(JsonNull),
          binary: field.column(type.Jsonb()).default(JsonNull),
          items: field
            .column(type.Jsonb())
            .many()
            .default([JsonNull, { nested: null }]),
        },
      }),
    },
  }));
  const columns = contract.storage.namespaces.public.entries.table.Defaults.columns;
  expect(columns.plain.default).toEqual({ kind: 'literal', value: null });
  expect(columns.binary.default).toEqual({ kind: 'literal', value: null });
  expect(columns.items.default).toEqual({ kind: 'literal', value: [null, { nested: null }] });
  expect(JSON.parse(JSON.stringify(columns))).toEqual(columns);
});
