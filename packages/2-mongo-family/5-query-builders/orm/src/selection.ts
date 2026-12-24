import { DOCUMENT_ID } from '@internal/mongo-contract';
import type { MongoCollectionState } from './collection-state';

/**
 * The stored keys a selection keeps: the selected fields and the included relations. `_id` is among them only when selected. `undefined` when nothing is selected, so the whole document is kept.
 */
export function keptStoredKeys(
  state: Pick<MongoCollectionState, 'selectedFields' | 'includes'>,
): ReadonlySet<string> | undefined {
  const selected = state.selectedFields;
  if (selected === undefined || selected.length === 0) return undefined;
  return new Set([...selected, ...state.includes.map((include) => include.alias)]);
}

/** The `$project` stage document that keeps `kept`, and `_id`, so that a document that does not fit can be named. {@link projectDocument} drops an `_id` that was not selected. */
export function projectionOf(kept: ReadonlySet<string>): Record<string, 1> {
  return Object.fromEntries([...kept, DOCUMENT_ID].map((key) => [key, 1]));
}

/** `document` with only the keys of `kept`. */
export function projectDocument(document: unknown, kept: ReadonlySet<string> | undefined): unknown {
  if (kept === undefined || typeof document !== 'object' || document === null) return document;
  return Object.fromEntries(Object.entries(document).filter(([key]) => kept.has(key)));
}
