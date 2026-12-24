import { defineContract, field, model, type, valueObject } from '@internal/mongo/contract-builder';

export function buildContract() {
  const Key = valueObject('Key', { fields: { day: field.scalar(type.String()) } });
  return defineContract({
    valueObjects: { Key },
    models: {
      Total: model('Total', {
        collection: 'totals',
        fields: { key: field.valueObject(Key).optional().mongo({ field: '_id' }) },
      }),
    },
  });
}
