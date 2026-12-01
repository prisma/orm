import { defineContract } from '../../src/exports/contract-builder';

export const updateExpressionContract = defineContract({}, ({ model, field, type, rel }) => {
  const AtomicTenant = model('AtomicTenant', {
    fields: { id: field.column(type.Int()).id(), name: field.column(type.Text()) },
  });
  const AtomicCounter = model('AtomicCounter', {
    fields: {
      id: field.column(type.Int()).id(),
      tenantId: field.column(type.Int()),
      value: field.column(type.Int()),
      balance: field.column(type.BigInt()),
      label: field.column(type.Text()),
      payload: field.column(type.Jsonb()).optional(),
      tags: field.column(type.Text()).many(),
      looseTags: field.column(type.Text()).many({ elementsNullable: true }),
    },
    relations: { tenant: rel.belongsTo(AtomicTenant, { from: 'tenantId', to: 'id' }) },
  });
  return { models: { AtomicTenant, AtomicCounter } };
});
