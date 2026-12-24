#!/usr/bin/env node
/**
 * Counts what a stored MongoDB field holds, and rewrites UUIDs stored as plain bytes (subtype 0) or as text to UUIDs of subtype 4.
 *
 *   node mongo-uuids.mjs count   <collection> <path>
 *   node mongo-uuids.mjs rewrite <collection> <path>
 *
 * With --subtype-3 python, csharp or java, it is about the old form of a UUID instead, subtype 3, as that driver wrote it.
 *
 * Reads the database from DATABASE_URL, which must name it: mongodb://host/database. Run it in the folder of a package that has `mongodb` installed. <path> uses stored names, with dots into embedded documents: `deviceId`, `device.serial`. Lists on the way are searched. `rewrite` changes 16-byte values of subtype 0 and texts that are a UUID, one document at a time, and nothing else. It cannot be undone. It exits with 1 when it left something as it was, or found no value.
 */
import { createRequire } from 'node:module';
import { join } from 'node:path';

const { Binary, BSON, MongoClient, UUID } = createRequire(join(process.cwd(), 'package.json'))(
  'mongodb',
);

function stop(message) {
  console.error(message);
  process.exit(2);
}

/** Puts the 16 bytes of a UUID of subtype 3, as each driver wrote them, in the order of subtype 4. */
const USUAL_ORDER = {
  python: (bytes) => bytes,
  csharp: ([a, b, c, d, e, f, g, h, ...rest]) => [d, c, b, a, f, e, h, g, ...rest],
  java: (bytes) => [...[...bytes.slice(0, 8)].reverse(), ...[...bytes.slice(8)].reverse()],
};

const [mode, collectionName, path, flag, driver] = process.argv.slice(2);
const usualOrder = flag === undefined ? undefined : USUAL_ORDER[driver];
const url = process.env['DATABASE_URL'];
if (
  !['count', 'rewrite'].includes(mode) ||
  !collectionName ||
  !path ||
  !url ||
  (flag !== undefined && (flag !== '--subtype-3' || usualOrder === undefined))
) {
  stop(
    'Usage: DATABASE_URL=mongodb://host/database node mongo-uuids.mjs count|rewrite <collection> <path> [--subtype-3 python|csharp|java]',
  );
}
if (!/^mongodb(?:\+srv)?:\/\/[^/?]+\/[^/?]+/.test(url)) {
  stop('DATABASE_URL names no database. Write it after the host: mongodb://host/database');
}
if (path.startsWith('_id.')) {
  stop('A value inside an _id cannot be rewritten alone, because an _id cannot be changed.');
}

const UUID_TEXT = /^(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;
const BATCH = 1000;
const field = `${collectionName}.${path}`;

function* valuesAt(value, keys, at = []) {
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) yield* valuesAt(item, keys, [...at, index]);
  } else if (keys.length === 0) {
    if (value !== undefined && value !== null) yield { at: at.join('.'), value };
  } else if (typeof value === 'object' && value !== null && Object.hasOwn(value, keys[0])) {
    yield* valuesAt(value[keys[0]], keys.slice(1), [...at, keys[0]]);
  }
}

function kindOf(value) {
  if (value._bsontype === 'Binary') {
    const uuid = value.sub_type === 4 && value.length() === 16;
    return `binary data of subtype ${value.sub_type}${uuid ? ' (UUID)' : `, ${value.length()} bytes`}`;
  }
  if (typeof value === 'string') return UUID_TEXT.test(value) ? 'text of a UUID' : 'other text';
  return `not binary data (${value._bsontype ?? value.constructor?.name ?? typeof value})`;
}

function asUuid(value) {
  if (usualOrder !== undefined) {
    return value._bsontype === 'Binary' && value.sub_type === 3 && value.length() === 16
      ? new UUID(Uint8Array.from(usualOrder(value.value())))
      : undefined;
  }
  if (typeof value === 'string') return UUID_TEXT.test(value) ? new UUID(value) : undefined;
  return value._bsontype === 'Binary' && value.sub_type === 0 && value.length() === 16
    ? new UUID(value.value())
    : undefined;
}

function changesOf(document) {
  return [...valuesAt(document, path.split('.'))]
    .map(({ at, value }) => ({ at, value, uuid: asUuid(value) }))
    .filter(({ uuid }) => uuid !== undefined);
}

const client = new MongoClient(url, { promoteBuffers: false, promoteValues: true });
const database = client.db();
const collection = database.collection(collectionName);
const projection = path === '_id' ? { _id: 1 } : { [path]: 1 };

const shown = (_id) => BSON.EJSON.stringify(_id);

async function isUnique() {
  if (path === '_id') return true;
  const names = await database.listCollections({ name: collectionName }).toArray();
  const indexes = names.length === 0 ? [] : await collection.indexes();
  return indexes.some(({ key, unique }) => unique && Object.keys(key).join() === path);
}

/** The documents that cannot be rewritten, because another document already has the UUID. */
async function duplicatesOf(candidates) {
  const wanted = new Map(candidates.map(({ _id, uuid }) => [uuid.toString(), _id]));
  const uuids = candidates.map(({ uuid }) => uuid);
  const found = [];
  const twins = collection.find({ [path]: { $in: uuids } }, { projection });
  for await (const twin of twins) {
    for (const { value } of valuesAt(twin, path.split('.'))) {
      const uuid = String(value);
      const _id = value._bsontype === 'Binary' ? wanted.get(uuid) : undefined;
      if (_id !== undefined && shown(_id) !== shown(twin._id)) {
        found.push(`${uuid}: _id ${shown(_id)} and _id ${shown(twin._id)}`);
      }
    }
  }
  return found;
}

async function inspect() {
  const kinds = {};
  const duplicates = [];
  const examples = [];
  const unique = await isUnique();
  let read = 0;
  let candidates = [];
  const cursor = collection.find({}, { projection, batchSize: BATCH });
  for await (const document of cursor) {
    read += 1;
    for (const { value } of valuesAt(document, path.split('.'))) {
      kinds[kindOf(value)] = (kinds[kindOf(value)] ?? 0) + 1;
    }
    if (examples.length < 3) examples.push(...changesOf(document).slice(0, 3 - examples.length));
    if (!unique) continue;
    for (const { uuid } of changesOf(document)) candidates.push({ _id: document._id, uuid });
    if (candidates.length >= BATCH) {
      duplicates.push(...(await duplicatesOf(candidates)));
      candidates = [];
    }
  }
  if (candidates.length > 0) duplicates.push(...(await duplicatesOf(candidates)));
  return { kinds, duplicates, examples, read };
}

/**
 * An `_id` cannot be changed, so the document is replaced by a copy, in a transaction. A unique index refuses the copy while the original exists, so the original goes first.
 * Reading a document into JavaScript and writing it again can change it: a date outside the range of `Date`, keys that look like integers, the old type `undefined`. Such a document is left alone.
 */
function replaceId(session, _id, id) {
  return session.withTransaction(async () => {
    const raw = await collection.find({ _id }, { session, raw: true }).next();
    if (raw === null) return 'changed';
    const document = BSON.deserialize(raw, { promoteValues: false, bsonRegExp: true });
    if (Buffer.compare(BSON.serialize(document), raw) !== 0) return 'not copied';
    await collection.deleteOne({ _id }, { session });
    await collection.insertOne(
      { ...document, _id: id },
      { session, bypassDocumentValidation: true },
    );
    return 'rewritten';
  });
}

async function setValues(_id, changes) {
  const { matchedCount } = await collection.updateOne(
    { ...Object.fromEntries(changes.map(({ at, value }) => [at, value])), _id },
    { $set: Object.fromEntries(changes.map(({ at, uuid }) => [at, uuid])) },
    { bypassDocumentValidation: true },
  );
  return matchedCount === 1 ? 'rewritten' : 'changed';
}

/** Selects no document twice: a rewritten `_id` no longer matches. */
const sixteenBytes = (subtype) => ({
  $gte: new Binary(Buffer.alloc(16, 0), subtype),
  $lte: new Binary(Buffer.alloc(16, 255), subtype),
});
const OLD_IDS =
  usualOrder === undefined
    ? { $or: [{ _id: { $type: 'string' } }, { _id: sixteenBytes(0) }] }
    : { _id: sixteenBytes(3) };

async function rewrite() {
  const left = { changed: [], 'not copied': [], duplicate: [] };
  let rewritten = 0;
  const session = client.startSession();
  try {
    const filter = path === '_id' ? OLD_IDS : {};
    const cursor = collection.find(filter, { projection, batchSize: BATCH });
    for await (const document of cursor) {
      const changes = changesOf(document);
      if (changes.length === 0) continue;
      let outcome;
      try {
        outcome =
          path === '_id'
            ? await replaceId(session, document._id, changes[0].uuid)
            : await setValues(document._id, changes);
      } catch (error) {
        if (error?.code !== 11000) throw error;
        outcome = 'duplicate';
      }
      if (outcome === 'rewritten') rewritten += 1;
      else left[outcome].push(shown(document._id));
    }
  } finally {
    await session.endSession();
    console.log(`Rewrote ${rewritten} documents.`);
    const reasons = {
      changed: 'changed while this ran. Run it again',
      'not copied':
        'hold a value that JavaScript cannot copy unchanged, such as a date after the year 275760 or keys that look like integers. Replace them with another tool',
      duplicate: 'have a UUID that another document already has, and the field is unique',
    };
    for (const [outcome, ids] of Object.entries(left)) {
      if (ids.length === 0) continue;
      console.log(`Left as they are: ${ids.length} documents that ${reasons[outcome]}. Their _id:`);
      for (const id of ids) console.log(`  ${id}`);
      process.exitCode = 1;
    }
  }
}

try {
  const { kinds, duplicates, examples, read } = await inspect();
  console.log(`Read ${read} documents of ${collectionName} in database ${database.databaseName}.`);
  if (Object.keys(kinds).length === 0) {
    console.log(`None has a value at ${path}. Give the names the documents are stored under.`);
    process.exitCode = 1;
  } else {
    console.log(`${field} ${mode === 'count' ? 'holds' : 'held before the rewrite'}:`);
    for (const [kind, count] of Object.entries(kinds)) console.log(`  ${count} × ${kind}`);
    if (usualOrder !== undefined && examples.length > 0) {
      console.log(`Read as the ${driver} driver wrote them, the first values of subtype 3 are:`);
      for (const { uuid } of examples) console.log(`  ${uuid}`);
    }
    if (duplicates.length > 0) {
      console.log(
        'The field is unique, and these UUIDs are stored in two documents, once in the old form. Nothing was rewritten. Decide which document to keep:',
      );
      for (const duplicate of duplicates) console.log(`  ${duplicate}`);
      process.exitCode = 1;
    } else if (mode === 'rewrite') {
      await rewrite();
    }
  }
} finally {
  await client.close();
}
