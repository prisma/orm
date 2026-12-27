const out = [db.version()];
const t = (n, f, u) => {
  db.c.deleteMany({});
  try {
    db.c.updateOne(f, u || { $set: { a: 1 } }, { upsert: true });
    const d = db.c.findOne();
    out.push(n + '=' + (typeof d._id === 'string' ? d._id : d._id.constructor.name));
  } catch (e) {
    out.push(n + ' ERR ' + e.message.slice(0, 50));
  }
};
t('in1', { _id: { $in: ['x'] } });
t('in2', { _id: { $in: ['x', 'y'] } });
t('or1', { $or: [{ _id: 'x' }] });
t('orin1', { $or: [{ _id: { $in: ['x'] } }] });
t('in1dup', { _id: { $in: ['x', 'x'] } });
t('and-in1', { $and: [{ _id: { $in: ['x'] } }, { b: 2 }] });
t('or2same', { $or: [{ _id: 'x' }, { _id: 'x' }] });
t('gte-lte', { _id: { $gte: 'x', $lte: 'x' } });
t('pipe-in1', { _id: { $in: ['x'] } }, [{ $set: { a: 1 } }]);
t('pipe-or1', { $or: [{ _id: 'x' }] }, [{ $set: { a: 1 } }]);
t('or1-and', { $or: [{ $and: [{ _id: 'x' }, { b: 1 }] }] });
print(out.join('; '));
