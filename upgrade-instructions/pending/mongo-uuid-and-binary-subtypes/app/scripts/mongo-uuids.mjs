#!/usr/bin/env node
/**
 * Counts what a stored MongoDB field holds, and rewrites UUIDs stored as plain bytes (subtype 0) or as text to UUIDs of subtype 4.
 *
 *   node mongo-uuids.mjs count   <collection> <path>
 *   node mongo-uuids.mjs rewrite <collection> <path>
 *
 * Reads the database from DATABASE_URL, whose path names it. Run it in the project, which has `mongodb` installed. <path> uses stored names, with dots into embedded documents: `deviceId`, `device.serial`. Lists on the way are searched. `rewrite` changes 16-byte values of subtype 0 and texts that are a UUID, and nothing else.
 */
import { createRequire } from 'node:module';
import { join } from 'node:path';

const { MongoClient, UUID } = createRequire(join(process.cwd(), 'package.json'))('mongodb');

const [mode, collectionName, path] = process.argv.slice(2);
const url = process.env['DATABASE_URL'];
if (!['count', 'rewrite'].includes(mode) || !collectionName || !path || !url) {
  console.error(
    'Usage: DATABASE_URL=mongodb://host/database node mongo-uuids.mjs count|rewrite <collection> <path>',
  );
  process.exit(2);
}

const UUID_TEXT = /^(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;

function* valuesAt(value, keys, at = []) {
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) yield* valuesAt(item, keys, [...at, index]);
  } else if (keys.length === 0) {
    if (value !== undefined && value !== null) yield { path: at.join('.'), value };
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
  return value._bsontype === 'Binary' && value.sub_type === 0 && value.length() === 16
    ? new UUID(value.value())
    : undefined;
}

const client = new MongoClient(url, { promoteValues: false, bsonRegExp: true });
const collection = client.db().collection(collectionName);

/** An `_id` cannot be changed, so the document is replaced by a copy, in a transaction: a unique index refuses the copy while the original exists. */
function replaceId(session, _id, id) {
  return session.withTransaction(async () => {
    const document = await collection.findOneAndDelete({ _id }, { session });
    if (document === null) return false;
    await collection.insertOne(
      { ...document, _id: id },
      { session, bypassDocumentValidation: true },
    );
    return true;
  });
}

async function setValues(_id, changes) {
  const { matchedCount } = await collection.updateOne(
    { ...Object.fromEntries(changes.map(({ at, value }) => [at, value])), _id },
    { $set: Object.fromEntries(changes.map(({ at, uuid }) => [at, uuid])) },
    { bypassDocumentValidation: true },
  );
  // With promoteValues: false the count is an Int32, not a number.
  return Number(matchedCount) === 1;
}

try {
  const counts = {};
  let rewritten = 0;
  let skipped = 0;
  const duplicates = [];
  const projection = path === '_id' ? { _id: 1 } : { [path]: 1 };
  const cursor = collection.find({}, { projection });
  // A replaced document has a new place in the collection, where the cursor would find it again.
  const documents = path === '_id' ? await cursor.toArray() : cursor;
  const session = client.startSession();
  for await (const document of documents) {
    const found = [...valuesAt(document, path.split('.'))];
    for (const { value } of found) counts[kindOf(value)] = (counts[kindOf(value)] ?? 0) + 1;
    if (mode === 'count') continue;
    const changes = found
      .map(({ path: at, value }) => ({ at, value, uuid: asUuid(value) }))
      .filter(({ uuid }) => uuid !== undefined);
    if (changes.length === 0) continue;
    try {
      const done =
        path === '_id'
          ? await replaceId(session, document._id, changes[0].uuid)
          : await setValues(document._id, changes);
      if (done) rewritten += 1;
      else skipped += 1;
    } catch (error) {
      if (Number(error?.code) !== 11000) throw error;
      duplicates.push(changes.map(({ uuid }) => uuid.toString()).join(', '));
    }
  }
  await session.endSession();
  console.log(`${collectionName}.${path} holds:`);
  for (const [kind, count] of Object.entries(counts)) console.log(`  ${count} × ${kind}`);
  if (mode === 'rewrite') console.log(`Rewrote ${rewritten} documents.`);
  if (skipped > 0) {
    console.log(
      `${skipped} documents changed while this ran and were left as they are. Run it again.`,
    );
    process.exitCode = 1;
  }
  if (duplicates.length > 0) {
    console.log(
      `${duplicates.length} documents were left as they are, because another document already has the UUID and the field is unique:`,
    );
    for (const uuids of duplicates) console.log(`  ${uuids}`);
    process.exitCode = 1;
  }
} finally {
  await client.close();
}
