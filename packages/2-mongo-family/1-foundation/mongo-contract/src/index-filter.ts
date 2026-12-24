import { type ExtendedJsonRefusal, toExtendedJson } from '@internal/mongo-value/extended-json';
import {
  exampleExtendedJson,
  rightExtendedJson,
  typescriptText,
} from '@internal/mongo-value/stored-values';
import { blindCast } from '@internal/utils/casts';
import { notOk, ok, type Result } from '@internal/utils/result';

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

function indexFilterRefusalOf(refusal: ExtendedJsonRefusal): IndexFilterRefusal {
  const { path, found, document } = refusal;
  if (document !== undefined) {
    const right = rightExtendedJson(document);
    const value = right ?? exampleExtendedJson(document);
    return {
      path,
      found,
      fix: refusal.fix,
      spelling: {
        isExample: right === undefined,
        json: JSON.stringify(value),
        typescript: typescriptText(value),
      },
    };
  }
  return {
    path,
    found,
    fix: refusal.kind === 'undefined' ? 'write the value, or leave the condition out' : refusal.fix,
  };
}

/** The filter of an index as a contract holds it: a date, an ObjectId and every other BSON value that JSON has no type for as Extended JSON. A value may be given as itself or in that form. */
export function storedIndexFilter(
  filter: unknown,
): Result<Record<string, unknown>, IndexFilterRefusal> {
  const written = toExtendedJson(filter, { mayBeStored: true });
  return written.ok
    ? ok(
        blindCast<Record<string, unknown>, 'a filter is a document, and stays one'>(
          written.value.json,
        ),
      )
    : notOk(indexFilterRefusalOf(written.failure));
}
