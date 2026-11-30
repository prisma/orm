import { type CollectionControlPolicies, isManaged } from './collection-control-policies';

export interface ValidatedCollectionsInput {
  readonly controlPolicies: CollectionControlPolicies;
  /** The collections created as time-series collections, on which MongoDB refuses a validator. */
  readonly timeSeriesCollections: ReadonlySet<string>;
}

/** Whether `collection` gets a validator: it is managed, and it is not a time-series collection. */
export function getsValidator(collection: string, input: ValidatedCollectionsInput): boolean {
  return (
    isManaged(collection, input.controlPolicies) && !input.timeSeriesCollections.has(collection)
  );
}
