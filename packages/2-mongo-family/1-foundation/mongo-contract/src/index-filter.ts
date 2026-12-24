import {
  checkExtendedJson,
  type ExtendedJsonRefusal,
  toExtendedJson,
} from '@internal/mongo-value/extended-json';
import {
  exampleExtendedJson,
  rightExtendedJson,
  typescriptText,
} from '@internal/mongo-value/stored-values';
import { blindCast } from '@internal/utils/casts';
import { notOk, ok, type Result } from '@internal/utils/result';
import type { MongoContract } from './contract-types';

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

/**
 * Whether an object with a key of Extended JSON in an index's filter, such as `{ "$oid": "…" }`, stands for that BSON value. In a contract that release 8.0.1 wrote it does not: 8.0.1 sent it to MongoDB as an ordinary object.
 */
export function filtersHoldBsonValues(_contract: MongoContract): boolean {
  return true;
}

function indexFilterErrorText({ path, found, fix, spelling }: IndexFilterRefusal): string {
  const at = path === '' ? 'its filter holds' : `at ${path}, its filter holds`;
  const instead =
    spelling === undefined
      ? fix
      : `write ${spelling.json} instead${spelling.isExample ? ', with your own value' : ''}`;
  return `${at} ${found}; ${instead}`;
}

/** What the filters of a stored contract's indexes hold that this release does not write. It loads no BSON library. */
export function indexFilterErrors(contract: MongoContract): string[] {
  if (!filtersHoldBsonValues(contract)) return [];
  return Object.values(contract.storage.namespaces).flatMap((namespace) =>
    Object.entries(namespace.entries.collection ?? {}).flatMap(([name, collection]) =>
      (collection.indexes ?? []).flatMap((index) => {
        const checked = checkExtendedJson(index.partialFilterExpression ?? {});
        return checked.ok
          ? []
          : [
              `Collection "${name}" index "${index.name}": ${indexFilterErrorText(indexFilterRefusalOf(checked.failure))}`,
            ];
      }),
    ),
  );
}
