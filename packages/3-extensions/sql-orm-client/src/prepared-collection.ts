import type { Contract } from '@internal/contract/types';
import type { AsyncIterableResult, MetaBuilder } from '@internal/framework-components/runtime';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { Preparable } from '@internal/sql-relational-core/plan';
import type { CollectionRowOf, HasNoUniqueFilter, HasRow, HasTypeState } from './collection-types';
import type {
  AggregateBuilder,
  AggregateResult,
  AggregateSpec,
  CheckedFilter,
  CollectionTypeState,
  ModelCallbackTools,
  ShorthandWhereFilter,
  VariantAwareModelAccessor,
  WhereCallbackResult,
} from './types';

export interface PreparedCollection<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
  Row,
  State extends CollectionTypeState,
> extends HasTypeState<State>,
    HasRow<Row> {
  aggregate<Spec extends AggregateSpec, Self extends HasNoUniqueFilter = HasNoUniqueFilter>(
    this: Self,
    selector: (
      aggregate: AggregateBuilder<TContract, ModelName, State['nsId'], State['variantValue']>,
    ) => Spec,
    configure?: (meta: MetaBuilder<'read'>) => void,
  ): Preparable<Record<string, unknown>, Promise<AggregateResult<Spec>>>;
  all<Self extends HasNoUniqueFilter>(
    this: Self,
    configure?: (meta: MetaBuilder<'read'>) => void,
  ): Preparable<Record<string, unknown>, AsyncIterableResult<Row>>;
  first<Self extends HasRow, Given extends object>(
    this: Self,
    filter: CheckedFilter<
      Given,
      ShorthandWhereFilter<TContract, State['nsId'], ModelName>,
      'this value may be undefined; check it before the query; to match rows that have no value, pass null'
    >,
  ): Preparable<Record<string, unknown>, Promise<CollectionRowOf<Self> | null>>;
  first<Given extends object>(
    filter: CheckedFilter<
      Given,
      ShorthandWhereFilter<TContract, State['nsId'], ModelName, State['variantValue']>,
      'this value may be undefined; check it before the query; to match rows that have no value, pass null'
    >,
  ): Preparable<Record<string, unknown>, Promise<Row | null>>;
  first(
    filter: (
      model: VariantAwareModelAccessor<TContract, ModelName, State['variantValue'], State['nsId']>,
      tools: ModelCallbackTools<TContract, ModelName, State['nsId'], State['variantValue']>,
    ) => WhereCallbackResult<TContract>,
    configure?: (meta: MetaBuilder<'read'>) => void,
  ): Preparable<Record<string, unknown>, Promise<Row | null>>;
  first(
    filter: undefined,
    configure: (meta: MetaBuilder<'read'>) => void,
  ): Preparable<Record<string, unknown>, Promise<Row | null>>;
  first<Self extends HasRow, Given extends object>(
    this: Self,
    filter: CheckedFilter<
      Given,
      ShorthandWhereFilter<TContract, State['nsId'], ModelName>,
      'this value may be undefined; check it before the query; to match rows that have no value, pass null'
    >,
    configure: (meta: MetaBuilder<'read'>) => void,
  ): Preparable<Record<string, unknown>, Promise<CollectionRowOf<Self> | null>>;
  first<Given extends object>(
    filter: CheckedFilter<
      Given,
      ShorthandWhereFilter<TContract, State['nsId'], ModelName, State['variantValue']>,
      'this value may be undefined; check it before the query; to match rows that have no value, pass null'
    >,
    configure: (meta: MetaBuilder<'read'>) => void,
  ): Preparable<Record<string, unknown>, Promise<Row | null>>;
  first<Given>(
    filter: CheckedFilter<
      Given,
      ShorthandWhereFilter<TContract, State['nsId'], ModelName, State['variantValue']>,
      'this value may be undefined; check it before the query; to match rows that have no value, pass null',
      'the filter may be undefined; check it before the query, or call first() without an argument to read the first row',
      (
        model: VariantAwareModelAccessor<
          TContract,
          ModelName,
          State['variantValue'],
          State['nsId']
        >,
        tools: ModelCallbackTools<TContract, ModelName, State['nsId'], State['variantValue']>,
      ) =>
        | WhereCallbackResult<TContract>
        | 'the function must return a condition; if the filter is optional, move the test into with()'
    >,
    configure?: (meta: MetaBuilder<'read'>) => void,
  ): Preparable<Record<string, unknown>, Promise<Row | null>>;
  first(): Preparable<Record<string, unknown>, Promise<Row | null>>;
  firstOrThrow<Self extends HasRow, Given extends object>(
    this: Self,
    filter: CheckedFilter<
      Given,
      ShorthandWhereFilter<TContract, State['nsId'], ModelName>,
      'this value may be undefined; check it before the query; to match rows that have no value, pass null'
    >,
  ): Preparable<Record<string, unknown>, Promise<CollectionRowOf<Self>>>;
  firstOrThrow<Given extends object>(
    filter: CheckedFilter<
      Given,
      ShorthandWhereFilter<TContract, State['nsId'], ModelName, State['variantValue']>,
      'this value may be undefined; check it before the query; to match rows that have no value, pass null'
    >,
  ): Preparable<Record<string, unknown>, Promise<Row>>;
  firstOrThrow(
    filter: (
      model: VariantAwareModelAccessor<TContract, ModelName, State['variantValue'], State['nsId']>,
      tools: ModelCallbackTools<TContract, ModelName, State['nsId'], State['variantValue']>,
    ) => WhereCallbackResult<TContract>,
    configure?: (meta: MetaBuilder<'read'>) => void,
  ): Preparable<Record<string, unknown>, Promise<Row>>;
  firstOrThrow(
    filter: undefined,
    configure: (meta: MetaBuilder<'read'>) => void,
  ): Preparable<Record<string, unknown>, Promise<Row>>;
  firstOrThrow<Self extends HasRow, Given extends object>(
    this: Self,
    filter: CheckedFilter<
      Given,
      ShorthandWhereFilter<TContract, State['nsId'], ModelName>,
      'this value may be undefined; check it before the query; to match rows that have no value, pass null'
    >,
    configure: (meta: MetaBuilder<'read'>) => void,
  ): Preparable<Record<string, unknown>, Promise<CollectionRowOf<Self>>>;
  firstOrThrow<Given extends object>(
    filter: CheckedFilter<
      Given,
      ShorthandWhereFilter<TContract, State['nsId'], ModelName, State['variantValue']>,
      'this value may be undefined; check it before the query; to match rows that have no value, pass null'
    >,
    configure: (meta: MetaBuilder<'read'>) => void,
  ): Preparable<Record<string, unknown>, Promise<Row>>;
  firstOrThrow<Given>(
    filter: CheckedFilter<
      Given,
      ShorthandWhereFilter<TContract, State['nsId'], ModelName, State['variantValue']>,
      'this value may be undefined; check it before the query; to match rows that have no value, pass null',
      'the filter may be undefined; check it before the query, or call first() without an argument to read the first row',
      (
        model: VariantAwareModelAccessor<
          TContract,
          ModelName,
          State['variantValue'],
          State['nsId']
        >,
        tools: ModelCallbackTools<TContract, ModelName, State['nsId'], State['variantValue']>,
      ) =>
        | WhereCallbackResult<TContract>
        | 'the function must return a condition; if the filter is optional, move the test into with()'
    >,
    configure?: (meta: MetaBuilder<'read'>) => void,
  ): Preparable<Record<string, unknown>, Promise<Row>>;
  firstOrThrow(): Preparable<Record<string, unknown>, Promise<Row>>;
}
