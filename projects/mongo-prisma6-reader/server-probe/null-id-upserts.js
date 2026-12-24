const out = [db.version()];
const t = (n, f) => {
  db.c.deleteMany({});
  try {
    db.c.updateOne(f, { $set: { a: 1 } }, { upsert: true });
    const d = db.c.findOne();
    out.push(n + '=' + (d._id === null ? 'NULL' : d._id.constructor.name));
  } catch (e) {
    out.push(n + ' ERR ' + e.message.slice(0, 40));
  }
};
t('eq', { _id: null });
t('in[n]', { _id: { $in: [null] } });
t('in[n,n]', { _id: { $in: [null, null] } });
t('in[n,x]', { _id: { $in: [null, 'x'] } });
t('all[n]', { _id: { $all: [null] } });
t('or[n,n]', { $or: [{ _id: null }, { _id: null }] });
t('nor[ne n]', { $nor: [{ _id: { $ne: null } }] });
t('not ne', { _id: { $not: { $ne: null } } });
t('gte n', { _id: { $gte: null } });
t('gte-lte n', { _id: { $gte: null, $lte: null } });
t('exists false', { _id: { $exists: false } });
t('type null', { _id: { $type: 10 } });
t('expr eq', { $expr: { $eq: ['$_id', null] } });
t('elemMatch', { _id: { $elemMatch: { $eq: null } } });
t('and[or[in n]]', { $and: [{ $or: [{ _id: { $in: [null] } }] }, { b: 1 }] });
print(out.join('; '));
