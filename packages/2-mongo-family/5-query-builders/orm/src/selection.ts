import type { MongoCollectionState } from './collection-state';

/**
 * The stored keys a selection keeps: the selected fields and the included relations. `_id` is kept only when selected. `undefined` when nothing is selected, so the whole document is kept.
 */
export function keptStoredKeys(
  state: Pick<MongoCollectionState, 'selectedFields' | 'includes'>,
): ReadonlySet<string> | undefined {
  const selected = state.selectedFields;
  if (selected === undefined || selected.length === 0) return undefined;
  return new Set([...selected, ...state.includes.map((include) => include.relationName)]);
}

/** The `$project` stage document that keeps `kept`, and drops `_id` unless it is kept. */
export function projectionOf(kept: ReadonlySet<string>): Record<string, 0 | 1> {
  const projection: Record<string, 0 | 1> = Object.fromEntries([...kept].map((key) => [key, 1]));
  return kept.has('_id') ? projection : { ...projection, _id: 0 };
}

/** `document` with only the keys of `kept`, as `projectionOf(kept)` returns it from the database. */
export function projectDocument(document: unknown, kept: ReadonlySet<string> | undefined): unknown {
  if (kept === undefined || typeof document !== 'object' || document === null) return document;
  return Object.fromEntries(Object.entries(document).filter(([key]) => kept.has(key)));
}
