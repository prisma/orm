import {
  defineContract,
  field,
  index,
  model,
  type,
  valueObject,
} from '@internal/mongo/contract-builder';

const Body = valueObject('Body', { fields: { text: field.scalar(type.String()) } });

const Note = model('Note', {
  collection: 'notes',
  fields: { _id: field.scalar(type.ObjectId()), body: field.valueObject(Body) },
  collectionOptions: { collation: { locale: 'en' } },
  indexes: [index({ 'body.text': 'text' }, { collation: { locale: 'simple' } })],
});

export const contract = defineContract({ models: { Note }, valueObjects: { Body } });
