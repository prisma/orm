import type { Contract } from '@internal/contract/types';
import type { AsyncIterableResult, MetaBuilder } from '@internal/framework-components/runtime';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { Preparable } from '@internal/sql-relational-core/plan';
import type { CheckedWhereObject, FirstCallback } from './collection-internal-types';
import type { CollectionRowOf, HasNoUniqueFilter, HasRow, HasTypeState } from './collection-types';
import type {
  AggregateBuilder,
  AggregateResult,
  AggregateSpec,
  CollectionTypeState,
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
    selector: (aggregate: AggregateBuilder<TContract, ModelName, State['nsId']>) => Spec,
    configure?: (meta: MetaBuilder<'read'>) => void,
  ): Preparable<Record<string, unknown>, Promise<AggregateResult<Spec>>>;
  all<Self extends HasNoUniqueFilter>(
    this: Self,
    configure?: (meta: MetaBuilder<'read'>) => void,
  ): Preparable<Record<string, unknown>, AsyncIterableResult<Row>>;
  first<Self extends HasRow, Given extends object>(
    this: Self,
    filter: CheckedWhereObject<TContract, State['nsId'], ModelName, Given>,
    configure?: (meta: MetaBuilder<'read'>) => void,
  ): Preparable<Record<string, unknown>, Promise<CollectionRowOf<Self> | null>>;
  first<Given extends object>(
    filter: CheckedWhereObject<TContract, State['nsId'], ModelName, Given>,
    configure?: (meta: MetaBuilder<'read'>) => void,
  ): Preparable<Record<string, unknown>, Promise<Row | null>>;
  first<Given extends object>(
    filter: CheckedWhereObject<TContract, State['nsId'], ModelName, Given> | undefined,
    configure: ((meta: MetaBuilder<'read'>) => void) | undefined,
  ): Preparable<Record<string, unknown>, Promise<Row | null>>;
  first(
    filter: FirstCallback<TContract, State['nsId'], ModelName, State['variantValue']>,
    configure?: (meta: MetaBuilder<'read'>) => void,
  ): Preparable<Record<string, unknown>, Promise<Row | null>>;
  first(
    filter: FirstCallback<TContract, State['nsId'], ModelName, State['variantValue']> | undefined,
    configure: ((meta: MetaBuilder<'read'>) => void) | undefined,
  ): Preparable<Record<string, unknown>, Promise<Row | null>>;
  first(): Preparable<Record<string, unknown>, Promise<Row | null>>;
  firstOrThrow<Self extends HasRow, Given extends object>(
    this: Self,
    filter: CheckedWhereObject<TContract, State['nsId'], ModelName, Given>,
    configure?: (meta: MetaBuilder<'read'>) => void,
  ): Preparable<Record<string, unknown>, Promise<CollectionRowOf<Self>>>;
  firstOrThrow<Given extends object>(
    filter: CheckedWhereObject<TContract, State['nsId'], ModelName, Given>,
    configure?: (meta: MetaBuilder<'read'>) => void,
  ): Preparable<Record<string, unknown>, Promise<Row>>;
  firstOrThrow<Given extends object>(
    filter: CheckedWhereObject<TContract, State['nsId'], ModelName, Given> | undefined,
    configure: ((meta: MetaBuilder<'read'>) => void) | undefined,
  ): Preparable<Record<string, unknown>, Promise<Row>>;
  firstOrThrow(
    filter: FirstCallback<TContract, State['nsId'], ModelName, State['variantValue']>,
    configure?: (meta: MetaBuilder<'read'>) => void,
  ): Preparable<Record<string, unknown>, Promise<Row>>;
  firstOrThrow(
    filter: FirstCallback<TContract, State['nsId'], ModelName, State['variantValue']> | undefined,
    configure: ((meta: MetaBuilder<'read'>) => void) | undefined,
  ): Preparable<Record<string, unknown>, Promise<Row>>;
  firstOrThrow(): Preparable<Record<string, unknown>, Promise<Row>>;
}
