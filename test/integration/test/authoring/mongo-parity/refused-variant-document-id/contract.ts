import { defineContract, field, model, type } from '@internal/mongo/contract-builder';

export function buildContract() {
  const Task = model('Task', {
    collection: 'tasks',
    fields: { type: field.scalar(type.String()) },
    discriminator: { field: 'type', variants: { Bug: { value: 'bug' } } },
  });
  return defineContract({
    models: {
      Task,
      Bug: model('Bug', {
        base: Task,
        fields: { code: field.scalar(type.String()).mongo({ field: '_id' }) },
      }),
    },
  });
}
