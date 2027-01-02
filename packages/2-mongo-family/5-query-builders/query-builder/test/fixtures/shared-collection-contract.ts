import { type CrossReference, crossRef, type StorageHashBase } from '@internal/contract/types';
import type {
  MongoContract,
  MongoContractWithTypeMaps,
  MongoModelsMap,
  MongoTypeMaps,
} from '@internal/mongo-contract';
import { blindCast } from '@internal/utils/casts';

type StringField = {
  readonly type: { readonly kind: 'scalar'; readonly codecId: 'mongo/string@1' };
  readonly nullable: false;
  readonly many: false;
};

type StoredModel<Collection extends string, Fields extends string> = {
  readonly fields: { readonly [K in Fields]: StringField };
  readonly relations: Record<string, never>;
  readonly storage: {
    readonly collection: Collection;
    readonly fields: { readonly [K in Fields]: { readonly field: K } };
  };
};

type TaskReference = CrossReference & { readonly model: 'Task' };

type Models = {
  readonly Cat: StoredModel<'animals', '_id' | 'purr'>;
  readonly Dog: StoredModel<'animals', '_id' | 'bark'>;
  readonly Owner: StoredModel<'owners', '_id' | 'name'>;
  readonly Task: StoredModel<'tasks', '_id' | 'title' | 'kind'>;
  readonly Bug: StoredModel<'tasks', 'severity'> & { readonly base: TaskReference };
  readonly Address: {
    readonly fields: { readonly city: StringField };
    readonly relations: Record<string, never>;
    readonly storage: { readonly fields: { readonly city: { readonly field: 'city' } } };
    readonly owner: 'Owner';
  };
  readonly Visit: StoredModel<'visits', '_id'> & { readonly owner: 'Owner' };
};

type Row<Fields extends string> = { readonly [K in Fields]: string };

type FieldTypes = {
  readonly unbound: {
    readonly Cat: Row<'_id' | 'purr'>;
    readonly Dog: Row<'_id' | 'bark'>;
    readonly Owner: Row<'_id' | 'name'>;
    readonly Task: Row<'_id' | 'title' | 'kind'>;
    readonly Bug: Row<'severity'>;
    readonly Address: Row<'city'>;
    readonly Visit: Row<'_id'>;
  };
};

/** Typed like an emitted contract. `Cat` and `Dog` share a collection, `Bug` is a variant of `Task`, and `Address` is embedded. `Visit` is embedded but also has a collection: no contract can be written like this any more, but one that release 8.0.1 emitted can have it. The names of the contract's roots don't match its collections: the root `owners` refers to `Cat`, and the collection `owners` stores `Owner`. So a test can tell whether a name was looked up as a root or as a collection. */
export type SharedCollectionContract = ContractOf<Models>;

type ContractOf<TModels extends MongoModelsMap<MongoContract>> = MongoContractWithTypeMaps<
  Omit<
    MongoContract<{
      readonly storageHash: StorageHashBase<'shared'>;
      readonly namespaces: MongoContract['storage']['namespaces'];
    }>,
    'domain' | 'roots'
  > & {
    readonly roots: {
      readonly owners: CrossReference & { readonly model: 'Cat' };
      readonly bugs: CrossReference & { readonly model: 'Bug' };
    };
    readonly domain: { readonly namespaces: { readonly unbound: { readonly models: TModels } } };
  },
  MongoTypeMaps<
    { readonly 'mongo/string@1': { readonly input: string; readonly output: string } },
    FieldTypes,
    FieldTypes
  >
>;

const stored = (collection: string | undefined, fields: readonly string[]) => ({
  fields: Object.fromEntries(
    fields.map((name) => [
      name,
      { type: { kind: 'scalar', codecId: 'mongo/string@1' }, nullable: false, many: false },
    ]),
  ),
  relations: {},
  storage: {
    ...(collection === undefined ? {} : { collection }),
    fields: Object.fromEntries(fields.map((name) => [name, { field: name }])),
  },
});

export const sharedCollectionContract = blindCast<
  SharedCollectionContract,
  'the literal has the models, collections and roots the type names'
>({
  target: 'mongo',
  targetFamily: 'mongo',
  roots: { owners: crossRef('Cat'), bugs: crossRef('Bug') },
  domain: {
    namespaces: {
      unbound: {
        models: {
          Dog: stored('animals', ['_id', 'bark']),
          Cat: stored('animals', ['_id', 'purr']),
          Owner: stored('owners', ['_id', 'name']),
          Task: stored('tasks', ['_id', 'title', 'kind']),
          Bug: { ...stored('tasks', ['severity']), base: crossRef('Task') },
          Address: { ...stored(undefined, ['city']), owner: 'Owner' },
          Visit: { ...stored('visits', ['_id']), owner: 'Owner' },
        },
      },
    },
  },
  storage: { storageHash: 'shared', namespaces: {} },
});
