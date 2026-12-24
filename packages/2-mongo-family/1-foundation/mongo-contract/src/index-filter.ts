import { type ExtendedJsonRefusal, toExtendedJson } from '@internal/mongo-value/extended-json';
import {
  exampleExtendedJson,
  rightExtendedJson,
  typescriptText,
} from '@internal/mongo-value/stored-values';
import { blindCast } from '@internal/utils/casts';
import { ifDefined } from '@internal/utils/defined';
import { notOk, ok, type Result } from '@internal/utils/result';
import { type ReorderedDocument, reorderedDocumentIn } from './compared-documents';

/** A value of an index's filter that a contract cannot hold as it is written. Each authoring surface leads with its own subject and gives the fix in its own language. */
export interface IndexFilterRefusal {
  /** Where the value is in the filter, such as `createdBy.$gte`; empty for the filter itself. */
  readonly path: string;
  /** What is there. */
  readonly found: string;
  /** What to write instead, as an instruction. */
  readonly fix: string;
  /** For a value in Extended JSON that is spelled in another way: the right spelling, or an example of it when the text names no value for certain. */
  readonly spelling?: {
    readonly isExample: boolean;
    readonly json: string;
    readonly typescript: string;
  };
}

/** The object at a refusal's path. A key can contain a dot, so each key is tried against the start of the path. */
function objectAt(value: unknown, path: string): object | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  if (path === '') return value;
  for (const [key, entry] of Object.entries(value)) {
    const found =
      path === key
        ? objectAt(entry, '')
        : path.startsWith(`${key}.`)
          ? objectAt(entry, path.slice(key.length + 1))
          : undefined;
    if (found !== undefined) return found;
  }
  return undefined;
}

function spellingOf(document: object): IndexFilterRefusal['spelling'] {
  const right = rightExtendedJson(document);
  const value = right ?? exampleExtendedJson(document);
  return {
    isExample: right === undefined,
    json: JSON.stringify(value),
    typescript: typescriptText(value),
  };
}

function indexFilterRefusalOf(
  { path, found, fix, kind }: ExtendedJsonRefusal,
  filter: unknown,
): IndexFilterRefusal {
  const document = kind === 'extendedJsonKey' ? objectAt(filter, path) : undefined;
  return {
    path,
    found,
    fix: kind === 'undefined' ? 'write the value, or leave the condition out' : fix,
    ...ifDefined('spelling', document && spellingOf(document)),
  };
}

function reorderedDocumentRefusalOf({ path, field, keys }: ReorderedDocument): IndexFilterRefusal {
  // `$ref` and `$db` say where a reference points; `$id` is what tells two of them apart.
  const compared = keys.includes('$ref') ? ['$id'] : keys;
  const paths = compared.map((key) => `"${field}.${key}"`).join(' and ');
  return {
    path,
    found: `an object with the keys ${keys.map((key) => `"${key}"`).join(', ')}, which MongoDB compares in this order and a contract stores sorted`,
    fix: `compare the ${compared.length === 1 ? 'path' : 'paths'} ${paths} instead of the whole object`,
  };
}

/** The filter of an index as a contract holds it: a date, an ObjectId and every other BSON value that JSON has no type for as Extended JSON. A value may be given as itself or in that form. A comparison with a whole object is refused when the contract would store the object's keys in another order. */
export function storedIndexFilter(
  filter: unknown,
): Result<Record<string, unknown>, IndexFilterRefusal> {
  const written = toExtendedJson(filter, { mayBeStored: true });
  if (!written.ok) return notOk(indexFilterRefusalOf(written.failure, filter));
  const stored = blindCast<Record<string, unknown>, 'a filter is a document, and stays one'>(
    written.value.json,
  );
  const reordered = reorderedDocumentIn(stored);
  return reordered === undefined ? ok(stored) : notOk(reorderedDocumentRefusalOf(reordered));
}
