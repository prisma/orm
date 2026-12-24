/** A value a document holds, with its BSON type as MongoDB's `$type` names it. An object has `fields` and a list has `elements` in place of `value`, unless it was not read any deeper. */
export interface TypedStoredValue {
  readonly type: string;
  /** The value, with a number JavaScript holds exactly as a JavaScript number. */
  readonly value?: unknown;
  readonly fields?: StoredDocument;
  readonly elements?: readonly TypedStoredValue[];
}

/** The fields of a document, or of an object inside one, keyed by the name they are stored under. */
export type StoredDocument = ReadonlyMap<string, TypedStoredValue>;

/** The value without its BSON types. */
export function plainValueOf({ value, fields, elements }: TypedStoredValue): unknown {
  if (fields !== undefined) {
    return Object.fromEntries([...fields].map(([name, field]) => [name, plainValueOf(field)]));
  }
  return elements === undefined ? value : elements.map(plainValueOf);
}
