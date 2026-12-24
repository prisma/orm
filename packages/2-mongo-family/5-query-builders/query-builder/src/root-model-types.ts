import type { CollectionName, MongoContract, MongoModelsMap } from '@internal/mongo-contract';

type RootModelCollection<TModel> = TModel extends
  | { readonly base: unknown }
  | { readonly owner: string }
  ? never
  : TModel extends { readonly storage: { readonly collection: infer Collection extends string } }
    ? Collection
    : never;

/** The names of the root models of each collection, keyed by collection name: a union where several are stored in one. */
type CollectionRootModels<TContract extends MongoContract> =
  string extends keyof MongoModelsMap<TContract>
    ? Record<string, string>
    : {
        [Model in keyof MongoModelsMap<TContract> & string as RootModelCollection<
          MongoModelsMap<TContract>[Model]
        >]: Model;
      };

/** The name of the root model stored in `Collection`, or a union of names where it stores several. */
export type ModelOf<
  TContract extends MongoContract,
  Collection extends string,
> = Collection extends keyof CollectionRootModels<TContract>
  ? CollectionRootModels<TContract>[Collection] & keyof MongoModelsMap<TContract> & string
  : never;

type IsUnion<T, Whole = T> = T extends unknown ? ([Whole] extends [T] ? false : true) : never;

type SharedCollection<TContract extends MongoContract> = {
  [Collection in keyof CollectionRootModels<TContract>]: true extends IsUnion<
    CollectionRootModels<TContract>[Collection]
  >
    ? Collection
    : never;
}[keyof CollectionRootModels<TContract>];

/** What the compiler reports for a collection that stores the root models `Models`: no document says which of them it belongs to, so its fields have no one type. The name is the advice, because the compiler prints nothing else. */
interface CollectionStoresSeveralModelsUseTheOrmOrARawCommand<Models extends string> {
  readonly models: Models;
}

/**
 * `unknown` for a collection that stores one root model, and {@link CollectionStoresSeveralModelsUseTheOrmOrARawCommand} for one that stores several.
 *
 * Whether the contract shares a collection at all is decided first, without `Collection`: a function that passes on a name of its own type parameter compiles for every contract that does not.
 *
 * Also `unknown` where the types do not say which collection is meant, so that only the check at run time refuses it: for a contract whose collection names are not literals, and for the union of all collections, which the compiler tries when the argument is no collection. Refusing that union would blame a misspelt name on models it has nothing to do with.
 */
export type StoresOneRootModel<TContract extends MongoContract, Collection extends string> = [
  SharedCollection<TContract>,
] extends [never]
  ? unknown
  : string extends CollectionName<TContract>
    ? unknown
    : [CollectionName<TContract>, IsUnion<Collection>] extends [Collection, true]
      ? unknown
      : [Collection & SharedCollection<TContract>] extends [never]
        ? unknown
        : CollectionStoresSeveralModelsUseTheOrmOrARawCommand<
            ModelOf<TContract, Collection & SharedCollection<TContract>>
          >;
