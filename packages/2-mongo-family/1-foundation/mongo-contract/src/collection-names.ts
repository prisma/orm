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

/**
 * The name of a collection that stores a root model. Any string for a contract typed as plain `MongoContract`.
 *
 * It is a conditional type so that a compile error lists the collections: for `keyof …` the compiler prints this type's name instead.
 */
export type RootCollectionName<TContract extends MongoContract> = [
  keyof CollectionRootModels<TContract> & string,
] extends [infer Name extends string]
  ? Name
  : never;

/** The name of the root model stored in `Collection`, or a union of names where it stores several. */
export type CollectionRootModelName<
  TContract extends MongoContract,
  Collection extends string,
> = Collection extends keyof CollectionRootModels<TContract>
  ? CollectionRootModels<TContract>[Collection] & keyof MongoModelsMap<TContract> & string
  : never;

type IsUnion<T, Whole = T> = T extends unknown ? ([Whole] extends [T] ? false : true) : never;

type SharedCollection<
  TContract extends MongoContract,
  Collection extends string,
> = Collection extends string
  ? true extends IsUnion<CollectionRootModelName<TContract, Collection>>
    ? Collection
    : never
  : never;

/** What the compiler reports for a collection that stores the root models `Models`: no document says which of them it belongs to, so its fields have no one type. The name is the advice, because the compiler prints nothing else. */
export interface CollectionStoresSeveralModelsUseTheOrmOrARawCommand<Models extends string> {
  readonly models: Models;
}

type EveryCollection<TContract extends MongoContract, Collection extends string> = [
  RootCollectionName<TContract>,
  IsUnion<Collection>,
] extends [Collection, true]
  ? true
  : false;

/**
 * `unknown` for a collection that stores one root model, and {@link CollectionStoresSeveralModelsUseTheOrmOrARawCommand} for one that stores several.
 *
 * Also `unknown` where the types do not say which collection is meant, so that only the check at run time refuses it: for a contract whose collection names are not literals, and for the union of all collections, which the compiler tries when the argument is no collection. Refusing that union would blame a misspelt name on models it has nothing to do with.
 */
export type OneRootModel<TContract extends MongoContract, Collection extends string> =
  string extends RootCollectionName<TContract>
    ? unknown
    : EveryCollection<TContract, Collection> extends true
      ? unknown
      : [SharedCollection<TContract, Collection>] extends [never]
        ? unknown
        : CollectionStoresSeveralModelsUseTheOrmOrARawCommand<
            CollectionRootModelName<TContract, SharedCollection<TContract, Collection>>
          >;
