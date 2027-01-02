#!/usr/bin/env node
/**
 * Counts what a stored MongoDB field holds, and rewrites UUIDs stored in an old form to UUIDs of subtype 4: plain bytes (subtype 0), subtype 3, and text.
 *
 *   node mongo-uuids.mjs count   <collection> <path>
 *   node mongo-uuids.mjs rewrite <collection> <path>
 *
 * Older drivers wrote a UUID's bytes in an order of their own, as subtype 3, and copies of those bytes have the same order. For such a field add --byte-order python, csharp or java, which is used for every value of subtype 0 and 3. Without it, `rewrite` refuses a field that holds subtype 3, or plain bytes that give a UUID without a valid version and variant.
 *
 * Reads the database from DATABASE_URL, which must name it: mongodb://host/database. Run it in the folder of a package that has `mongodb` installed. <path> uses stored names, with dots into embedded documents: `deviceId`, `device.serial`. Lists on the way are searched. `rewrite` changes one document at a time, and nothing but UUIDs. It cannot be undone. Stop every program that uses the field first: the script reads the field twice, and a value written in between may be converted wrongly. The script exits with 1 when it left a UUID as it was, or found no value. Values that are no UUID in an old form, such as other text, stay as they are, and only the counts show them.
 */
import { createRequire } from 'node:module';
import { join } from 'node:path';

function stop(message) {
  console.error(message);
  process.exit(2);
}

function loadDriver() {
  try {
    return createRequire(join(process.cwd(), 'package.json'))('mongodb');
  } catch (error) {
    if (error?.code !== 'MODULE_NOT_FOUND') throw error;
    return stop(
      `The package mongodb is not installed in ${process.cwd()}. Run this script in the folder of the package that has it.`,
    );
  }
}

const { Binary, BSON, MongoClient, UUID } = loadDriver();

/** Puts the 16 bytes of a UUID, as each older driver wrote them, in the usual order. Each also does the reverse. */
const BYTE_ORDERS = {
  python: (bytes) => bytes,
  csharp: ([a, b, c, d, e, f, g, h, ...rest]) => [d, c, b, a, f, e, h, g, ...rest],
  java: (bytes) => [...[...bytes.slice(0, 8)].reverse(), ...[...bytes.slice(8)].reverse()],
};

const [mode, collectionName, path, flag, driver] = process.argv.slice(2);
const inOrder = flag === undefined ? BYTE_ORDERS.python : BYTE_ORDERS[driver];
const url = process.env['DATABASE_URL'];
if (
  !['count', 'rewrite'].includes(mode) ||
  !collectionName ||
  !path ||
  !url ||
  (flag !== undefined && flag !== '--byte-order') ||
  inOrder === undefined
) {
  stop(
    'Usage: DATABASE_URL=mongodb://host/database node mongo-uuids.mjs count|rewrite <collection> <path> [--byte-order python|csharp|java]',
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
  if (typeof value === 'string') return UUID_TEXT.test(value) ? new UUID(value) : undefined;
  return value._bsontype === 'Binary' && [0, 3].includes(value.sub_type) && value.length() === 16
    ? new UUID(Uint8Array.from(inOrder(value.value())))
    : undefined;
}

/** The ways a UUID may be stored, but for text in another spelling. */
function formsOf(uuid) {
  const bytes = Buffer.from(inOrder(uuid.value()));
  return [uuid, new Binary(bytes, 0), new Binary(bytes, 3), uuid.toString()];
}

/** Whether a UUID has a version and variant that are in use. Bytes that are something else, or in another order, may have them by chance: about half of the random UUIDs a C# driver wrote do. So one that has not is the sign. */
const looksStandard = (uuid) => /^.{14}[1-8].{4}[89ab]/.test(uuid.toString());

function changesOf(document) {
  return [...valuesAt(document, path.split('.'))]
    .map(({ at, value }) => ({ at, value, uuid: asUuid(value) }))
    .filter(({ uuid }) => uuid !== undefined);
}

const client = new MongoClient(url, { promoteBuffers: false, promoteValues: true });
const database = client.db();
const collection = database.collection(collectionName);
const projection = path === '_id' ? { _id: 1 } : { [path]: 1 };

const shown = (_id) => BSON.EJSON.stringify(_id, { relaxed: false });

/** Not for a partial index, which may allow both forms. A document it does refuse is reported during the rewrite. */
async function isUnique() {
  if (path === '_id') return true;
  const names = await database.listCollections({ name: collectionName }).toArray();
  const indexes = names.length === 0 ? [] : await collection.indexes();
  return indexes.some(({ key, unique, partialFilterExpression }) => {
    const [field, ...others] = Object.keys(key);
    return unique && partialFilterExpression === undefined && field === path && others.length === 0;
  });
}

/** Pairs of documents that hold the same UUID, in whatever forms. */
async function duplicatesOf(candidates) {
  const wanted = new Map(candidates.map(({ _id, uuid }) => [uuid.toString(), _id]));
  const forms = candidates.flatMap(({ uuid }) => formsOf(uuid));
  const found = [];
  const [first, ...rest] = candidates;
  const areOfOneDocument = rest.every(({ _id }) => shown(_id) === shown(first._id));
  const filter = { [path]: { $in: forms } };
  // Without this, each part of a long list would read the whole document again.
  if (path !== '_id' && areOfOneDocument) filter._id = { $ne: first._id };
  const twins = collection.find(filter, { projection });
  for await (const twin of twins) {
    for (const { value } of valuesAt(twin, path.split('.'))) {
      const uuid = String(asUuid(value) ?? value);
      const _id = wanted.get(uuid);
      if (_id !== undefined && shown(_id) !== shown(twin._id)) {
        found.push(`${uuid}: _id ${[shown(_id), shown(twin._id)].sort().join(' and _id ')}`);
      }
    }
  }
  return found;
}

async function inspect() {
  const kinds = {};
  const duplicates = new Set();
  const converted = {};
  const unique = await isUnique();
  let read = 0;
  let candidates = [];
  const flush = async () => {
    for (const pair of await duplicatesOf(candidates)) duplicates.add(pair);
    candidates = [];
  };
  const cursor = collection.find({}, { projection, batchSize: BATCH });
  for await (const document of cursor) {
    read += 1;
    for (const { value } of valuesAt(document, path.split('.'))) {
      kinds[kindOf(value)] = (kinds[kindOf(value)] ?? 0) + 1;
    }
    for (const { value, uuid } of changesOf(document)) {
      if (unique) candidates.push({ _id: document._id, uuid });
      if (candidates.length >= BATCH) await flush();
      if (typeof value === 'string') continue;
      converted[value.sub_type] ??= { total: 0, standard: 0, examples: [] };
      const group = converted[value.sub_type];
      group.total += 1;
      if (looksStandard(uuid)) group.standard += 1;
      if (group.examples.length < 3) group.examples.push(uuid.toString());
    }
  }
  if (candidates.length > 0) await flush();
  return { kinds, duplicates, converted, read };
}

function unchangedByCopy(raw) {
  try {
    const document = BSON.deserialize(raw, { promoteValues: false, bsonRegExp: true });
    return Buffer.compare(BSON.serialize(document), raw) === 0 ? document : undefined;
  } catch {
    return undefined;
  }
}

/**
 * An `_id` cannot be changed, so the document is replaced by a copy, in a transaction. A unique index refuses the copy while the original exists, so the original goes first.
 * Reading a document into JavaScript and writing it again can change it: a date outside the range of `Date`, keys that look like integers, the old type `undefined`. Text that is not valid UTF-8 cannot be read at all. Such a document is left alone.
 */
function replaceId(session, _id, id) {
  return session.withTransaction(async () => {
    const raw = await collection.find({ _id }, { session, raw: true }).next();
    if (raw === null) return 'changed';
    const document = unchangedByCopy(raw);
    if (document === undefined) return 'not copied';
    await collection.deleteOne({ _id }, { session });
    await collection.insertOne(
      { ...document, _id: id },
      { session, bypassDocumentValidation: true },
    );
    return 'rewritten';
  });
}

/** The parts of a path that held no list when it was read. A filter on a value also matches a list with that value in it, which another program may have stored since. */
function notLists(changes) {
  const paths = changes.flatMap(({ at }) => {
    const keys = at.split('.');
    return keys.flatMap((_, i) =>
      /^\d+$/.test(keys[i + 1] ?? '') ? [] : [keys.slice(0, i + 1).join('.')],
    );
  });
  return [...new Set(paths)].map((part) => ({ [part]: { $type: 'array' } }));
}

async function setValues(_id, changes) {
  const { matchedCount } = await collection.updateOne(
    {
      ...Object.fromEntries(changes.map(({ at, value }) => [at, value])),
      _id,
      $nor: notLists(changes),
    },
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
const OLD_IDS = {
  $or: [{ _id: { $type: 'string' } }, { _id: sixteenBytes(0) }, { _id: sixteenBytes(3) }],
};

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
        'hold a value that JavaScript cannot copy unchanged, such as a date after the year 275760, keys that look like integers or text that is not valid UTF-8. Replace them with another tool',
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
  const { kinds, duplicates, converted, read } = await inspect();
  console.log(`Read ${read} documents of ${collectionName} in database ${database.databaseName}.`);
  if (Object.keys(kinds).length === 0) {
    console.log(`None has a value at ${path}. Give the names the documents are stored under.`);
    process.exitCode = 1;
  } else {
    console.log(`${field} ${mode === 'count' ? 'holds' : 'held before the rewrite'}:`);
    for (const [kind, count] of Object.entries(kinds)) console.log(`  ${count} × ${kind}`);
    const order = flag === undefined ? 'the usual byte order' : `the byte order of ${driver}`;
    for (const [subtype, { total, standard, examples }] of Object.entries(converted)) {
      console.log(
        `Subtype ${subtype} read in ${order}: ${standard} of ${total} have a valid UUID version and variant. The first:`,
      );
      for (const uuid of examples) console.log(`  ${uuid}`);
    }
    const invalid = converted[0] === undefined ? 0 : converted[0].total - converted[0].standard;
    if (duplicates.size > 0) {
      console.log(
        'The field is unique, and these UUIDs are stored in two documents, in different forms. Nothing was rewritten. Decide which document to keep:',
      );
      for (const duplicate of duplicates) console.log(`  ${duplicate}`);
      process.exitCode = 1;
    } else if (mode === 'rewrite' && converted[3] !== undefined && flag === undefined) {
      console.log(
        'Nothing was rewritten. The field holds the old form of a UUID, subtype 3, and the plain bytes in it may be copies in the same byte order. Say which driver wrote them all with --byte-order.',
      );
      process.exitCode = 1;
    } else if (mode === 'rewrite' && invalid > 0 && flag === undefined) {
      console.log(
        `Nothing was rewritten. ${invalid} of ${converted[0].total} plain values would give a UUID without a valid version and variant. They may be in the byte order of an older driver, or no UUIDs. When you know which driver wrote them all, name it with --byte-order. When they are UUIDs in the usual order, that is --byte-order python.`,
      );
      process.exitCode = 1;
    } else if (mode === 'rewrite') {
      await rewrite();
    }
  }
} finally {
  await client.close();
}
