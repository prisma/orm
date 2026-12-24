print(`MongoDB ${db.version()}`);
const step = (label, f) => {
  try {
    const r = f();
    print(`${label}: ${r === undefined ? 'ok' : EJSON.stringify(r)}`);
  } catch (e) {
    print(`${label}: ERROR ${e.code ?? ''} ${e.message.slice(0, 150)}`);
  }
};
const insertAll = (docs) =>
  docs.map((d) => {
    try {
      db.c.insertOne(d);
      return 'stored';
    } catch (e) {
      return `refused ${e.code}`;
    }
  });
const fresh = (keys, options) => {
  db.c.drop();
  db.c.createIndex(keys, options);
};
const plan = (filter) => {
  const p = JSON.stringify(db.c.find(filter).explain().queryPlanner.winningPlan);
  return /IXSCAN|EXPRESS_IXSCAN/.test(p) ? 'index' : 'whole collection';
};

print('-- a unique index on a field of an embedded document: which second document is refused');
const twice = {
  'address missing': {},
  'address null': { address: null },
  'city missing': { address: {} },
  'city null': { address: { city: null } },
  'same city': { address: { city: 'Rome' } },
};
for (const [name, doc] of Object.entries(twice)) {
  step(`plain, ${name}`, () => {
    fresh({ 'address.city': 1 }, { unique: true });
    return insertAll([{ ...doc }, { ...doc }]);
  });
  step(`filter $gte '', ${name}`, () => {
    fresh(
      { 'address.city': 1 },
      { unique: true, partialFilterExpression: { 'address.city': { $gte: '' } } },
    );
    return insertAll([{ ...doc }, { ...doc }]);
  });
}
print('-- the same through a list of embedded documents');
const lists = {
  'items missing': {},
  'items empty': { items: [] },
  'item without sku': { items: [{}] },
  'item with null': { items: [{ sku: null }] },
  'same sku in two documents': { items: [{ sku: 'a' }] },
  'one sku and one without': { items: [{ sku: `x${Math.random()}` }, {}] },
};
for (const [name, doc] of Object.entries(lists)) {
  step(`plain, ${name}`, () => {
    fresh({ 'items.sku': 1 }, { unique: true });
    return insertAll([{ ...doc }, { ...doc }]);
  });
  step(`filter $gte '', ${name}`, () => {
    fresh(
      { 'items.sku': 1 },
      { unique: true, partialFilterExpression: { 'items.sku': { $gte: '' } } },
    );
    return insertAll([{ ...doc }, { ...doc }]);
  });
}
step('filter: a,null beside b,null (different skus, one item without each)', () => {
  fresh(
    { 'items.sku': 1 },
    { unique: true, partialFilterExpression: { 'items.sku': { $gte: '' } } },
  );
  return insertAll([{ items: [{ sku: 'a' }, {}] }, { items: [{ sku: 'b' }, {}] }]);
});
step('plain: one document repeats a sku in its own list', () => {
  fresh({ 'items.sku': 1 }, { unique: true });
  return insertAll([{ items: [{ sku: 'a' }, { sku: 'a' }] }]);
});
step('plain, top-level list, two empty lists', () => {
  fresh({ tags: 1 }, { unique: true });
  return insertAll([{ tags: [] }, { tags: [] }]);
});
step('filter, top-level list, a,null beside b,null', () => {
  fresh({ tags: 1 }, { unique: true, partialFilterExpression: { tags: { $gte: '' } } });
  return insertAll([{ tags: ['a', null] }, { tags: ['b', null] }]);
});
step('filter: a list with a null element: a,null beside b,null', () => {
  fresh(
    { 'items.sku': 1 },
    { unique: true, partialFilterExpression: { 'items.sku': { $gte: '' } } },
  );
  return insertAll([{ items: [{ sku: 'a' }, null] }, { items: [{ sku: 'b' }, null] }]);
});
step('filter: a list below a list, one of them empty', () => {
  fresh(
    { 'orders.items.sku': 1 },
    { unique: true, partialFilterExpression: { 'orders.items.sku': { $gte: '' } } },
  );
  return insertAll([
    { orders: [{ items: [] }, { items: [{ sku: 'a' }] }] },
    { orders: [{ items: [] }, { items: [{ sku: 'b' }] }] },
  ]);
});
step('filter: an optional document below a list, one without it', () => {
  fresh(
    { 'items.detail.code': 1 },
    { unique: true, partialFilterExpression: { 'items.detail.code': { $gte: '' } } },
  );
  return insertAll([
    { items: [{}, { detail: { code: 'a' } }] },
    { items: [{}, { detail: { code: 'b' } }] },
  ]);
});
print('-- which queries use the filtered index');
fresh(
  { 'address.city': 1 },
  { unique: true, partialFilterExpression: { 'address.city': { $gte: '' } } },
);
insertAll([{ address: { city: 'Rome' } }, {}]);
step('equality', () => plan({ 'address.city': 'Rome' }));
step('in', () => plan({ 'address.city': { $in: ['Rome', 'Oslo'] } }));
fresh({ 'items.sku': 1 }, { unique: true, partialFilterExpression: { 'items.sku': { $gte: '' } } });
insertAll([{ items: [{ sku: 'a' }] }, {}]);
step('equality through a list', () => plan({ 'items.sku': 'a' }));
step('elemMatch through a list', () => plan({ items: { $elemMatch: { sku: 'a' } } }));

print('-- two lists in one index');
step('create', () => {
  fresh({ 'items.sku': 1, tags: 1 }, {});
  return insertAll([{ items: [{ sku: 'a' }], tags: ['x'] }, { items: [{ sku: 'a' }] }]);
});
step('two fields of one list', () => {
  fresh({ 'items.sku': 1, 'items.qty': 1 }, {});
  return insertAll([
    {
      items: [
        { sku: 'a', qty: 1 },
        { sku: 'b', qty: 2 },
      ],
    },
  ]);
});
step('hashed through a list', () => {
  fresh({ 'items.sku': 'hashed' }, {});
  return insertAll([{ items: [{ sku: 'a' }] }]);
});
step('text through a list', () => {
  db.c.drop();
  db.c.createIndex({ 'items.note': 'text' }, { weights: { 'items.note': 5 } });
  insertAll([{ items: [{ note: 'red apple' }] }]);
  return db.c.find({ $text: { $search: 'apple' } }).count();
});
step('wildcard below a path', () => {
  fresh({ 'address.geo.$**': 1 }, {});
  return db.c.getIndexes().map((i) => i.name);
});
step('a field and one inside it', () => {
  fresh({ address: 1, 'address.city': 1 }, {});
  return db.c.getIndexes().map((i) => i.name);
});
print('-- the default name');
step('names', () => {
  db.c.drop();
  return [db.c.createIndex({ 'address.city': 1 }), db.c.createIndex({ 'items.sku': -1, tags: 1 })];
});
print('-- an index on _id alone');
for (const [keys, options] of [
  [{ _id: 1 }, {}],
  [{ _id: 1 }, { name: 'C_id_idx' }],
  [{ _id: 1 }, { unique: true }],
  [{ _id: 1 }, { name: 'x', unique: true }],
  [{ _id: -1 }, {}],
  [{ _id: 'hashed' }, {}],
  [{ _id: 1 }, { partialFilterExpression: { a: 1 }, name: 'p' }],
  [{ _id: 1, a: 1 }, {}],
])
  step(`${EJSON.stringify(keys)} ${EJSON.stringify(options)}`, () => {
    db.c.drop();
    db.createCollection('c');
    db.c.createIndex(keys, options);
    return db.c.getIndexes().map((i) => i.name);
  });

print('-- a unique sparse index on a path, without a filter: which second document is refused');
const sparseCases = {
  'second.city': [{}, { second: null }, { second: {} }, { second: { city: null } }],
  'items.sku': [{}, { items: [] }, { items: [{}] }, { items: [{ sku: null }] }],
  'orders.items.sku': [{ orders: [] }, { orders: [{ items: [] }] }],
  'items.tags': [{ items: [{ tags: [] }] }],
  tags: [{}, { tags: [] }],
};
for (const [path, docs] of Object.entries(sparseCases)) {
  for (const doc of docs) {
    step(`sparse ${path}, ${EJSON.stringify(doc)}`, () => {
      fresh({ [path]: 1 }, { unique: true, sparse: true });
      return insertAll([{ ...doc }, { ...doc }]);
    });
  }
}
step('sparse items.sku, one item without a sku beside a different one', () => {
  fresh({ 'items.sku': 1 }, { unique: true, sparse: true });
  return insertAll([{ items: [{ sku: 'a' }, {}] }, { items: [{ sku: 'b' }, {}] }]);
});
step('sparse name and items.sku, one name and no items', () => {
  fresh({ name: 1, 'items.sku': 1 }, { unique: true, sparse: true });
  return insertAll([
    { name: 'a', items: [] },
    { name: 'a', items: [] },
  ]);
});

print('-- an index on _id alone in a time-series and a clustered collection');
const kinds = {
  'time-series': { timeseries: { timeField: 'at' } },
  clustered: { clusteredIndex: { key: { _id: 1 }, unique: true } },
};
for (const [kind, options] of Object.entries(kinds)) {
  for (const [keys, indexOptions] of [
    [undefined, undefined],
    [{ _id: 1 }, {}],
    [{ _id: -1 }, {}],
    [{ _id: 1 }, { unique: true }],
    [{ _id: 1 }, { sparse: true }],
  ]) {
    const label = keys ? `${EJSON.stringify(keys)} ${EJSON.stringify(indexOptions)}` : 'no index';
    step(`${kind}, ${label}`, () => {
      db.c.drop();
      db.createCollection('c', options);
      if (keys) db.c.createIndex(keys, indexOptions);
      return db.c.getIndexes();
    });
  }
}

print('-- a hashed index on a list, or on a path through one');
const hashedCases = {
  tags: [{}, { tags: null }, { tags: [] }, { tags: ['a'] }],
  'items.sku': [{}, { items: null }, { items: [] }, { items: [{ sku: 'a' }] }],
  'address.tags': [{ address: null }, { address: { tags: [] } }],
};
for (const [path, docs] of Object.entries(hashedCases)) {
  step(`hashed ${path}, ${docs.map((doc) => EJSON.stringify(doc)).join(' | ')}`, () => {
    fresh({ [path]: 'hashed' }, {});
    return insertAll(docs.map((doc) => ({ ...doc })));
  });
}
step('hashed tags with a filter that leaves the document out', () => {
  fresh({ tags: 'hashed' }, { partialFilterExpression: { kind: 'a' } });
  return insertAll([
    { kind: 'b', tags: [] },
    { kind: 'a', tags: [] },
  ]);
});

print('-- a unique sparse index on a path through a list with a null element');
for (const docs of [
  [{ items: [null] }, { items: [null] }],
  [{ items: [{ sku: 'a' }, null] }, { items: [{ sku: 'b' }, null] }],
]) {
  step(`sparse items.sku, ${docs.map((doc) => EJSON.stringify(doc)).join(' | ')}`, () => {
    fresh({ 'items.sku': 1 }, { unique: true, sparse: true });
    return insertAll(docs.map((doc) => ({ ...doc })));
  });
}

print(
  '-- filters that leave out a document without a value: two without one, two with the same, and equality',
);
const filters = {
  'text, $gte ""': [{ $gte: '' }, 'x'],
  'boolean, $gte false': [{ $gte: false }, true],
  'int, $gte -1e308': [{ $gte: -1e308 }, NumberInt(5)],
  'long, $gte -1e308': [{ $gte: -1e308 }, NumberLong('9007199254740993')],
  'double, $gte -1e308': [{ $gte: -1e308 }, 1.5],
  'decimal, $gte -1e308': [{ $gte: -1e308 }, NumberDecimal('1.5')],
  'date, $type date': [{ $type: 'date' }, new Date(0)],
  'ObjectId, $type objectId': [{ $type: 'objectId' }, new ObjectId('6500000000000000000000aa')],
};
for (const [label, [filter, value]] of Object.entries(filters)) {
  step(label, () => {
    fresh({ 'a.b': 1 }, { unique: true, partialFilterExpression: { 'a.b': filter } });
    const stored = insertAll([
      { a: { b: null } },
      { a: { b: null } },
      { a: { b: value } },
      { a: { b: value } },
    ]);
    return [...stored, plan({ 'a.b': value })];
  });
}
step('text at the end of a path to a list, $gte "": two empty lists, two with one element', () => {
  fresh({ 'a.b': 1 }, { unique: true, partialFilterExpression: { 'a.b': { $gte: '' } } });
  return insertAll([{ a: { b: [] } }, { a: { b: [] } }, { a: { b: ['x'] } }, { a: { b: ['x'] } }]);
});

print(
  '-- a unique sparse index on a path with a gap below a list: one element with a value, one without',
);
const gaps = {
  'items.detail.code': [
    [{}, { detail: { code: 'a' } }],
    [{ detail: null }, { detail: { code: 'a' } }],
  ],
  'items.parts.code': [
    [{ parts: [] }, { parts: [{ code: 'a' }] }],
    [{ parts: [{ code: 'a' }, null] }],
  ],
  'items.sku': [[{ sku: 'a' }, { sku: null }]],
};
for (const [path, cases] of Object.entries(gaps)) {
  for (const items of cases) {
    step(`sparse ${path}, ${EJSON.stringify(items)} and the same with another value`, () => {
      fresh({ [path]: 1 }, { unique: true, sparse: true });
      const other = JSON.parse(JSON.stringify(items).replace('"a"', '"b"'));
      return insertAll([{ items }, { items: other }]);
    });
  }
}
