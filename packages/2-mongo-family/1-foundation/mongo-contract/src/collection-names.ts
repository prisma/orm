import type { MongoContract, MongoModelsMap } from './contract-types';

type ModelCollection<TModel> = TModel extends {
  readonly storage: { readonly collection: infer Collection extends string };
}
  ? Collection
  : never;

/**
 * The name of a collection the contract's models are stored in. Any string for a contract typed as plain `MongoContract`.
 *
 * It is a conditional type so that a compile error lists the collections: for an indexed type the compiler prints this type's name instead.
 */
export type CollectionName<TContract extends MongoContract> =
  string extends keyof MongoModelsMap<TContract>
    ? string
    : [
          {
            [Model in keyof MongoModelsMap<TContract>]: ModelCollection<
              MongoModelsMap<TContract>[Model]
            >;
          }[keyof MongoModelsMap<TContract>],
        ] extends [infer Name extends string]
      ? Name
      : never;
