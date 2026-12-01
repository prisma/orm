import {
  type FieldCoordinate,
  type ModelCoordinate,
  modelDisplayName,
} from '@internal/framework-components/control';

/** The databases a refusal's by-hand change is for: the rename it offers may alter their structure, so no snapshot is shared yet. */
export const APPLIED_DATABASES = 'each database you apply this rename to';

/**
 * The commands a refusal for a narrower command points to. `{bin}` stands for the binary the user
 * ran, which the surface that renders the refusal fills in; the family does not know it, nor the
 * `--config` and `--db` of the run, so it names commands and never gives one to run as written.
 */
export const COMMANDS_ALLOWING_EVERY_CHANGE = '`{bin} db update` or `{bin} migration plan`';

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
