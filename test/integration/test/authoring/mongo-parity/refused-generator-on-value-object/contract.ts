import { defineContract } from '@internal/mongo/contract-builder';

export function buildContract() {
  return defineContract({}, ({ field, gen, model, type, valueObject }) => {
    const Line = valueObject('Line', {
      fields: { code: field.scalar(type.String()).onCreate(gen.uuid()) },
    });
    return {
      valueObjects: { Line },
      models: {
        Doc: model('Doc', {
          collection: 'docs',
          fields: {
            id: field.scalar(type.ObjectId()).mongo({ field: '_id' }),
            line: field.valueObject(Line),
          },
        }),
      },
    };
  });
}
