import { defineContract, field, index, model, type } from '/home/dev/orca/workspaces/orm/missing-migration-error/packages/9-public/@prisma/orm-mongo/dist/contract-builder.mjs';
const id = () => field.scalar(type.ObjectId()).mongo({ field: '_id' });
export default defineContract({ models: {
  Loc: model('Loc', { collection: 'loc', fields: { id: id(), p: field.scalar(type.Bson()), a: field.scalar(type.Int()), old: field.scalar(type.DateTime()) },
    indexes: [ index({ p: '2d' }, { bits: 20, min: -100, max: 100 }), index({ a: 1 }, { hidden: true, name: 'a_hidden' }) ],
    collectionOptions: { storageEngine: { wiredTiger: { configString: 'block_compressor=zstd' } }, clusteredIndex: { key: { _id: 1 }, unique: true, name: 'cl' }, expireAfterSeconds: 3600 } }),
}});
