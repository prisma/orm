import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase } from '@internal/utils/types';
import {
  MATCHING_DATABASES,
  STRUCTURE_UNCHANGED,
} from '../../control-api/operations/storage-contract';
import { enumValueByHand, notTheNewEnumValue } from '../../control-api/statements/plan-questions';
import { ENTITY_WORDS } from '../../control-api/statements/statement-text';
import type { DeletedSubject } from '../../control-api/types';

/** What a `--delete` deleted, as every message about that answer names it: `the rows of model "Account"`. */
export function deletedDataText({ subject, text }: DeletedSubject): string {
  const named = (kind: keyof typeof ENTITY_WORDS) => `${ENTITY_WORDS[kind]} "${text}"`;
  switch (subject.kind) {
    case 'model':
      return `the rows of ${named(subject.kind)}`;
    case 'field':
    case 'valueObjectField':
      return `the values of ${named(subject.kind)}`;
    case 'enumValue':
      return named(subject.kind);
    case 'storage':
      return `the data of ${named(subject.kind)}`;
    default: {
      const later: FutureCase = subject.kind;
      throw new InvariantError(`db update applied a statement of the subject kind "${later}".`);
    }
  }
}

/**
 * The change a user makes by hand in a database that still holds what a `--delete` deleted: the
 * data it leaves there, and the change as it follows "In each of those databases that still holds
 * …" and as sentences of its own.
 */
interface ByHandEdit {
  readonly inEach: string;
  readonly alone: string;
}

function capitalized(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

function byHandEdit(deleted: DeletedSubject): ByHandEdit {
  const { subject, text, added, addedOptional, enumValue } = deleted;
  switch (subject.kind) {
    case 'model':
      return {
        inEach: `In each of those databases that still holds rows of "${text}", delete those rows by hand.`,
        alone: `Delete ${deletedDataText(deleted)}.`,
      };
    case 'enumValue': {
      if (enumValue === undefined) {
        throw new InvariantError(`A deleted enum value has a stored value: ${text}`);
      }
      const change = `change ${enumValueByHand(enumValue, true)}.${notTheNewEnumValue(enumValue, added)}`;
      return {
        inEach: `In each of those databases, ${change}`,
        alone: `${capitalized(`change ${enumValueByHand(enumValue, false)}.`)}${notTheNewEnumValue(enumValue, added)}`,
      };
    }
    case 'field':
    case 'valueObjectField': {
      const newField = added === undefined ? 'the new field' : `"${added}"`;
      const setThem = `set them to what ${newField} should hold`;
      return {
        inEach: `In each of those databases that still holds values of "${text}", ${addedOptional === true ? `clear them or ${setThem}` : setThem}.`,
        alone:
          addedOptional === true
            ? `Clear ${deletedDataText(deleted)} or set them to what ${newField} should hold.`
            : `Set ${deletedDataText(deleted)} to what ${newField} should hold.`,
      };
    }
    case 'storage':
      return {
        inEach: `In each of those databases that still holds ${deletedDataText(deleted)}, delete that data by hand.`,
        alone: `Delete ${deletedDataText(deleted)}.`,
      };
    default: {
      const later: FutureCase = subject.kind;
      throw new InvariantError(`db update applied a statement of the subject kind "${later}".`);
    }
  }
}

/**
 * Said after `db update --delete` at a storage the run did not change, when the run recorded its
 * answer: the answer is recorded for every database there, so each other one that still holds the
 * deleted data is changed by hand, as the kind of subject needs.
 */
export function unchangedStorageDeleteWarning(deleted: readonly DeletedSubject[]): string {
  const edits = deleted.map(byHandEdit);
  const [only] = edits;
  const shared =
    edits.length === 1 && only !== undefined
      ? `${MATCHING_DATABASES} share this run's answer: db update will not ask this question on any of them again. ${only.inEach}`
      : `${MATCHING_DATABASES} share this run's answers: db update will not ask these questions on any of them again. In each of those databases that still holds data this run deleted, make these changes by hand. ${edits.map(({ alone }) => alone).join(' ')}`;
  return `${STRUCTURE_UNCHANGED}, so ${shared} The database this run changed needs nothing more.`;
}

/** What a re-run `--delete` of `deleted` acts on beyond what this run deleted: what the app has written since. */
function writtenSince(deleted: DeletedSubject): string {
  const { subject, text, added, enumValue } = deleted;
  if (subject.kind === 'enumValue' && enumValue !== undefined) {
    return `acts again on every row that holds ${enumValue.value}, including rows the app has written since this run`;
  }
  if (added !== undefined && subject.kind === 'model') {
    return `also deletes rows of "${added}" the app has written since this run`;
  }
  if (added !== undefined && (subject.kind === 'field' || subject.kind === 'valueObjectField')) {
    return `also deletes values of "${added}" the app has written since this run`;
  }
  return `also deletes anything the app has written since this run where "${text}" was stored`;
}

/**
 * For the warning that a run's answer was not recorded: what the command that gives the answer
 * again also deletes, so the user runs it before the app writes more.
 */
export function deletesWrittenSince(deleted: readonly DeletedSubject[]): string | undefined {
  const [only] = deleted;
  if (only === undefined) return undefined;
  if (deleted.length === 1) {
    return `Its --delete ${writtenSince(only)}, so run it before the app writes more.`;
  }
  return `${deleted.map((each) => `Its --delete ${each.text} ${writtenSince(each)}.`).join(' ')} So run it before the app writes more.`;
}
