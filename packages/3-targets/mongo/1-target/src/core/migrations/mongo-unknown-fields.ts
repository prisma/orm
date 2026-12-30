import {
  canonicalize,
  type DocumentFit,
  type DocumentProblem,
  isSameValidatorSchema,
  type PairedDocumentShape,
  type StoredDocument,
  type TypedStoredValue,
  unaddressableKeyReason,
  type ValidatorDocumentShape,
} from '@internal/mongo-contract';
import type { NextAction } from '@internal/utils/structured-error';
import { type Advice, adviceOfSteps } from '../mongo-target-errors';
import { joinedList, quotedList } from './mongo-plan-text';
import { canHold, fieldInKind, keyInKind } from './mongo-stored-kinds';
import { type JsonPathStep, jsonPathText } from './stored-key-path';

/** A field a document has and the new validator does not name, or one the new validator requires and the document lacks. */
interface ProblemField {
  /** Its stored name, below those of the fields it is inside. */
  readonly path: readonly string[];
  /** The way from the value of the outermost field to this one; empty for a field of the document itself. */
  readonly steps: readonly JsonPathStep[];
}

export interface UnknownField extends ProblemField {
  /** Whether documents of another kind may have a field stored there that they need. */
  readonly mayBeNeeded: boolean;
}

export interface MissingField extends ProblemField {
  /** Whether documents of another kind may do without it, so that a value for every document would be wrong. */
  readonly isOfOneKind: boolean;
  /** Whether it is the discriminator, whose value differs between the variants. */
  readonly isDiscriminator: boolean;
}

/** The fields that a document has and the new validator does not name, and those that it lacks. */
export interface FieldProblems {
  readonly unknown: readonly UnknownField[];
  readonly missing: readonly MissingField[];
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

/** The kinds of document a change starts from and leads to, for telling which other documents may need a field. */
export interface KindsOfChange {
  readonly before: readonly ValidatorDocumentShape[];
  readonly after: readonly ValidatorDocumentShape[];
  /** The kinds of `before` that `after` no longer has. */
  readonly removed: readonly ValidatorDocumentShape[];
  /** The kinds that both have. */
  readonly pairs: readonly PairedDocumentShape[];
  /** The kind of `before` the document is of; `undefined` when that is not certain. */
  readonly own: ValidatorDocumentShape | undefined;
}

/** Whether documents of a kind may have a field at `path`. */
function mayHave(
  { properties, closed }: Pick<ValidatorDocumentShape, 'properties' | 'closed'>,
  [field = '', ...below]: readonly string[],
): boolean {
  return Object.hasOwn(properties, field) ? canHold(properties[field], below) : !closed;
}

/** Whether `kind` had the field only because its root model did, and changed there as the document's own kind does: then a rename of the field is one for both. A field that moves from the root model into its variants can get another name in each. */
function sharesFieldOfRoot(
  kind: ValidatorDocumentShape,
  { own, removed, pairs }: KindsOfChange,
  field: string,
): boolean {
  if (own === undefined || kind.root !== own.root || removed.includes(kind)) return false;
  if (!Object.hasOwn(own.root.properties, field)) return false;
  const afterOf = (before: ValidatorDocumentShape) =>
    pairs.find((pair) => pair.before === before)?.after.properties ?? {};
  const gained = (before: ValidatorDocumentShape) =>
    Object.keys(afterOf(before))
      .filter((name) => !Object.hasOwn(before.properties, name))
      .sort();
  return (
    isSameValidatorSchema(kind.properties[field], own.root.properties[field]) &&
    isSameValidatorSchema(afterOf(kind)[field], afterOf(own)[field]) &&
    canonicalize(gained(kind)) === canonicalize(gained(own))
  );
}

/** The way to an object inside `value` that lacks `key`, and to the key in it. */
function stepsToLacking(
  value: TypedStoredValue | undefined,
  names: readonly string[],
  key: string,
): readonly JsonPathStep[] | undefined {
  if (value?.elements !== undefined) {
    for (const element of value.elements) {
      const steps = stepsToLacking(element, names, key);
      if (steps !== undefined) return [{ kind: 'wildcard' }, ...steps];
    }
    return undefined;
  }
  const [name, ...below] = names;
  if (name === undefined) {
    return value?.fields === undefined || value.fields.has(key)
      ? undefined
      : [{ kind: 'member', name: key }];
  }
  const steps = stepsToLacking(value?.fields?.get(name), below, key);
  return steps === undefined ? undefined : [{ kind: 'member', name }, ...steps];
}

const NONE: FieldProblems = { unknown: [], missing: [] };

/**
 * The fields that keep `document` from fitting, when an operation can put them right: it only has fields that the new validator does not name, or lacks some that it requires, or both, as after the rename of a required field. None when it is as near to several kinds, which know different fields. A document that has unknown fields and another problem, such as a wrong type, is probably of a removed model, and gets none either.
 */
export function fieldProblemsOf(
  document: StoredDocument,
  fit: DocumentFit,
  kinds: KindsOfChange,
): FieldProblems {
  const [misfit, ...others] = fit.kind === 'misfits' ? fit.misfits : [];
  if (misfit === undefined || others.length > 0) return NONE;
  const { problems, shape } = misfit;
  const isUnknown = ({ kind }: DocumentProblem) => kind === 'undeclared';
  const isMissing = ({ kind }: DocumentProblem) => kind === 'missing';
  if (problems.some(isUnknown) && !problems.every((each) => isUnknown(each) || isMissing(each))) {
    return NONE;
  }
  const unknown = problems.filter(isUnknown).flatMap(({ path }): UnknownField[] => {
    const [field, ...below] = path;
    const steps = field === undefined ? undefined : stepsTo(document.get(field), below);
    if (field === undefined || steps === undefined) return [];
    const mayBeNeeded =
      kinds.after.some((kind) => mayHave(kind, path)) ||
      kinds.before.some(
        (kind) =>
          kind !== kinds.own && !sharesFieldOfRoot(kind, kinds, field) && mayHave(kind, path),
      );
    return [{ path, steps, mayBeNeeded }];
  });
  const missing = problems.filter(isMissing).flatMap(({ path }): MissingField[] => {
    const [field, ...below] = path;
    const key = below.at(-1);
    if (field === undefined || path.some((name) => unaddressableKeyReason(name) !== undefined)) {
      return [];
    }
    const steps =
      key === undefined ? [] : stepsToLacking(document.get(field), below.slice(0, -1), key);
    if (steps === undefined) return [];
    const inKind =
      key === undefined ? fieldInKind(field) : keyInKind({ field, steps: steps.slice(0, -1) }, key);
    const isDiscriminator =
      key === undefined && kinds.after.some(({ discriminator }) => discriminator?.field === field);
    const isOfOneKind =
      kinds.removed.length > 0 ||
      kinds.after.some((kind) => kind !== shape && inKind(kind) !== 'required');
    return [{ path, steps, isOfOneKind, isDiscriminator }];
  });
  return { unknown, missing };
}

function namesOf(fields: readonly ProblemField[]): string {
  return quotedList(fields.map(({ path }) => path.join('.')));
}

function documentsOf(model: string | undefined): string {
  return model === undefined
    ? 'the documents of the same model as that document'
    : `the documents of model ${JSON.stringify(model)}`;
}

/** The call that removes the field's values, for a migration on disk. */
function removeCall(collection: string, { path, steps, mayBeNeeded }: UnknownField): string {
  const target = JSON.stringify(collection);
  const field = JSON.stringify(path[0]);
  return steps.length === 0
    ? `unsetField(${target}, ${field}${mayBeNeeded ? ', { filter: <filter> }' : ''})`
    : `removeStoredKey({ collection: ${target}, field: ${field}, path: ${JSON.stringify(jsonPathText(steps))}${mayBeNeeded ? ', filter: <filter>' : ''} })`;
}

/** Which values can go when nobody needs them, and from which documents. It is no step of its own, because only the user knows that the values are not needed. A database that forbids the loss of data gets none: `db migrate` would refuse a migration that removes them. */
export function removableValuesText(
  collection: string,
  fields: readonly UnknownField[],
  model: string | undefined,
  {
    hadValidator,
    inMigration,
    mayLoseData,
  }: {
    readonly hadValidator: boolean;
    readonly inMigration: boolean;
    readonly mayLoseData: boolean;
  },
): readonly string[] {
  if (fields.length === 0 || !mayLoseData) return [];
  const free = fields.filter(({ mayBeNeeded }) => !mayBeNeeded);
  const needed = fields.filter(({ mayBeNeeded }) => mayBeNeeded);
  const functions = new Set(
    fields.map(({ steps }) => (steps.length === 0 ? 'unsetField' : 'removeStoredKey')),
  );
  const how = inMigration
    ? [
        `If no database has applied this migration, it can do that with ${joinedList(fields.map((field) => removeCall(collection, field)))}, directly before its collMod(, and with ${joinedList([...functions])} in the import from "@prisma/orm-mongo/migration".`,
      ]
    : hadValidator
      ? [
          'An update that removes these values has to set bypassDocumentValidation: true, because the old validator may refuse it.',
        ]
      : [];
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
    ...how,
  ];
}

const NEW_NAME = '"<new name>"';

/** The line that renames the field, as it goes into a list of operations. */
function renameLine(collection: string, { path, steps, mayBeNeeded }: UnknownField): string {
  const field = JSON.stringify(path[0]);
  const target = JSON.stringify(collection);
  if (steps.length === 0) {
    const options = mayBeNeeded ? ', { filter: <filter> }' : '';
    return `renameField(${target}, ${field}, ${NEW_NAME}${options}),`;
  }
  const filter = mayBeNeeded ? ', filter: <filter>' : '';
  return `renameStoredKey({ collection: ${target}, field: ${field}, path: ${JSON.stringify(jsonPathText(steps))}, to: ${NEW_NAME}${filter} }),`;
}

/** The line that gives the field a value where it is missing or `null`. */
function fillLine(
  collection: string,
  { path, steps, isOfOneKind, isDiscriminator }: MissingField,
): string {
  const place = `collection: ${JSON.stringify(collection)}, field: ${JSON.stringify(path[0])}`;
  const filter = isOfOneKind || isDiscriminator ? ', filter: <filter>' : '';
  return steps.length === 0
    ? `fillField({ ${place}, value: <value>${filter} }),`
    : `fillStoredKey({ ${place}, path: ${JSON.stringify(jsonPathText(steps))}, value: <value>${filter} }),`;
}

function ifRenamed(fields: readonly UnknownField[]): string {
  return fields.length === 1
    ? `If ${namesOf(fields)} was renamed`
    : `For each of ${namesOf(fields)} that was renamed`;
}

const FILTER_EXAMPLE =
  'such as { <field>: { $exists: true } } with a field that only they have, or { <field>: { $exists: false } } with one that only the others have';

function filterText(fields: readonly UnknownField[], model: string | undefined): string {
  const needed = fields.filter(({ mayBeNeeded }) => mayBeNeeded);
  return needed.length === 0
    ? ''
    : `. For <filter>, write one that selects only ${documentsOf(model)}, ${FILTER_EXAMPLE}: other documents of the collection may need their ${namesOf(needed)}, and a rename without a filter changes those too`;
}

function ifNeeded(fields: readonly UnknownField[]): string {
  return fields.length === 1
    ? `If ${namesOf(fields)} was not renamed, and its values are needed`
    : `If one of ${namesOf(fields)} was not renamed, and its values are needed`;
}

const IF_NOT_APPLIED = 'If no database has applied the migration, you can change it.';

/** Adds `lines` to the operations of a migration, and `functions` to its import. */
function addLines(
  lines: readonly string[],
  place: string,
  functions: readonly string[],
  after: string,
): string {
  return `add ${lines.length === 1 ? 'this line' : 'these lines'} ${place}:\n${lines.join('\n')}\nand add ${joinedList([...new Set(functions)])} to the import from "@prisma/orm-mongo/migration"${after}`;
}

/**
 * How to make the documents fit in the migration that stopped, which is on disk. It leads to the new contract already, so no plan would find a rename, and it must not be deleted to plan it again: later migrations may start from it, and it can hold code the user wrote. A change gives it a new hash, so each step that changes it says that no database may have applied it (ADR 331).
 */
export function changeMigrationSteps(
  collection: string,
  { unknown, missing }: FieldProblems,
  model: string | undefined,
  dirName: string,
): Advice {
  const file = `the migration.ts of migration ${dirName} (in migrations/app/, unless your config keeps migrations elsewhere)`;
  const collMod = `the collMod( of collection ${JSON.stringify(collection)}`;
  const place = `to the operations in ${file}, directly before ${collMod}`;
  const nameOf = (field: string, key: string) => (steps: readonly JsonPathStep[]) =>
    steps.length === 0 ? field : key;
  const rename = nameOf('renameField', 'renameStoredKey');
  const fill = nameOf('fillField', 'fillStoredKey');
  const ofOneKind = missing.filter((each) => each.isOfOneKind && !each.isDiscriminator);
  const discriminators = missing.filter(({ isDiscriminator }) => isDiscriminator);
  const either = (own: string, other: string) =>
    unknown.length === 0 || missing.length === 0
      ? ''
      : `. For ${namesOf(missing)}, add either ${own} or ${other}, never both`;
  const valueText = [
    '. <value> is an aggregation expression, such as "none" or { $toLong: 0 }',
    ...(ofOneKind.length === 0
      ? []
      : [
          `. For <filter>, write one that selects only ${documentsOf(model)}, ${FILTER_EXAMPLE}: other documents of the collection may do without ${namesOf(ofOneKind)}`,
        ]),
    ...(discriminators.length === 0
      ? []
      : [
          `. Write the line for ${namesOf(discriminators)} once for each variant, with its value and a filter that selects its documents`,
        ]),
    either('this value', 'the rename'),
  ].join('');
  return adviceOfSteps([
    ...(unknown.length === 0
      ? []
      : [
          {
            kind: 'edit-file' as const,
            label: `${IF_NOT_APPLIED} ${ifRenamed(unknown)}, ${addLines(
              unknown.map((field) => renameLine(collection, field)),
              place,
              unknown.map(({ steps }) => rename(steps)),
              `. All names are those stored in the database${filterText(unknown, model)}${either('this rename', 'a value')}`,
            )}`,
          },
        ]),
    ...(missing.length === 0
      ? []
      : [
          {
            kind: 'edit-file' as const,
            label: `${IF_NOT_APPLIED} ${unknown.length === 0 ? `To give ${namesOf(missing)} a value` : `If ${namesOf(missing)} is not the new name of another field, but needs a value`}, ${addLines(
              missing.map((field) => fillLine(collection, field)),
              place,
              missing.map(({ steps }) => fill(steps)),
              valueText,
            )}`,
          },
        ]),
    ...(unknown.length === 0
      ? []
      : [
          {
            kind: 'edit-file' as const,
            label: `${IF_NOT_APPLIED} ${ifNeeded(unknown)}, set checkDocuments to false in ${collMod} in ${file}: it then changes the validator without looking at any document. Once this migration is applied, declare the field in the contract source, optional unless every document has it, run contract emit, and plan and apply the next migration. Until that one is applied, MongoDB refuses updates of the documents that have the field`,
          },
        ]),
    {
      kind: 'user-choice',
      label:
        'When you have changed that migration.ts, run it with node, which writes its ops.json; until then, the same error comes back',
    },
    { kind: 'user-choice', label: 'When it has run, run the command again' },
  ]);
}

/** A field's rename in the documents themselves. `$rename` overwrites a value under the new name, so documents that have one are left out; it does not reach into a list. */
function renameByHand(collection: string, { path, steps, mayBeNeeded }: UnknownField): string {
  const name = JSON.stringify(path.join('.'));
  if (steps.some(({ kind }) => kind === 'wildcard')) {
    return `rename ${name} with an update of your own, because $rename does not reach into a list`;
  }
  const newName = JSON.stringify([...path.slice(0, -1), '<new name>'].join('.'));
  const holding = `{ ${name}: { $exists: true }, ${newName}: { $exists: false } }`;
  const q = mayBeNeeded ? `{ $and: [<filter>, ${holding}] }` : holding;
  return `run db.runCommand({ update: ${JSON.stringify(collection)}, updates: [{ q: ${q}, u: { $rename: { ${name}: ${newName} } }, multi: true }], bypassDocumentValidation: true }) in mongosh`;
}

/** How to keep the values of unknown fields, under `db update`. */
export function keepValuesUnderDbUpdate(
  collection: string,
  { unknown: fields, missing }: FieldProblems,
  model: string | undefined,
): Advice {
  const owners = new Set(
    fields.map(({ steps }) => (steps.length === 0 ? (model ?? '<Model>') : '<ValueObject>')),
  );
  const flags = [...owners].map((owner) => `--rename ${owner}.<old field>:${owner}.<new field>`);
  const rename = `${ifRenamed(fields)}, run the command again with ${joinedList(flags)}. These are the names of the fields in the contract; ${namesOf(fields)} ${fields.length === 1 ? 'is the name' : 'are the names'} stored in the database. When Prisma has no saved copy of the contract the database is at, the command says how to save it`;
  const byHand = joinedList(fields.map((field) => renameByHand(collection, field)));
  return adviceOfSteps([
    { kind: 'user-choice', label: rename },
    {
      kind: 'user-choice',
      label: `If Prisma refuses that --rename because it has already happened, change the documents yourself: ${byHand}${filterText(fields, model)}. That leaves out a document that already has a value under the new name: decide which of the two values stays, and remove the other field from that document. Then run the command again without --rename`,
    },
    {
      kind: 'edit-file',
      label: `${ifNeeded(fields)}, declare the field in the contract source, optional unless every document has it; then run contract emit, and run the command again`,
    },
    ...(missing.length === 0
      ? []
      : [
          valueByHand(
            `If ${namesOf(missing)} is not the new name of another field, give it a value`,
            collection,
            missing,
            model,
          ),
        ]),
  ]);
}

function valueByHand(
  lead: string,
  collection: string,
  missing: readonly MissingField[],
  model: string | undefined,
): NextAction {
  const isForSome = missing.some((each) => each.isOfOneKind || each.isDiscriminator);
  const documents = isForSome
    ? `${documentsOf(model)} that lack it`
    : 'every document that lacks it';
  const [only, ...others] = missing;
  const name = JSON.stringify(only?.path[0]);
  const command =
    only === undefined || others.length > 0 || only.steps.length > 0
      ? ''
      : `, such as db.runCommand({ update: ${JSON.stringify(collection)}, updates: [{ q: ${isForSome ? `{ $and: [<filter>, { ${name}: null }] }` : `{ ${name}: null }`}, u: { $set: { ${name}: <value> } }, multi: true }], bypassDocumentValidation: true })`;
  return {
    kind: 'user-choice',
    label: `${lead} in ${documents}, with an update in mongosh that sets bypassDocumentValidation: true${command}; then run the command again`,
  };
}

/** How to give required fields a value under `db update`, when no `--backfill` can be planned for them. */
export function giveValuesUnderDbUpdate(
  collection: string,
  missing: readonly MissingField[],
  model: string | undefined,
): Advice {
  return adviceOfSteps([
    valueByHand(`Give ${namesOf(missing)} a value`, collection, missing, model),
  ]);
}

/** How to make the documents of this one database fit by hand, which leaves the files of a migration that another database has applied as they are. */
export function changeDocumentsSteps(
  collection: string,
  { unknown, missing }: FieldProblems,
  model: string | undefined,
): readonly NextAction[] {
  const applied = 'If a database has applied the migration, you can leave its files as they are';
  return [
    ...(unknown.length === 0
      ? []
      : [
          {
            kind: 'user-choice' as const,
            label: `${applied} and change the documents of this database. ${ifRenamed(unknown)}, ${joinedList(unknown.map((field) => renameByHand(collection, field)))}${filterText(unknown, model)}. That leaves out a document that already has a value under the new name. Then run the command again`,
          },
        ]),
    ...(missing.length === 0
      ? []
      : [
          valueByHand(
            `${applied} and change the documents of this database. ${unknown.length === 0 ? `Give ${namesOf(missing)} a value` : `If ${namesOf(missing)} is not the new name of another field, give it a value`}`,
            collection,
            missing,
            model,
          ),
        ]),
  ];
}
