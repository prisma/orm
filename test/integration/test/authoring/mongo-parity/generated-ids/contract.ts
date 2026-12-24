import { defineContract } from '@internal/mongo/contract-builder';

export const contract = defineContract({}, ({ field, gen, model, type }) => {
  const text = field.scalar(type.String());
  const id = text.mongo({ field: '_id' });
  return {
    models: {
      Uuid: model('Uuid', {
        collection: 'uuids',
        fields: {
          id: id.onCreate(gen.uuid()),
          sortable: text.onCreate(gen.uuid(7)),
          explicit: text.optional().onCreate(gen.uuid(4)).mongo({ field: 'explicit_uuid' }),
        },
      }),
      Cuid: model('Cuid', {
        collection: 'cuids',
        fields: { id: id.onCreate(gen.cuid(2)), token: text.onCreate(gen.nanoid(32)) },
      }),
      Ulid: model('Ulid', {
        collection: 'ulids',
        fields: {
          id: id.onCreate(gen.ulid()),
          revision: text.onCreate(gen.ksuid()).onUpdate(gen.ksuid()),
        },
      }),
      Nanoid: model('Nanoid', {
        collection: 'nanoids',
        fields: { id: id.onCreate(gen.nanoid()), slug: text.onCreate(gen.nanoid(8)) },
      }),
    },
  };
});
