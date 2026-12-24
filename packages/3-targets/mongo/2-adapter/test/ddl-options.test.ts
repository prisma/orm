import mongoControlDriver, { type MongoControlDriver } from '@internal/driver-mongo/control';
import type { MongoIndexKey } from '@internal/mongo-contract';
import {
  CreateCollectionCommand,
  type CreateCollectionOptions,
  CreateIndexCommand,
  type CreateIndexOptions,
} from '@internal/mongo-query-ast/control';
import type { MongoCollation } from '@internal/mongo-value';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MongoControlAdapterImpl } from '../src/exports/control';

const collation: Required<Omit<MongoCollation, 'version'>> = {
  locale: 'fr',
  caseLevel: true,
  caseFirst: 'upper',
  strength: 2,
  numericOrdering: true,
  alternate: 'shifted',
  maxVariable: 'space',
  backwards: true,
  normalization: true,
};

const timeseries: Required<NonNullable<CreateCollectionOptions['timeseries']>> = {
  timeField: 'at',
  metaField: 'sensor',
  granularity: 'hours',
};

const clusteredIndex: Required<NonNullable<CreateCollectionOptions['clusteredIndex']>> = {
  key: { _id: 1 },
  unique: true,
  name: 'clustered',
};

interface OptionCase<TOptions> {
  readonly options: TOptions;
  readonly keys?: ReadonlyArray<MongoIndexKey>;
}

const indexCases: {
  readonly [K in keyof CreateIndexOptions]-?: OptionCase<
    CreateIndexOptions & Required<Pick<CreateIndexOptions, K>>
  >;
} = {
  unique: { options: { unique: true } },
  sparse: { options: { sparse: true } },
  expireAfterSeconds: { options: { expireAfterSeconds: 3600 } },
  partialFilterExpression: { options: { partialFilterExpression: { age: { $gt: 18 } } } },
  name: { options: { name: 'chosen_name' } },
  wildcardProjection: {
    keys: [{ field: '$**', direction: 1 }],
    options: { wildcardProjection: { title: 1 } },
  },
  collation: { options: { collation } },
  weights: { keys: [{ field: 'title', direction: 'text' }], options: { weights: { title: 10 } } },
  default_language: {
    keys: [{ field: 'title', direction: 'text' }],
    options: { default_language: 'french' },
  },
  language_override: {
    keys: [{ field: 'title', direction: 'text' }],
    options: { language_override: 'idioma' },
  },
};

const collectionCases: {
  readonly [K in keyof CreateCollectionOptions]-?: OptionCase<
    CreateCollectionOptions & Required<Pick<CreateCollectionOptions, K>>
  >;
} = {
  validator: { options: { validator: { $jsonSchema: { required: ['name'] } } } },
  validationLevel: { options: { validator: { name: 'Ada' }, validationLevel: 'moderate' } },
  validationAction: { options: { validator: { name: 'Ada' }, validationAction: 'warn' } },
  capped: { options: { capped: true, size: 4096 } },
  size: { options: { capped: true, size: 8192 } },
  max: { options: { capped: true, size: 4096, max: 10 } },
  timeseries: { options: { timeseries } },
  collation: { options: { collation } },
  changeStreamPreAndPostImages: { options: { changeStreamPreAndPostImages: { enabled: true } } },
  clusteredIndex: { options: { clusteredIndex } },
};

describe('every option reaches MongoDB', () => {
  const adapter = new MongoControlAdapterImpl();
  let replSet: MongoMemoryReplSet;
  let driver: MongoControlDriver;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
    });
    driver = await mongoControlDriver.create(replSet.getUri('ddl_options'));
  });

  afterAll(async () => {
    await driver?.close();
    await replSet?.stop();
  });

  it.each(Object.entries(indexCases))('createIndex: %s', async (option, { keys, options }) => {
    const collection = `index_${option}`;
    await adapter.executeDdl(
      driver,
      new CreateIndexCommand(collection, keys ?? [{ field: 'title', direction: 1 }], options),
    );

    const indexes = await driver.db.collection(collection).listIndexes().toArray();
    expect(indexes).toHaveLength(2);
    expect(indexes[1]).toMatchObject(options);
  });

  it.each(Object.entries(collectionCases))('createCollection: %s', async (option, { options }) => {
    const collection = `collection_${option}`;
    await adapter.executeDdl(driver, new CreateCollectionCommand(collection, options));

    const [created] = await driver.db.listCollections({ name: collection }).toArray();
    expect(created).toMatchObject({ options });
  });
});
