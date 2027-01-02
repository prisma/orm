import { defineContract, field, index, model, type } from '@internal/mongo/contract-builder';

const Post = model('Post', {
  collection: 'posts',
  controlPolicy: 'tolerated',
  fields: {
    _id: field.scalar(type.ObjectId()),
    slug: field.scalar(type.String()),
  },
  indexes: [index({ slug: 1 }, { unique: true })],
});

export const contract = defineContract({
  models: { Post },
});
