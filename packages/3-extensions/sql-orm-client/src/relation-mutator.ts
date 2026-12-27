import type { Contract } from '@internal/contract/types';
import type { SqlStorage } from '@internal/sql-contract/types';
import type { ExecutionContext } from '@internal/sql-relational-core/execution-context';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { isRecord } from '@internal/utils/guards';
import { addressedName } from './collection-contract';
import { withScopeCopy } from './collection-tables';
import { createModelAccessor, createModelCallbackTools } from './model-accessor';
import { ormError } from './orm-errors';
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
import { assertFilter, describeGiven, isPromise, markNestedWrite } from './undefined-values';
import { isWhereDirectInput } from './where-interop';
import { assertCreatesThroughVariant } from './write-guards';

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

type RelationUpdateData<TContract extends Contract<SqlStorage>, ModelName extends string> =
  | RelationMutationUpdateAllData<TContract, ModelName>
  | ((
      model: VariantAwareModelAccessor<TContract, ModelName, undefined, never>,
      tools: ModelCallbackTools<TContract, ModelName, never>,
    ) => RelationMutationUpdateAllData<TContract, ModelName>);

function dataOf<TContract extends Contract<SqlStorage>, ModelName extends string>(
  related: RelationCollection<TContract, ModelName>,
  data: RelationUpdateData<TContract, ModelName>,
): RelationMutationUpdateAllData<TContract, ModelName> {
  if (typeof data !== 'function') {
    return { ...data };
  }
  const { context } = related.ctx;
  const tables = withScopeCopy(related.state.tables);
  const resolve = blindCast<
    (
      model: VariantAwareModelAccessor<Contract<SqlStorage>, string, string | undefined, string>,
      tools: ModelCallbackTools<Contract<SqlStorage>, string, string, string | undefined>,
    ) => RelationMutationUpdateAllData<TContract, ModelName>,
    "the related collection is the relation's target model in its namespace, so the accessor and tools built from its model name and namespace are the ones the callback's ModelName and NsId describe"
  >(data);
  return {
    ...resolve(
      createModelAccessor(
        context,
        related.namespaceId,
        related.modelName,
        tables,
        related.state.variantValue,
      ),
      createModelCallbackTools(
        context,
        related.namespaceId,
        related.modelName,
        tables,
        related.state.variantValue,
      ),
    ),
  };
}

function nameOf<TContract extends Contract<SqlStorage>, ModelName extends string>({
  ctx,
  namespaceId,
  modelName,
  state,
}: RelationCollection<TContract, ModelName>): string {
  return addressedName(ctx.context.contract, namespaceId, modelName, state.variantValue);
}

type DisconnectArguments = [criteria?: readonly Record<string, unknown>[]];

function createFilteredRelationMutator<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
>(
  related: RelationCollection<TContract, ModelName>,
): FilteredRelationMutator<TContract, ModelName> {
  return {
    where(input) {
      if (typeof input !== 'function' && !isWhereDirectInput(input)) {
        assertFilter(input, { model: nameOf(related), method: 'where', nestedWrite: true });
      }
      markNestedWrite(related);
      return createFilteredRelationMutator<TContract, ModelName>(
        related.where(
          blindCast<
            RelationMutationFilter<TContract, ModelName>,
            'a checked filter is a filter of the same model'
          >(input),
        ),
      );
    },
    updateAll(data: RelationUpdateData<TContract, ModelName>) {
      return { kind: 'updateAll', state: related.state, data: dataOf(related, data) };
    },
    deleteAll() {
      return { kind: 'deleteAll', state: related.state };
    },
    updateFirst(data: RelationUpdateData<TContract, ModelName>) {
      return { kind: 'updateFirst', state: related.state, data: dataOf(related, data) };
    },
    deleteFirst() {
      return { kind: 'deleteFirst', state: related.state };
    },
  };
}

type CreateData<TContract extends Contract<SqlStorage>, ModelName extends string> =
  | MutationCreateInput<TContract, ModelName>
  | ConflictRowCreateInput<TContract, ModelName>;

/** The operations on related rows that carry the variant their collection is narrowed to, if it is. */
function createVariantAwareMutator<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
>(related: RelationCollection<TContract, ModelName>) {
  const { state } = related;
  const { variantValue } = state;
  const narrowed = variantValue === undefined ? undefined : state;
  return {
    ...createFilteredRelationMutator<TContract, ModelName>(related),
    create(
      data: CreateData<TContract, ModelName> | readonly CreateData<TContract, ModelName>[],
      options?: NestedCreateOptions<TContract, ModelName>,
    ) {
      const { modelName, namespaceId } = related;
      assertCreatesThroughVariant(
        related.ctx.context.contract,
        { modelName, namespaceId, variantValue },
        'create',
      );
      const rows = Array.isArray(data) ? [...data] : [data];
      return {
        kind: 'create',
        data: rows,
        ...ifDefined('options', options),
        ...ifDefined('variant', variantValue),
      } as RelationMutationCreate<TContract, ModelName>;
    },
    connect(criteria: Record<string, unknown> | readonly Record<string, unknown>[]) {
      const values = Array.isArray(criteria) ? [...criteria] : [criteria];
      return {
        kind: 'connect',
        criteria: values,
        ...ifDefined('state', narrowed),
      } as RelationMutationConnect<TContract, ModelName>;
    },
    disconnect(...args: DisconnectArguments) {
      const [criteria] = args;
      if (args.length > 0 && !Array.isArray(criteria)) {
        throw ormError(
          'ORM.ARGUMENT_INVALID',
          `Cannot disconnect ${nameOf(related)}: disconnect takes a list of criteria, and was given ${describeGiven(criteria)}`,
          {
            why: 'Without criteria, disconnect unlinks every related row.',
            nextActions: [
              {
                kind: 'user-choice',
                label: isPromise(criteria)
                  ? 'Await the promise, and pass its result.'
                  : `${isRecord(criteria) ? 'Pass a list, as in disconnect([{ id: 1 }]).' : 'Check the criteria before the call.'} Where the relation allows it, disconnect() without an argument unlinks every related row.`,
              },
            ],
            meta: {
              model: nameOf(related),
              method: 'disconnect',
              problem: criteria === undefined ? 'undefined-filter-value' : 'not-a-filter',
            },
          },
        );
      }
      return {
        kind: 'disconnect',
        ...ifDefined('criteria', criteria === undefined ? undefined : [...criteria]),
        ...ifDefined('state', narrowed),
      } as RelationMutationDisconnect<TContract, ModelName>;
    },
  };
}

export function createRelationMutator<
  TContract extends Contract<SqlStorage>,
  ModelName extends string,
>(related: RelationCollection<TContract, ModelName>): RelationMutator<TContract, ModelName> {
  const mutator = {
    ...createVariantAwareMutator<TContract, ModelName>(related),
    variant: (value: string) => createVariantAwareMutator(related.variant(value)),
  };
  return mutator as RelationMutator<TContract, ModelName>;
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
