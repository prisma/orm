import { defineContract } from '../../src/exports/contract-builder';

export const jsonNullContract = defineContract({}, ({ model, field, type }) => ({
  models: {
    JsonNullProbe: model('JsonNullProbe', {
      fields: {
        id: field.column(type.Int()).id(),
        required: field.column(type.Jsonb()),
        payload: field.column(type.Jsonb()).optional(),
        plain: field.column(type.PlainJson()).optional(),
        items: field.column(type.Jsonb()).many({ elementsNullable: true }),
      },
    }),
  },
}));
