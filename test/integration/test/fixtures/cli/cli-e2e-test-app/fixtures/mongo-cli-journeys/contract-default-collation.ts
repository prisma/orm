import { defineContract, field, index, model, type } from '@internal/mongo/contract-builder';

const Person = model('Person', {
  collection: 'people',
  collectionOptions: { collation: { locale: 'en', strength: 2 } },
  fields: {
    _id: field.scalar(type.ObjectId()),
    email: field.scalar(type.String()),
    name: field.scalar(type.String()),
    city: field.scalar(type.String()),
    code: field.scalar(type.String()),
    bio: field.scalar(type.String()),
    team: field.scalar(type.String()),
  },
  indexes: [
    index({ email: 1 }, { unique: true }),
    index({ name: 1 }, { collation: { locale: 'fr' } }),
    index({ city: 1 }, { collation: { locale: 'en', strength: 2, caseLevel: false } }),
    index({ code: 1 }, { name: 'code_inherited' }),
    index({ code: 1 }, { name: 'code_simple', collation: { locale: 'simple' } }),
    index({ bio: 'text' }, { collation: { locale: 'simple' } }),
    index({ team: 'hashed' }),
  ],
});

export const contract = defineContract({
  models: { Person },
});
