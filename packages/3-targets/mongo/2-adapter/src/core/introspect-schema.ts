import type { MongoIndexKey, MongoIndexKeyDirection } from '@internal/mongo-contract';
import {
  MongoSchemaCollection,
  MongoSchemaCollectionOptions,
  MongoSchemaIndex,
  type MongoSchemaIndexOptions,
  MongoSchemaIR,
  MongoSchemaValidator,
} from '@internal/mongo-schema-ir';
import { bsonClassTag, documentEntries, type MongoCollation } from '@internal/mongo-value';
import {
  isReservedCollectionName,
  PRISMA_COLLECTION_NAMES,
} from '@internal/target-mongo/prisma-collections';
import { blindCast } from '@internal/utils/casts';
import { type Db, type Document, MongoServerError } from 'mongodb';
import { mongoAdapterError } from './errors';

function parseIndexKeys(keySpec: Record<string, unknown>): MongoIndexKey[] {
  const keys: MongoIndexKey[] = [];
  for (const [field, direction] of Object.entries(keySpec)) {
    keys.push({ field, direction: direction as MongoIndexKeyDirection });
  }
  return keys;
}

/**
 * Exported for unit tests to exercise the defensive `!key` guard; not part of
 * the public API. Callers in this package use it via the `introspectSchema`
 * pipeline only.
 */
export function isDefaultIdIndex(doc: Document): boolean {
  const key = doc['key'] as Record<string, unknown> | undefined;
  if (!key) return false;
  const entries = Object.entries(key);
  return entries.length === 1 && entries[0]?.[0] === '_id' && entries[0]?.[1] === 1;
}

/** A value of an index or a validator, with each `DBRef` in it as the document MongoDB holds: the driver reads any `{ $ref, $id }` as a `DBRef`. */
function withoutDbRefs(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutDbRefs);
  if (typeof value !== 'object' || value === null) return value;
  const prototype: unknown = Object.getPrototypeOf(value);
  const isDocument =
    prototype === Object.prototype || prototype === null || bsonClassTag(value) === 'DBRef';
  return isDocument
    ? Object.fromEntries(documentEntries(value).map(([key, entry]) => [key, withoutDbRefs(entry)]))
    : value;
}

/** What one shard, or a server that is not sharded, reports about a collection's indexes. */
interface IndexStatistics {
  readonly shard?: string;
  /** The names of the unfinished indexes. */
  readonly indexBuilds: readonly string[];
  /** The size of each index, finished or not, by its name. */
  readonly indexSizes: Readonly<Record<string, number>>;
}

const UNAUTHORIZED = 13;

const RUN_AGAIN = 'Once the user has this permission, run the command again';

async function readIndexStatistics(
  db: Db,
  collection: string,
): Promise<readonly IndexStatistics[]> {
  try {
    return await db
      .collection(collection)
      .aggregate<IndexStatistics>(
        [
          { $collStats: { storageStats: {} } },
          {
            $project: {
              _id: 0,
              shard: 1,
              indexBuilds: { $ifNull: ['$storageStats.indexBuilds', []] },
              indexSizes: { $ifNull: ['$storageStats.indexSizes', {}] },
            },
          },
        ],
        { readPreference: 'primary', readConcern: { level: 'local' } },
      )
      .toArray();
  } catch (error) {
    if (!(error instanceof MongoServerError) || error.code !== UNAUTHORIZED) throw error;
    const giveRight = `Give the database user a role with the permission collStats on database ${db.databaseName}, such as the built-in read or readWrite, or add it to the custom role that the user has`;
    throw mongoAdapterError(
      'CONTRACT.INDEX_STATE_READ_FAILED',
      'Could not read whether MongoDB has finished creating the indexes',
      {
        why: `MongoDB lists an index while it still reads the documents to fill it, and removes it again if one does not fit. To see whether an index is finished, Prisma reads the statistics of its collection. The database user lacks the permission for that, collStats, on database ${db.databaseName}.`,
        fix: `${giveRight}. ${RUN_AGAIN}.`,
        nextActions: [
          { kind: 'user-choice', label: giveRight },
          { kind: 'user-choice', label: RUN_AGAIN },
        ],
        meta: { database: db.databaseName, collection, permission: 'collStats' },
        cause: error,
      },
    );
  }
}

/** Throws when the database user may not read whether indexes are finished, which every read of the schema needs. */
export async function assertIndexStateReadable(db: Db): Promise<void> {
  await readIndexStatistics(db, PRISMA_COLLECTION_NAMES.signatures);
}

type IndexState = Pick<MongoSchemaIndexOptions, 'building' | 'missingOnShards'>;

/**
 * The indexes of a collection, each with what `listIndexes` does not say: whether it is finished, and which shards lack it. See ADR 188, "An index is in the list before it is finished". Only shards that hold part of the collection answer the statistics. The list is read first, so an index that MongoDB finishes in between counts as finished. One that it removes in between is on no shard, so it is left out.
 */
async function readIndexes(
  db: Db,
  collection: string,
): Promise<readonly { readonly spec: Document; readonly state: IndexState }[]> {
  const listed = await db.collection(collection).listIndexes().toArray();
  if (listed.every(isDefaultIdIndex)) return listed.map((spec) => ({ spec, state: {} }));
  const shards = await readIndexStatistics(db, collection);
  return listed.flatMap((spec) => {
    const state = indexStateOf(String(spec['name']), shards);
    return state === undefined ? [] : [{ spec, state }];
  });
}

/** What the shards' statistics say of an index, or `undefined` when no shard has it. */
function indexStateOf(name: string, shards: readonly IndexStatistics[]): IndexState | undefined {
  if (shards.some(({ indexBuilds }) => indexBuilds.includes(name))) return { building: true };
  const lacking = shards.filter(({ indexSizes }) => !Object.hasOwn(indexSizes, name));
  if (lacking.length === shards.length) return undefined;
  return lacking.length === 0
    ? {}
    : { missingOnShards: lacking.map(({ shard }) => String(shard)).sort() };
}

function parseIndex(doc: Document, state: IndexState): MongoSchemaIndex {
  const keySpec = doc['key'] as Record<string, unknown>;
  return new MongoSchemaIndex({
    name: String(doc['name']),
    keys: parseIndexKeys(keySpec),
    ...state,
    unique: doc['unique'] as boolean | undefined,
    sparse: doc['sparse'] as boolean | undefined,
    expireAfterSeconds: doc['expireAfterSeconds'] as number | undefined,
    partialFilterExpression: blindCast<
      Record<string, unknown> | undefined,
      'listIndexes reports a document, or none'
    >(withoutDbRefs(doc['partialFilterExpression'])),
    wildcardProjection: doc['wildcardProjection'] as Record<string, 0 | 1> | undefined,
    collation: doc['collation']
      ? blindCast<MongoCollation, 'collation from mongodb listIndexes result has locale'>(
          doc['collation'],
        )
      : undefined,
    weights: doc['weights'] as Record<string, number> | undefined,
    default_language: doc['default_language'] as string | undefined,
    language_override: doc['language_override'] as string | undefined,
  });
}

function parseValidator(options: Document): MongoSchemaValidator | undefined {
  const validator = options['validator'] as Record<string, unknown> | undefined;
  if (!validator) return undefined;

  const jsonSchema = blindCast<
    Record<string, unknown> | undefined,
    'MongoDB accepts only a document as a $jsonSchema'
  >(withoutDbRefs(validator['$jsonSchema']));
  if (!jsonSchema) return undefined;

  return new MongoSchemaValidator({
    jsonSchema,
    validationLevel: (options['validationLevel'] as 'strict' | 'moderate') ?? 'strict',
    validationAction: (options['validationAction'] as 'error' | 'warn') ?? 'error',
  });
}

function parseCollectionOptions(info: Document): MongoSchemaCollectionOptions | undefined {
  const options = info['options'] as Record<string, unknown> | undefined;
  if (!options) return undefined;

  const capped = options['capped'] as boolean | undefined;
  const size = options['size'] as number | undefined;
  const max = options['max'] as number | undefined;
  const timeseries = options['timeseries'] as
    | { timeField: string; metaField?: string; granularity?: 'seconds' | 'minutes' | 'hours' }
    | undefined;
  const collation = options['collation']
    ? blindCast<MongoCollation, 'collation from mongodb listCollections result has locale'>(
        options['collation'],
      )
    : undefined;
  const changeStreamPreAndPostImages = options['changeStreamPreAndPostImages'] as
    | { enabled: boolean }
    | undefined;
  const clusteredIndex = options['clusteredIndex'] as { name?: string } | undefined;

  const hasMeaningfulOptions =
    capped || timeseries || collation || changeStreamPreAndPostImages || clusteredIndex;
  if (!hasMeaningfulOptions) return undefined;

  return new MongoSchemaCollectionOptions({
    ...(capped ? { capped: { size: size ?? 0, ...(max != null ? { max } : {}) } } : {}),
    ...(timeseries ? { timeseries } : {}),
    ...(collation ? { collation } : {}),
    ...(changeStreamPreAndPostImages ? { changeStreamPreAndPostImages } : {}),
    ...(clusteredIndex ? { clusteredIndex } : {}),
  });
}

export async function introspectSchema(db: Db): Promise<MongoSchemaIR> {
  const collectionInfos = await db.listCollections().toArray();

  const collections: MongoSchemaCollection[] = [];

  for (const info of collectionInfos) {
    const name = info['name'] as string;
    const type = info['type'] as string | undefined;

    if (isReservedCollectionName(name)) continue;
    if (name.startsWith('system.')) continue;
    if (type === 'view') continue;

    const listed = await readIndexes(db, name);
    const indexes = listed
      .filter(({ spec }) => !isDefaultIdIndex(spec))
      .map(({ spec, state }) => parseIndex(spec, state));

    const infoOptions = 'options' in info ? (info['options'] as Record<string, unknown>) : {};
    const validator = parseValidator(infoOptions);
    const options = parseCollectionOptions(info);

    collections.push(
      new MongoSchemaCollection({
        name,
        indexes,
        ...(validator ? { validator } : {}),
        ...(options ? { options } : {}),
      }),
    );
  }

  return new MongoSchemaIR(collections, { fromDatabase: true });
}
