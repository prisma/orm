import { blindCast } from '@internal/utils/casts';
import { isRecord } from '@internal/utils/guards';
import type { StripRowType } from './collection-internal-types';
import type { CollectionState, IncludeCombine, IncludeCombineBranch, IncludeScalar } from './types';

interface CollectionStateCarrier {
  readonly state: CollectionState;
}

export function createIncludeScalar<Result>(
  fn: IncludeScalar<Result>['fn'],
  state: CollectionState,
  column?: string,
): IncludeScalar<Result> {
  return blindCast<IncludeScalar<Result>, 'RowType is a compile-time-only result witness'>({
    kind: 'includeScalar',
    fn,
    state,
    ...(column !== undefined ? { column } : {}),
  } satisfies StripRowType<IncludeScalar<Result>>);
}

export function createIncludeCombine<ResultShape extends Record<string, unknown>>(
  branches: Record<string, IncludeCombineBranch>,
): IncludeCombine<ResultShape> {
  return blindCast<IncludeCombine<ResultShape>, 'RowType is a compile-time-only result witness'>({
    kind: 'includeCombine',
    branches,
  } satisfies StripRowType<IncludeCombine<ResultShape>>);
}

export function isIncludeScalar(value: unknown): value is IncludeScalar<unknown> {
  if (!isRecord(value)) {
    return false;
  }

  // The operation vocabulary is open: any string names a potentially
  // contributed operation, so validity is shape-only.
  return (
    value['kind'] === 'includeScalar' &&
    typeof value['fn'] === 'string' &&
    isCollectionState(value['state'])
  );
}

export function isIncludeCombine(value: unknown): value is IncludeCombine<Record<string, unknown>> {
  if (!isRecord(value)) {
    return false;
  }

  if (value['kind'] !== 'includeCombine') {
    return false;
  }

  if (!isRecord(value['branches'])) {
    return false;
  }

  return Object.values(value['branches']).every(
    (branch) =>
      isRecord(branch) &&
      ((branch['kind'] === 'rows' && isCollectionState(branch['state'])) ||
        (branch['kind'] === 'scalar' && isIncludeScalar(branch['selector']))),
  );
}

export function isCollectionStateCarrier(value: unknown): value is CollectionStateCarrier {
  return isRecord(value) && isCollectionState(value['state']);
}

function isCollectionState(value: unknown): value is CollectionState {
  if (!isRecord(value) || !isRecord(value['tables'])) {
    return false;
  }
  const tables = value['tables'];
  const scope = tables['scope'];
  const root = tables['root'];
  const variants = tables['variants'];
  return (
    Array.isArray(value['filters']) &&
    Array.isArray(value['includes']) &&
    isRecord(scope) &&
    typeof scope['alias'] === 'function' &&
    typeof scope['aliasTable'] === 'function' &&
    typeof scope['copy'] === 'function' &&
    isRecord(root) &&
    typeof root['alias'] === 'string' &&
    isRecord(root['storage']) &&
    typeof root['storage']['namespaceId'] === 'string' &&
    typeof root['storage']['tableName'] === 'string' &&
    typeof root['column'] === 'function' &&
    typeof root['tableSource'] === 'function' &&
    isRecord(variants) &&
    typeof variants['get'] === 'function' &&
    typeof variants['values'] === 'function'
  );
}
