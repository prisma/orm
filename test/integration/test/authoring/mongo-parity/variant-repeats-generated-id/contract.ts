import { defineContract } from '@internal/mongo/contract-builder';

export const contract = defineContract({}, ({ field, gen, model, rel, type }) => {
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
        fields: { id: field.scalar(type.DateTime()).mongo({ field: '_id' }) },
        relations: { notes: rel.hasMany('Note', { from: 'id', to: 'bugId' }) },
      }),
      Note: model('Note', {
        collection: 'notes',
        fields: {
          id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
          bugId: field.scalar(type.DateTime()),
        },
        relations: { bug: rel.belongsTo('Bug', { from: 'bugId', to: 'id' }) },
      }),
    },
  };
});
