print(`MongoDB ${db.version()}`);
const attempt = (label, keys, options) => {
  db.c.drop();
  try {
    print(`${label}: created ${db.c.createIndex(keys, options)}`);
  } catch (e) {
    print(`${label}: refused ${e.code} ${e.message.slice(0, 160)}`);
  }
};
const filter = { partialFilterExpression: { kind: 'bug' } };
attempt('sparse and a filter', { a: 1 }, { sparse: true, ...filter });
attempt('sparse: false and a filter', { a: 1 }, { sparse: false, ...filter });
attempt('unique, sparse and a filter', { 'a.b': 1 }, { unique: true, sparse: true, ...filter });
attempt('unique hashed', { a: 'hashed' }, { unique: true });
attempt('unique text', { a: 'text' }, { unique: true });
attempt('unique 2dsphere', { a: '2dsphere' }, { unique: true });
attempt('unique 2d', { a: '2d' }, { unique: true });
attempt('expireAfterSeconds on two fields', { a: 1, b: 1 }, { expireAfterSeconds: 10 });
attempt('expireAfterSeconds on _id', { _id: 1, a: 1 }, { expireAfterSeconds: 10 });
attempt('hashed with a collation', { a: 'hashed' }, { collation: { locale: 'en' } });
attempt('text with a collation', { a: 'text' }, { collation: { locale: 'en' } });
attempt('text with the collation simple', { a: 'text' }, { collation: { locale: 'simple' } });
const inCollated = (label, options) => {
  db.c.drop();
  db.createCollection('c', { collation: { locale: 'en' } });
  try {
    print(`${label}: created ${db.c.createIndex({ a: 'text' }, options)}`);
  } catch (e) {
    print(`${label}: refused ${e.code} ${e.message.slice(0, 160)}`);
  }
};
inCollated('text without a collation in a collection with one', {});
inCollated('text with simple in a collection with one', { collation: { locale: 'simple' } });
