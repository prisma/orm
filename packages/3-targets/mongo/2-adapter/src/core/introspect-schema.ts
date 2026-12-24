import type { MongoIndexKey, MongoIndexKeyDirection } from '@internal/mongo-contract';
import {
  MongoSchemaCollection,
  MongoSchemaCollectionOptions,
  MongoSchemaIndex,
  MongoSchemaIR,
  MongoSchemaValidator,
} from '@internal/mongo-schema-ir';
import type { CollationOptions } from '@internal/mongo-value/mongodb-types';
import { isReservedCollectionName } from '@internal/target-mongo/prisma-collections';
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

/** What one shard, or a server that is not sharded, reports about a collection's indexes. */
interface IndexStatistics {
  /** The names of the indexes being built. */
  readonly indexBuilds: readonly string[];
  /** The size of each index, finished or not, by its name. */
  readonly indexSizes: Readonly<Record<string, number>>;
}

const UNAUTHORIZED = 13;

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
              indexBuilds: '$storageStats.indexBuilds',
              indexSizes: '$storageStats.indexSizes',
            },
          },
        ],
        { readPreference: 'primary' },
      )
      .toArray();
  } catch (error) {
    if (!(error instanceof MongoServerError) || error.code !== UNAUTHORIZED) throw error;
    throw mongoAdapterError(
      'CONTRACT.INDEX_BUILDS_READ_FAILED',
      `Could not read whether MongoDB is still building an index of collection ${collection}`,
      {
        why: `The database user lacks the collStats right on database ${db.databaseName}. Prisma needs it to see whether an index is still being built: such an index is listed, but its build can still fail.`,
        fix: `Give the user a role that includes collStats on database ${db.databaseName}. The built-in roles read and readWrite include it; add it to a custom role.`,
        meta: { database: db.databaseName, collection, right: 'collStats' },
        cause: error,
      },
    );
  }
}

/**
 * The indexes of a collection, each with whether MongoDB is still building it, which `listIndexes` does not say: see ADR 188, "An index that is still being built". The list is read before the statistics. An index whose build ends in between then counts as finished, and one whose build fails in between is in the statistics of no shard, so it does not count as finished.
 */
async function listIndexesWithBuilds(
  db: Db,
  collection: string,
): Promise<readonly { readonly spec: Document; readonly building: boolean }[]> {
  const listed = await db.collection(collection).listIndexes().toArray();
  if (listed.every(isDefaultIdIndex)) return listed.map((spec) => ({ spec, building: false }));
  const shards = await readIndexStatistics(db, collection);
  return listed.map((spec) => {
    const name = String(spec['name']);
    return {
      spec,
      building:
        shards.some(({ indexBuilds }) => indexBuilds.includes(name)) ||
        !shards.some(({ indexSizes }) => Object.hasOwn(indexSizes, name)),
    };
  });
}

function parseIndex(doc: Document, building: boolean): MongoSchemaIndex {
  const keySpec = doc['key'] as Record<string, unknown>;
  return new MongoSchemaIndex({
    name: String(doc['name']),
    keys: parseIndexKeys(keySpec),
    ...(building ? { building } : {}),
    unique: doc['unique'] as boolean | undefined,
    sparse: doc['sparse'] as boolean | undefined,
    expireAfterSeconds: doc['expireAfterSeconds'] as number | undefined,
    partialFilterExpression: doc['partialFilterExpression'] as Record<string, unknown> | undefined,
    wildcardProjection: doc['wildcardProjection'] as Record<string, 0 | 1> | undefined,
    collation: doc['collation']
      ? blindCast<CollationOptions, 'collation from mongodb listIndexes result has locale'>(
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

  const jsonSchema = validator['$jsonSchema'] as Record<string, unknown> | undefined;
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
    ? blindCast<CollationOptions, 'collation from mongodb listCollections result has locale'>(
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

    const listed = await listIndexesWithBuilds(db, name);
    const indexes = listed
      .filter(({ spec }) => !isDefaultIdIndex(spec))
      .map(({ spec, building }) => parseIndex(spec, building));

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
