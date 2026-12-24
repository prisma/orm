import { defineContract, field, index, model, type } from '/home/dev/orca/workspaces/orm/missing-migration-error/packages/9-public/@prisma/orm-mongo/dist/contract-builder.mjs';
export default defineContract({ models: {
  M: model('M', { collection: 'm', controlPolicy: 'tolerated', fields: { id: field.scalar(type.ObjectId()).mongo({ field: '_id' }), t: field.scalar(type.DateTime()), meta: field.scalar(type.String()) },
    collectionOptions: { timeseries: { timeField: 't', metaField: 'meta', bucketMaxSpanSeconds: 7200, bucketRoundingSeconds: 7200 }, expireAfterSeconds: 3600 } }),
}});
