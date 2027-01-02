import type { ContractModel } from '@internal/contract/types';
import type { MongoModelStorage } from '@internal/mongo-contract';
import type { MongoFilterExpr, MongoRequiredRelation } from '@internal/mongo-query-ast/execution';
import type { MongoPreparedParamRef } from '@internal/mongo-value';

export interface MongoIncludeExpr {
  readonly relationName: string;
  /** The key the related documents have in a document the pipeline returns; the row has them under `relationName`. It must differ from every name the model or one of its variants stores a field or an embed under, and from the alias of every include of another relation: `relationName`, with a number when that is taken. */
  readonly alias: string;
  readonly targetModelName: string;
  readonly targetModel: ContractModel<MongoModelStorage>;
  /** The condition that a related document is of the target model, which only a variant needs, because it shares its collection with its base. */
  readonly variantFilter: MongoFilterExpr | undefined;
  readonly from: string;
  readonly localField: string;
  readonly foreignField: string;
  readonly cardinality: '1:1' | 'N:1' | '1:N' | 'N:M';
  /** Set when the relation is required, so that a read fails if the related document is gone. */
  readonly requiredRelation?: MongoRequiredRelation;
}

export interface MongoCollectionState {
  readonly filters: readonly MongoFilterExpr[];
  /** The condition `variant()` added to `filters`, which names a kind of document and is not a condition a write counts. */
  readonly variantFilter: MongoFilterExpr | undefined;
  /** Whether `where(all())` was called, which lets a bulk write change every document. */
  readonly whereAll: boolean;
  readonly includes: readonly MongoIncludeExpr[];
  readonly orderBy: Readonly<Record<string, 1 | -1>> | undefined;
  readonly selectedFields: readonly string[] | undefined;
  readonly limit: number | MongoPreparedParamRef | undefined;
  readonly offset: number | MongoPreparedParamRef | undefined;
}

export function emptyCollectionState(): MongoCollectionState {
  return {
    filters: [],
    variantFilter: undefined,
    whereAll: false,
    includes: [],
    orderBy: undefined,
    selectedFields: undefined,
    limit: undefined,
    offset: undefined,
  };
}
