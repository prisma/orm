import {
  type FieldCoordinate,
  type ModelCoordinate,
  modelDisplayName,
} from '@internal/framework-components/control';

/** Joins items into text: "a", "a and b", "a, b and c". */
export function joinedList(items: readonly string[]): string {
  return items.length === 1
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

export function fieldDisplayName(field: FieldCoordinate): string {
  return `${modelDisplayName(field)}.${field.field}`;
}

function namedList(noun: string, names: readonly string[]): string {
  return `${noun}${names.length === 1 ? '' : 's'} ${joinedList(names.map((name) => `"${name}"`))}`;
}

export function modelsText(models: readonly ModelCoordinate[]): string {
  return namedList('model', models.map(modelDisplayName));
}

export function fieldsText(fields: readonly FieldCoordinate[]): string {
  return namedList('field', fields.map(fieldDisplayName));
}

export function capitalized(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

/**
 * The step after every change of the contract source: commands read the emitted contract, not the
 * source, so a change the user makes there reaches them only once it is emitted.
 */
const EMIT_STEP = 'run contract emit';

/** `change`, which does not say where it is made: "X in the contract source, run contract emit". */
export function changeInContractSource(change: string): string {
  return thenEmit(`${change} in the contract source`);
}

/** `change`, which itself says it is made in the contract source, then the emit step: "X, run contract emit". */
export function thenEmit(change: string): string {
  return `${change}, ${EMIT_STEP}`;
}

/** A later change of the contract source, after an earlier one was emitted: "X, run contract emit again". */
export function thenEmitAgain(change: string): string {
  return `${change}, ${EMIT_STEP} again`;
}

/**
 * A change made in two plans, each after its own change of the contract source: `first` frees what
 * the change needs, and `then` makes it. Each plan reads the emitted contract, so each step runs
 * `contract emit` before it plans. With `withStatements`, the first plan repeats the run's
 * statements and the second leaves them out.
 */
export function twoPlansText(first: string, then: string, withStatements = false): string {
  const repeated = withStatements ? ' with the same statements' : '';
  const leftOut = withStatements ? ' without them' : '';
  return `Make the change in two plans: first ${thenEmit(first)}, and plan and apply that${repeated}; then ${thenEmitAgain(then)}, and plan again${leftOut}.`;
}
