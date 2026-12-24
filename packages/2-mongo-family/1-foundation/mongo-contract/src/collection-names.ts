import type { MongoContract, MongoModelsMap } from './contract-types';

type ModelCollection<TModel> = TModel extends {
  readonly storage: { readonly collection: infer Collection extends string };
}
  ? Collection
  : never;

type RootModelCollection<TModel> = TModel extends
  | { readonly base: unknown }
  | { readonly owner: string }
  ? never
  : ModelCollection<TModel>;

/** The name of a collection the contract's models are stored in. Any string for a contract typed as plain `MongoContract`. */
export type CollectionName<TContract extends MongoContract> =
  string extends keyof MongoModelsMap<TContract>
    ? string
    : {
        [Model in keyof MongoModelsMap<TContract>]: ModelCollection<
          MongoModelsMap<TContract>[Model]
        >;
      }[keyof MongoModelsMap<TContract>];

/** The names of the root models of each collection, keyed by collection name: a union where several are stored in one. */
type CollectionRootModels<TContract extends MongoContract> =
  string extends keyof MongoModelsMap<TContract>
    ? Record<string, string>
    : {
        [Model in keyof MongoModelsMap<TContract> & string as RootModelCollection<
          MongoModelsMap<TContract>[Model]
        >]: Model;
      };

/** The name of a collection that stores a root model. Any string for a contract typed as plain `MongoContract`. */
export type RootCollectionName<TContract extends MongoContract> =
  keyof CollectionRootModels<TContract> & string;

/** The name of the root model stored in `Collection`, or a union of names where it stores several. */
export type CollectionRootModelName<
  TContract extends MongoContract,
  Collection extends string,
> = Collection extends keyof CollectionRootModels<TContract>
  ? CollectionRootModels<TContract>[Collection] & keyof MongoModelsMap<TContract> & string
  : never;

type IsUnion<T, Whole = T> = T extends unknown ? ([Whole] extends [T] ? false : true) : never;

type SharedCollection<TContract extends MongoContract, Collection extends string> =
  Collection extends string
    ? true extends IsUnion<CollectionRootModelName<TContract, Collection>>
      ? Collection
      : never
    : never;

/** What the compiler reports for a collection that stores the root models `Models`: no document says which of them it belongs to, so its fields have no one type. */
export interface CollectionStoresSeveralModels<Models extends string> {
  readonly queryEachModelThroughTheOrm: Models;
}

/** `unknown` for a collection that stores one root model, and {@link CollectionStoresSeveralModels} for one that stores several. */
export type OneRootModel<TContract extends MongoContract, Collection extends string> = [
  SharedCollection<TContract, Collection>,
] extends [never]
  ? unknown
  : CollectionStoresSeveralModels<
      CollectionRootModelName<TContract, SharedCollection<TContract, Collection>>
    >;
