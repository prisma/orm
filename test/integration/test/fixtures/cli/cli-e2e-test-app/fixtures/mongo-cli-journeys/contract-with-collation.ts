import { defineContract, field, model, type } from '@internal/mongo/contract-builder';

const Word = model('Word', {
  collection: 'words',
  fields: {
    _id: field.scalar(type.ObjectId()),
    text: field.scalar(type.String()),
  },
  collectionOptions: { collation: { locale: 'en', alternate: 'shifted' } },
});

export const contract = defineContract({
  models: { Word },
});
