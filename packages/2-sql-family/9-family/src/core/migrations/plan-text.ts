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
 * A change made in two plans, each after its own change of the contract source: `first` frees what
 * the change needs, and `then` makes it. Each plan reads the emitted contract, so each step runs
 * `contract emit` before it plans. `statements` names the statements the first plan repeats and the
 * second leaves out; `firstDoes` says what applying the first plan achieves.
 */
export function twoPlansText(
  first: string,
  then: string,
  options: {
    readonly statements?: 'statement' | 'statements' | undefined;
    readonly firstDoes?: string | undefined;
  } = {},
): string {
  const { statements, firstDoes } = options;
  const repeated = statements === undefined ? '' : ` with the same ${statements}`;
  const leftOut =
    statements === undefined ? '' : ` without ${statements === 'statement' ? 'it' : 'them'}`;
  const achieves = firstDoes === undefined ? '' : `, ${firstDoes}`;
  return `Make the change in two plans: first ${first}, run contract emit, and plan and apply that${repeated}${achieves}; then ${then}, run contract emit again, and plan again${leftOut}.`;
}
