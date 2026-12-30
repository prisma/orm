import {
  type DocumentFit,
  propertyBsonTypesOf,
  type StoredDocument,
  type TypedStoredValue,
  type ValidatorDocumentShape,
} from '@internal/mongo-contract';
import type { NextAction } from '@internal/utils/structured-error';
import type { Advice } from '../mongo-target-errors';
import { joinedList, quotedList } from './mongo-plan-text';
import { type JsonPathStep, jsonPathText } from './stored-key-path';

/** A field a document has and the new validator does not name. */
export interface UnknownField {
  /** Its stored name, below those of the fields it is inside. */
  readonly path: readonly string[];
  /** The way from the value of the outermost field to this one; empty for a field of the document itself. */
  readonly steps: readonly JsonPathStep[];
  /** Whether documents of another kind may have a field stored there that they need. */
  readonly mayBeNeeded: boolean;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether a value that fits `schema` can have a field at `path`. */
function canHold(schema: unknown, path: readonly string[]): boolean {
  const [name, ...below] = path;
  if (name === undefined) return true;
  if (!isRecord(schema)) return false;
  const { properties, items, oneOf, anyOf, additionalProperties } = schema;
  const parts = [oneOf, anyOf, items].flatMap((part) => (part === undefined ? [] : [part].flat()));
  if (parts.some((part) => canHold(part, path))) return true;
  if (isRecord(properties) && Object.hasOwn(properties, name)) {
    return canHold(properties[name], below);
  }
  const types = propertyBsonTypesOf(schema);
  const allowsObjects =
    types.length === 0
      ? parts.length === 0 && !Object.hasOwn(schema, 'enum')
      : types.includes('object');
  return allowsObjects && additionalProperties !== false;
}

function stepsTo(
  value: TypedStoredValue | undefined,
  names: readonly string[],
): readonly JsonPathStep[] | undefined {
  const [name, ...below] = names;
  if (name === undefined) return [];
  if (value?.elements !== undefined) {
    for (const element of value.elements) {
      const steps = stepsTo(element, names);
      if (steps !== undefined) return [{ kind: 'wildcard' }, ...steps];
    }
    return undefined;
  }
  const field = value?.fields?.get(name);
  const steps = field === undefined ? undefined : stepsTo(field, below);
  return steps === undefined ? undefined : [{ kind: 'member', name }, ...steps];
}

/**
 * The fields that alone keep `document` from fitting. None when it has another problem, since it would still not fit without them, or when it is as near to several kinds, which do not know different fields.
 */
export function unknownFieldsOf(
  document: StoredDocument,
  fit: DocumentFit,
  kindsInCollection: readonly ValidatorDocumentShape[],
): readonly UnknownField[] {
  const [misfit, ...others] = fit.kind === 'misfits' ? fit.misfits : [];
  if (misfit === undefined || others.length > 0) return [];
  if (!misfit.problems.every(({ kind }) => kind === 'undeclared')) return [];
  return misfit.problems.flatMap(({ path }) => {
    const [field, ...below] = path;
    const steps = field === undefined ? undefined : stepsTo(document.get(field), below);
    if (field === undefined || steps === undefined) return [];
    const mayBeNeeded = kindsInCollection.some(({ properties, closed }) =>
      Object.hasOwn(properties, field) ? canHold(properties[field], below) : !closed,
    );
    return [{ path, steps, mayBeNeeded }];
  });
}

function namesOf(fields: readonly UnknownField[]): string {
  return quotedList(fields.map(({ path }) => path.join('.')));
}

function documentsOf(model: string | undefined): string {
  return model === undefined
    ? 'the documents of the same model as that document'
    : `the documents of model ${JSON.stringify(model)}`;
}

/** Which values can go when nobody needs them, and from which documents; it gives no command, because only the user knows that the values are not needed. */
export function removableValuesText(
  collection: string,
  fields: readonly UnknownField[],
  model: string | undefined,
): readonly string[] {
  const free = fields.filter(({ mayBeNeeded }) => !mayBeNeeded);
  const needed = fields.filter(({ mayBeNeeded }) => mayBeNeeded);
  return [
    ...(free.length === 0
      ? []
      : [
          `If nobody needs the values of ${namesOf(free)}, remove them from the documents of collection ${JSON.stringify(collection)}.`,
        ]),
    ...(needed.length === 0
      ? []
      : [
          `If nobody needs the values of ${namesOf(needed)}, remove them only from ${documentsOf(model)}, because other documents of the collection may need theirs.`,
        ]),
  ];
}

const NEW_NAME = '"<new name>"';

function renameCall(collection: string, { path, steps, mayBeNeeded }: UnknownField): string {
  const field = JSON.stringify(path[0]);
  const target = JSON.stringify(collection);
  if (steps.length === 0) {
    const options = mayBeNeeded ? ', { filter: <filter> }' : '';
    return `renameField(${target}, ${field}, ${NEW_NAME}${options})`;
  }
  const filter = mayBeNeeded ? ', filter: <filter>' : '';
  return `renameStoredKey({ collection: ${target}, field: ${field}, path: ${JSON.stringify(jsonPathText(steps))}, to: ${NEW_NAME}${filter} })`;
}

function ifRenamed(fields: readonly UnknownField[]): string {
  return fields.length === 1
    ? `If ${namesOf(fields)} was renamed,`
    : `For each of ${namesOf(fields)} that was renamed,`;
}

const RUN_AGAIN: NextAction = { kind: 'user-choice', label: 'Run the command again' };

/** How to keep the values of fields that were renamed, for a migration on disk: the rename goes into the migration that stopped, which leads to the new contract already, so no plan would find it. */
export function renameInMigration(
  collection: string,
  fields: readonly UnknownField[],
  model: string | undefined,
  dirName: string,
): Advice {
  const file = `migrations/app/${dirName}/migration.ts`;
  const calls = joinedList(fields.map((field) => renameCall(collection, field)));
  const functions = [
    ...new Set(fields.map(({ steps }) => (steps.length === 0 ? 'renameField' : 'renameStoredKey'))),
  ];
  const needed = fields.filter(({ mayBeNeeded }) => mayBeNeeded);
  const filter =
    needed.length === 0
      ? ''
      : ` For <filter>, write one that selects only ${documentsOf(model)}: other documents of the collection may need their ${namesOf(needed)}, and a rename without a filter changes those too.`;
  const edit = `${ifRenamed(fields)} add ${calls} to the operations in ${file}, directly before the collMod( of collection ${JSON.stringify(collection)}, and add ${joinedList(functions)} to the import from "@prisma/orm-mongo/migration". All names are those stored in the database.${filter}`;
  const command = `node ${file}`;
  const run = 'Run the file, which writes its ops.json; until then, the same error comes back';
  return {
    fix: `${edit} Then run the file with \`${command}\`, which writes its ops.json; until then, the same error comes back. Then run the command again.`,
    nextActions: [
      { kind: 'edit-file', label: edit },
      { kind: 'run-command', label: run, command },
      RUN_AGAIN,
    ],
  };
}

/** How to keep the values of fields that were renamed, under `db update`. */
export function renameWithStatement(
  fields: readonly UnknownField[],
  model: string | undefined,
): Advice {
  const owners = new Set(
    fields.map(({ steps }) => (steps.length === 0 ? (model ?? '<Model>') : '<ValueObject>')),
  );
  const flags = [...owners].map((owner) => `--rename ${owner}.<old field>:${owner}.<new field>`);
  const label = `${ifRenamed(fields)} run the command again with ${joinedList(flags)}. These are the names of the fields in the contract; ${namesOf(fields)} ${fields.length === 1 ? 'is the name' : 'are the names'} stored in the database. When Prisma has no saved copy of the contract the database is at, the command says how to save it.`;
  return { fix: label, nextActions: [{ kind: 'user-choice', label }] };
}
