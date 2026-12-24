import { defineContract } from '@internal/mongo/contract-builder';

export function buildContract() {
  return defineContract({}, ({ field, gen, model, type }) => {
    const Task = model('Task', {
      collection: 'tasks',
      fields: {
        id: field.scalar(type.DateTime()).onCreate(gen.now()).mongo({ field: '_id' }),
        type: field.scalar(type.String()),
      },
      discriminator: { field: 'type', variants: { Bug: { value: 'bug' } } },
    });
    return {
      models: {
        Task,
        Bug: model('Bug', {
          base: Task,
          fields: { key: field.scalar(type.String()).mongo({ field: '_id' }) },
        }),
      },
    };
  });
}
