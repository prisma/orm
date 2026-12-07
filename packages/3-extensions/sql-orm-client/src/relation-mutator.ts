import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { ExecutionContext } from '@internal/sql-relational-core/query-lane-context';
import { ifDefined } from '@internal/utils/defined';
import { isRecord } from '@internal/utils/guards';
import { withScopeCopy } from './collection-tables';
import { createModelAccessor, createModelCallbackTools } from './model-accessor';
import type {
  CollectionState,
  ConflictRowCreateInput,
  FilteredRelationMutator,
  ModelCallbackTools,
  MutationCreateInput,
  NestedCreateOptions,
  RelationMutation,
  RelationMutationConnect,
  RelationMutationCreate,
  RelationMutationDisconnect,
  RelationMutationFilter,
  RelationMutationUpdateAllData,
  RelationMutator,
  VariantAwareModelAccessor,
} from './types';

export interface RelationCollection<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
> {
  readonly state: CollectionState;
  readonly ctx: { readonly context: ExecutionContext<Contract<SqlStorage>> };
  readonly modelName: string;
  readonly namespaceId: string;
  where(
    filter: RelationMutationFilter<TContract, ModelName>,
  ): RelationCollection<TContract, ModelName>;
  variant(value: string): RelationCollection<TContract, ModelName>;
}

type RelationUpdateData =
  | RelationMutationUpdateAllData<Contract<SqlStorage>, string>
  | ((
      model: VariantAwareModelAccessor<Contract<SqlStorage>, string, undefined, never>,
      tools: ModelCallbackTools<Contract<SqlStorage>, string, never>,
    ) => RelationMutationUpdateAllData<Contract<SqlStorage>, string>);

function dataOf(
  related: RelationCollection<Contract<SqlStorage>, string>,
  data: RelationUpdateData,
): RelationMutationUpdateAllData<Contract<SqlStorage>, string> {
  if (typeof data !== 'function') {
    return { ...data };
  }
  const { context } = related.ctx;
  const tables = withScopeCopy(related.state.tables);
  return {
    ...data(
      createModelAccessor(
        context,
        related.namespaceId,
        related.modelName,
        tables,
        related.state.variantValue,
      ),
      createModelCallbackTools(context, related.modelName, tables),
    ),
  };
}

function createFilteredRelationMutator(
  related: RelationCollection<Contract<SqlStorage>, string>,
): FilteredRelationMutator<Contract<SqlStorage>, string> {
  return {
    where(input: RelationMutationFilter<Contract<SqlStorage>, string>) {
      return createFilteredRelationMutator(related.where(input));
    },
    updateAll(data: RelationUpdateData) {
      return { kind: 'updateAll', state: related.state, data: dataOf(related, data) };
    },
    deleteAll() {
      return { kind: 'deleteAll', state: related.state };
    },
    updateFirst(data: RelationUpdateData) {
      return { kind: 'updateFirst', state: related.state, data: dataOf(related, data) };
    },
    deleteFirst() {
      return { kind: 'deleteFirst', state: related.state };
    },
  };
}

export function createRelationMutator<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
>(related: RelationCollection<TContract, ModelName>): RelationMutator<TContract, ModelName>;
export function createRelationMutator(
  related: RelationCollection<Contract<SqlStorage>, string>,
): RelationMutator<Contract<SqlStorage>, string> {
  const mutator = {
    ...createFilteredRelationMutator(related),
    create(
      data:
        | MutationCreateInput<Contract<SqlStorage>, string>
        | ConflictRowCreateInput<Contract<SqlStorage>, string>
        | readonly (
            | MutationCreateInput<Contract<SqlStorage>, string>
            | ConflictRowCreateInput<Contract<SqlStorage>, string>
          )[],
      options?: NestedCreateOptions<Contract<SqlStorage>, string>,
    ) {
      const rows = Array.isArray(data) ? [...data] : [data];
      return {
        kind: 'create',
        data: rows,
        ...ifDefined('options', options),
      } as RelationMutationCreate<Contract<SqlStorage>, string>;
    },
    variant(value: string) {
      const variantCollection = related.variant(value);
      const { state } = variantCollection;
      const { variantValue } = state;
      return {
        ...createFilteredRelationMutator(variantCollection),
        create: (
          data:
            | MutationCreateInput<Contract<SqlStorage>, string>
            | ConflictRowCreateInput<Contract<SqlStorage>, string>
            | readonly (
                | MutationCreateInput<Contract<SqlStorage>, string>
                | ConflictRowCreateInput<Contract<SqlStorage>, string>
              )[],
          options?: NestedCreateOptions<Contract<SqlStorage>, string>,
        ): RelationMutationCreate<Contract<SqlStorage>, string> => ({
          ...mutator.create(data, options),
          ...ifDefined('variant', variantValue),
        }),
        connect: (
          criteria: Record<string, unknown> | readonly Record<string, unknown>[],
        ): RelationMutationConnect<Contract<SqlStorage>, string> => ({
          ...mutator.connect(criteria),
          state,
        }),
        disconnect: (
          criteria?: readonly Record<string, unknown>[],
        ): RelationMutationDisconnect<Contract<SqlStorage>, string> => ({
          ...mutator.disconnect(criteria),
          state,
        }),
      };
    },
    connect(criteria: Record<string, unknown> | readonly Record<string, unknown>[]) {
      const values = Array.isArray(criteria) ? [...criteria] : [criteria];
      return {
        kind: 'connect',
        criteria: values,
      } as RelationMutationConnect<Contract<SqlStorage>, string>;
    },
    disconnect(criteria?: readonly Record<string, unknown>[]) {
      if (!criteria) {
        return {
          kind: 'disconnect',
        } as RelationMutationDisconnect<Contract<SqlStorage>, string>;
      }

      return {
        kind: 'disconnect',
        criteria: [...criteria],
      } as RelationMutationDisconnect<Contract<SqlStorage>, string>;
    },
  };
  return mutator as RelationMutator<Contract<SqlStorage>, string>;
}

export function isRelationMutationDescriptor(
  value: unknown,
): value is RelationMutation<Contract<SqlStorage>, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }

  const candidate = value as { kind?: unknown; state?: unknown; data?: unknown };
  if (candidate.kind === 'updateFirst') {
    return hasFilters(candidate.state) && isRecord(candidate.data);
  }
  if (candidate.kind === 'deleteFirst') {
    return hasFilters(candidate.state);
  }
  return (
    candidate.kind === 'create' ||
    candidate.kind === 'connect' ||
    candidate.kind === 'disconnect' ||
    candidate.kind === 'updateAll' ||
    candidate.kind === 'deleteAll'
  );
}

function hasFilters(state: unknown): boolean {
  return isRecord(state) && Array.isArray(state['filters']);
}

export function isRelationMutationCallback(
  value: unknown,
): value is (
  mutator: RelationMutator<Contract<SqlStorage>, string>,
) => RelationMutation<Contract<SqlStorage>, string> {
  return typeof value === 'function';
}
