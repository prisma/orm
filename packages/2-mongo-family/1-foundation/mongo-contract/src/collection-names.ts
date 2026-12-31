import type { MongoContract, MongoModelsMap } from './contract-types';

type ModelCollection<TModel> = TModel extends {
  readonly storage: { readonly collection: infer Collection extends string };
}
  ? Collection
  : never;

/** The name of any collection that stores a model of the contract. Any string for a contract typed as plain `MongoContract`. */
export type CollectionName<TContract extends MongoContract> =
  string extends keyof MongoModelsMap<TContract>
    ? string
    : [
          {
            [Model in keyof MongoModelsMap<TContract>]: ModelCollection<
              MongoModelsMap<TContract>[Model]
            >;
          }[keyof MongoModelsMap<TContract>],
          // `infer Name` makes a compile error list the names, and not only `CollectionName<...>`.
        ] extends [infer Name extends string]
      ? Name
      : never;
