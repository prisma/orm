import {
  asNamespaceId,
  type ContractModelBase,
  type ContractWithDomain,
  valueObjectAt,
} from '@internal/contract/types';
import type { CliStructuredError } from '@internal/errors/control';
import {
  type EnumValueCoordinate,
  enumValueStatementText,
  type FieldCoordinate,
  fieldStatementText,
  type KeepDataEdit,
  type MigrationDataLossKind,
  type MigrationPlanNamespaces,
  type MigrationSubject,
  type ModelCoordinate,
  migrationSubjectKey,
  modelStatementText,
  type ResolvedMigrationStatement,
  type ValueObjectFieldCoordinate,
  valueObjectFieldStatementText,
} from '@internal/framework-components/control';
import { canonicalizeJson } from '@internal/framework-components/utils';
import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import { notOk, ok, type Result } from '@internal/utils/result';
import type { FutureCase, NonExhaustive } from '@internal/utils/types';
import {
  errorConsentUnused,
  errorPlanAnswerInvalid,
  errorStatementAnswersNoQuestion,
  errorStatementDidNotResolveLoss,
  storeOriginSnapshotSteps,
  type UnusedConsent,
} from '../../utils/cli-errors';
import { type CliInvocation, printedWayToTarget, quotedPlan } from '../../utils/printed-command';
import type { MigrationPlanArguments } from '../operations/plan-arguments';
import type { ConsentVerb } from './parse-consent';
import { resolveStatements } from './resolve-statements';
import { statementFlag } from './statement-flag';
import { ENTITY_WORDS, type StatementText } from './statement-text';
import { newVariantsOfBase, variantValue, variantValueChanged } from './variants';

function ownEntry<Entry>(
  entries: Readonly<Record<string, Entry>> | undefined,
  name: string,
): Entry | undefined {
  return entries !== undefined && Object.hasOwn(entries, name) ? entries[name] : undefined;
}

function domainModel(contract: ContractWithDomain | undefined, namespaceId: string, model: string) {
  return ownEntry(ownEntry(contract?.domain.namespaces, namespaceId)?.models, model);
}

function domainEnum(contract: ContractWithDomain | undefined, namespaceId: string, name: string) {
  return ownEntry(ownEntry(contract?.domain.namespaces, namespaceId)?.enum, name);
}

/** A verb a plan question accepts. */
export type PlanQuestionVerb = NonExhaustive<'rename' | 'convert' | 'delete' | 'allow'>;

/** What an answer's verb does: plan again with a statement, or consent to the plan. */
export type AnswerVerb =
  | { readonly plans: 'rename' | 'convert' }
  | { readonly consents: ConsentVerb };

const ANSWER_VERBS: ReadonlyMap<PlanQuestionVerb, AnswerVerb> = new Map<
  PlanQuestionVerb,
  AnswerVerb
>([
  ['rename', { plans: 'rename' }],
  ['convert', { plans: 'convert' }],
  ['delete', { consents: 'delete' }],
  ['allow', { consents: 'allow' }],
]);

/** What an answer's verb does. Answers are checked against their questions first, so a verb no question of this release asks with is a bug. */
export function answerVerbOf(verb: PlanQuestionVerb): AnswerVerb {
  const known = ANSWER_VERBS.get(verb);
  if (known === undefined) {
    throw new InvariantError(`answerQuestions answered with the verb "${verb}".`);
  }
  return known;
}

/**
 * What a command asks about one operation of a plan: the question, its subject written as the
 * statement names it, and the verbs that answer it. A command hands it to its prompt.
 */
export interface PlanQuestion {
  readonly question: string;
  readonly subject: string;
  /** The namespace of a data-loss question's model or field when the destination removed it: a `delete` of it answers the question too. */
  readonly removedNamespace?: string;
  readonly verbs: readonly PlanQuestionVerb[];
  readonly forms: { readonly rename?: string; readonly convert?: string };
  readonly validate: (verb: PlanQuestionVerb, text: string) => string | undefined;
  /**
   * Whether an answer is the removed namespace's own, a `delete` or a `rename` of the namespace,
   * which answers its other questions too; `undefined` for any other answer.
   */
  readonly namespaceAnswer?: (verb: PlanQuestionVerb, text: string) => NamespaceAnswer | undefined;
  /** The ways to keep the subject's data the question names, which a refusal to answer leads with. */
  readonly keepDataWays?: readonly string[];
}

/** How an answer answers a removed namespace as a whole. */
export type NamespaceAnswer = NonExhaustive<'delete' | 'rename'>;

export interface PlanAnswer {
  readonly verb: PlanQuestionVerb;
  readonly text: string;
}

/**
 * Asks every question at once and returns one answer per question, in question order, with a verb
 * and text the question accepts. To refuse, throw. It is called at least once per apply, with an
 * empty list when nothing is in question, including under `acceptDataLoss: true`; return `[]`
 * then. Beside a `rename` or `convert` answer, which plans again, a question may be left
 * `undefined`: it is asked again, as the new plan has it.
 */
export type AnswerPlanQuestions = (
  questions: readonly PlanQuestion[],
  answeredWithoutAsking?: readonly AnsweredWithoutAsking[],
) => Promise<readonly (PlanAnswer | undefined)[]>;

/**
 * A subject a run answered without asking, because `consentAll` covers its verb: a consent flag
 * the user gave for it anyway is used, not unused.
 */
export interface AnsweredWithoutAsking {
  readonly verb: NonExhaustive<'delete' | 'allow'>;
  readonly subject: string;
  readonly removedNamespace?: string;
}

/**
 * An operation of a plan with its subject and the label of that operation. `operationIndex` is
 * its position among the operations the result lists; `undefined` when the plan could not resolve
 * it.
 */
export interface PlannedSubject {
  readonly operationIndex: number | undefined;
  readonly label: string;
  readonly subject: MigrationSubject;
}

/** An operation of a plan that loses its subject's data, how, and how to keep the data instead. */
export interface PlannedDataLoss extends PlannedSubject {
  readonly loss: MigrationDataLossKind | undefined;
  /** How to keep the data instead, in the target's words; the question ends with it. */
  readonly keepDataAdvice?: string;
  /** The edit to a planned migration.ts that keeps the data, which the command words. */
  readonly keepDataEdit?: KeepDataEdit;
}

/** An operation of a plan that changes who can read or write its subject's data. */
export interface PlannedAccessChange extends PlannedSubject {
  readonly widens: boolean;
}

/** What a plan would lose, and whose access it would change. */
export interface PlannedQuestions {
  readonly dataLoss: readonly PlannedDataLoss[];
  readonly accessChanges: readonly PlannedAccessChange[];
  /** The namespaces the planner removes and adds; absent when it reports none. */
  readonly namespaces?: MigrationPlanNamespaces;
  /** The fields the plan gives a temporary value, in the destination contract, with the value as the target writes it. */
  readonly temporaryValues: readonly {
    readonly subject: MigrationSubject;
    readonly value: string;
  }[];
}

/** The contracts a statement names things in, and the statements the plan carries out so far. */
export interface StatementContracts {
  readonly origin: ContractWithDomain;
  /** The destination contract; needed only to name a field of a renamed model. */
  readonly destination?: ContractWithDomain;
  /** The rename, convert and backfill statements the plan carries out, in the order given. */
  readonly statements: readonly StatementText[];
}

/** The plan's renames, resolved; empty when there are none or they do not resolve. */
function resolvedRenames(contracts: StatementContracts): readonly ResolvedMigrationStatement[] {
  const renames = contracts.statements.filter((statement) => statement.verb === 'rename');
  if (contracts.destination === undefined || renames.length === 0) return [];
  const resolved = resolveStatements({
    statements: renames,
    origin: { kind: 'contract', contract: contracts.origin },
    destination: contracts.destination,
  });
  return resolved.ok ? resolved.value : [];
}

function sameModel(left: ModelCoordinate, right: ModelCoordinate): boolean {
  return left.namespaceId === right.namespaceId && left.model === right.model;
}

/**
 * The model a rename statement of `contracts` gives `coordinate` in the destination, if any: a
 * rename of the model, or else a rename of its namespace, under which the model keeps its name when
 * the destination has it there.
 */
function renamedModel(
  coordinate: ModelCoordinate,
  contracts: StatementContracts,
): ModelCoordinate | undefined {
  const renames = resolvedRenames(contracts);
  for (const statement of renames) {
    if (
      statement.kind === 'rename' &&
      statement.entity === 'model' &&
      sameModel(statement.from, coordinate)
    ) {
      return statement.to;
    }
  }
  for (const statement of renames) {
    if (
      statement.kind === 'rename' &&
      statement.entity === 'namespace' &&
      statement.from === coordinate.namespaceId
    ) {
      const moved = { namespaceId: statement.to, model: coordinate.model };
      const destinationHas =
        domainModel(contracts.destination, moved.namespaceId, moved.model) !== undefined;
      return destinationHas ? moved : undefined;
    }
  }
  return undefined;
}

/** The field of the origin contract at `coordinate`, as the destination names it after the plan's renames. */
function destinationField(
  coordinate: FieldCoordinate,
  contracts: StatementContracts,
): FieldCoordinate {
  for (const statement of resolvedRenames(contracts)) {
    if (
      statement.kind === 'rename' &&
      statement.entity === 'field' &&
      sameModel(statement.from, coordinate) &&
      statement.from.field === coordinate.field
    ) {
      return statement.to;
    }
  }
  return { ...(renamedModel(coordinate, contracts) ?? coordinate), field: coordinate.field };
}

/** An enum value under the namespace a namespace rename of `contracts` gives its enum, when the destination has the enum there. */
function renamedEnumValue(
  value: EnumValueCoordinate,
  contracts: StatementContracts,
): EnumValueCoordinate | undefined {
  for (const statement of resolvedRenames(contracts)) {
    if (
      statement.kind === 'rename' &&
      statement.entity === 'namespace' &&
      statement.from === value.namespaceId
    ) {
      const renamed = { ...value, namespaceId: statement.to };
      return domainEnum(contracts.destination, statement.to, value.enum) === undefined
        ? undefined
        : renamed;
    }
  }
  return undefined;
}

/** The fields of a value object in a contract's storage; `undefined` when the contract has no such value object. */
function valueObjectFields(
  contract: ContractWithDomain,
  field: ValueObjectFieldCoordinate,
): readonly string[] | undefined {
  const valueObject = valueObjectAt(contract.storage, {
    plane: 'storage',
    namespaceId: field.namespaceId,
    entityKind: 'valueObject',
    entityName: field.valueObject,
  });
  return valueObject === undefined ? undefined : Object.keys(valueObject.fields);
}

/** A value object field under the namespace a namespace rename of `contracts` gives its value object, when the destination has the value object there. */
function renamedValueObjectField(
  field: ValueObjectFieldCoordinate,
  contracts: StatementContracts,
): ValueObjectFieldCoordinate | undefined {
  for (const statement of resolvedRenames(contracts)) {
    if (
      statement.kind === 'rename' &&
      statement.entity === 'namespace' &&
      statement.from === field.namespaceId
    ) {
      const renamed = { ...field, namespaceId: statement.to };
      return contracts.destination === undefined ||
        valueObjectFields(contracts.destination, renamed) === undefined
        ? undefined
        : renamed;
    }
  }
  return undefined;
}

/**
 * The subject as a statement names it: `Model` or `Model.field`, with the namespace when its
 * contract has several, or the storage name when no model stores what the operation is about. A
 * model the plan renames or moves, and a field of it, are named through the model's new name, as a
 * rename of the field is written.
 */
export function subjectText(subject: MigrationSubject, contracts: StatementContracts): string {
  switch (subject.kind) {
    case 'model': {
      const renamed = renamedModel(subject, contracts);
      return renamed === undefined || contracts.destination === undefined
        ? modelStatementText(contracts.origin, subject)
        : modelStatementText(contracts.destination, renamed);
    }
    case 'field': {
      const renamed = renamedModel(subject, contracts);
      const model =
        renamed === undefined || contracts.destination === undefined
          ? modelStatementText(contracts.origin, subject)
          : modelStatementText(contracts.destination, renamed);
      return `${model}.${subject.field}`;
    }
    case 'enumValue': {
      const renamed = renamedEnumValue(subject, contracts);
      return renamed === undefined || contracts.destination === undefined
        ? enumValueStatementText(contracts.origin, subject)
        : enumValueStatementText(contracts.destination, renamed);
    }
    case 'valueObjectField': {
      const renamed = renamedValueObjectField(subject, contracts);
      return renamed === undefined || contracts.destination === undefined
        ? valueObjectFieldStatementText(contracts.origin, subject)
        : valueObjectFieldStatementText(contracts.destination, renamed);
    }
    case 'storage':
      return subject.name;
    default:
      throw laterSubject(subject);
  }
}

function laterSubject(subject: { readonly kind: FutureCase }): InvariantError {
  return new InvariantError(`The planner gave a subject of the kind "${subject.kind}".`);
}

/** A subject that names a model, a field, an enum value or a value object field of a contract. */
type ContractSubject = Exclude<MigrationSubject, { readonly kind: 'storage' | FutureCase }>;

const CONTRACT_SUBJECT_KINDS = {
  model: true,
  field: true,
  enumValue: true,
  valueObjectField: true,
} as const satisfies Record<ContractSubject['kind'], true>;

function isContractSubject(subject: MigrationSubject): subject is ContractSubject {
  return Object.hasOwn(CONTRACT_SUBJECT_KINDS, subject.kind);
}

/**
 * The statement's description, written as its question names the subject: `delete field
 * "User.nickname"`, or `accept lossy type change of field "User.age"` for a delete that answers a
 * type change, which keeps the field and lets the database cast its values, cutting or rounding some.
 */
export function consentDescription(
  verb: ConsentVerb,
  subject: MigrationSubject,
  text: string,
  loss: MigrationDataLossKind | undefined,
): string {
  if (!isContractSubject(subject) && subject.kind !== 'storage') throw laterSubject(subject);
  const kind = ENTITY_WORDS[subject.kind];
  return verb === 'delete' && loss === 'typeChange'
    ? `accept lossy type change of ${kind} "${text}"`
    : `${verb} ${kind} "${text}"`;
}

const DELETE_CASTS =
  '--delete keeps the field and lets the database cast its values, which can change or lose some.';

/**
 * The sentence that says which `migration plan` writes the values of `fields`, or why none can; a
 * command that gives no plan origin is told it has none to offer.
 */
function backfillPlanText(
  migrationPlan: QuestionMigrationPlan | undefined,
  fields: readonly string[],
  values: string,
): string {
  const flags = fields.map((each) => statementFlag({ verb: 'backfill', text: each }));
  if (migrationPlan === undefined) return `this command plans no migration that writes ${values}`;
  const plan = printedWayToTarget(migrationPlan.invocation, migrationPlan, flags);
  switch (plan.kind) {
    case 'on-disk':
      return `${plan.reason}. Apply them with \`${plan.apply}\` instead, which says how to write ${values} if they leave it out`;
    case 'none':
    case 'at-target':
      return `no migration can be planned to write ${values} either. ${plan.reason}`;
    default:
      return `plan the change with ${quotedPlan(plan)} to write ${values} in migration.ts, ${plan.afterPlan}`;
  }
}

/** What each answer to a type change does: `--convert`, where the command writes a migration to fill in, and `--delete`. */
function typeChangeNote(loss: PlannedDataLoss, canConvert: boolean): readonly string[] {
  if (loss.loss !== 'typeChange') return [];
  return loss.subject.kind === 'field' && canConvert
    ? [`--convert writes a conversion for you to fill in; ${DELETE_CASTS}`]
    : [DELETE_CASTS];
}

function lossText(
  subject: MigrationSubject,
  text: string,
  originKnown: boolean,
  loss: MigrationDataLossKind | undefined,
): string {
  switch (subject.kind) {
    case 'model':
      return `would lose the data of model "${text}"`;
    case 'field':
      return loss === 'typeChange'
        ? `would change the type of field "${text}" and can change or lose its values`
        : `would lose the values of field "${text}"`;
    case 'enumValue':
      return `would lose enum value "${text}" from the data that holds it`;
    case 'valueObjectField':
      return `would lose the values of value object field "${text}"`;
    case 'storage': {
      const named = originKnown
        ? 'which no model stored before this change'
        : 'named by its storage name because the origin contract is unknown';
      if (loss === 'typeChange') {
        return `would change the type of "${text}", ${named}, and can change or lose its values`;
      }
      return originKnown
        ? `would lose the data in "${text}", ${named}`
        : `would lose the data in "${text}", ${named}; --delete loses that data`;
    }
    default:
      throw laterSubject(subject);
  }
}

/**
 * How to keep the data of a storage subject that was renamed, when the origin contract is unknown:
 * store the snapshot of the contract the database is at, as `MIGRATION.STATEMENT_ORIGIN_UNKNOWN`
 * advises, then answer with a rename. The refusal gives it once, on its first storage question. The
 * engine does not put the CLI's name in a question's text, so the steps name `prisma`. The commands
 * repeat the `--config` and `--db` of `invocation`.
 */
export function originSnapshotRecovery(invocation: CliInvocation | undefined): string {
  return [
    'If it was renamed, keep its data instead: store the snapshot of the contract the database is at, then run this command again. A change of its stored name alone is then planned with no question; a change of its name is answered with --rename.',
    ...storeOriginSnapshotSteps(invocation).map((step) => step.replaceAll('{bin}', 'prisma')),
  ].join('\n');
}

function sameCoordinate(statement: ResolvedMigrationStatement, subject: MigrationSubject): boolean {
  if (statement.kind !== 'rename' || !isContractSubject(subject)) return false;
  switch (statement.entity) {
    case 'model':
    case 'field':
    case 'enumValue':
    case 'valueObjectField':
      break;
    case 'namespace':
      return false;
    default:
      statement.entity satisfies FutureCase;
      return false;
  }
  if (statement.entity === 'valueObjectField' || subject.kind === 'valueObjectField') {
    return (
      statement.entity === 'valueObjectField' &&
      subject.kind === 'valueObjectField' &&
      statement.from.namespaceId === subject.namespaceId &&
      statement.from.valueObject === subject.valueObject &&
      statement.from.field === subject.field
    );
  }
  if (statement.entity === 'enumValue' || subject.kind === 'enumValue') {
    return (
      statement.entity === 'enumValue' &&
      subject.kind === 'enumValue' &&
      statement.from.namespaceId === subject.namespaceId &&
      statement.from.enum === subject.enum &&
      statement.from.member === subject.member
    );
  }
  const { from } = statement;
  if (from.namespaceId !== subject.namespaceId || from.model !== subject.model) return false;
  return subject.kind === 'field'
    ? statement.entity === 'field' && statement.from.field === subject.field
    : statement.entity === 'model';
}

function namesSubject(verb: ConsentVerb, subject: string) {
  return (text: string): string | undefined =>
    text === subject ? undefined : `${verb} names "${subject}": --${verb} ${subject}.`;
}

function modelRenameAdvice(model: ModelCoordinate, contracts: StatementContracts): string {
  const name = modelStatementText(contracts.origin, model);
  return `The destination contract has no model "${name}"; to keep the values instead, also pass --rename ${name}:<new model name>, naming the model that stores them now, and the question then offers to rename the field.`;
}

/** A rename as a statement is written: a field's new name keeps the model, `User.nickname:User.<new name>`. */
/**
 * The member an enum value can only have been renamed to: the one member of the destination enum
 * that the origin enum does not have and no rename of the plan names.
 */
function onlyNewMember(
  subject: EnumValueCoordinate,
  contracts: StatementContracts & { readonly destination: ContractWithDomain },
): string | undefined {
  const value = renamedEnumValue(subject, contracts) ?? subject;
  const originMembers =
    domainEnum(contracts.origin, subject.namespaceId, subject.enum)?.members ?? [];
  const renamedTo = new Set(
    resolvedRenames(contracts).flatMap((statement) =>
      statement.kind === 'rename' && statement.entity === 'enumValue' ? [statement.to.member] : [],
    ),
  );
  const added = (
    domainEnum(contracts.destination, value.namespaceId, value.enum)?.members ?? []
  ).filter(
    ({ name }) => !renamedTo.has(name) && !originMembers.some((member) => member.name === name),
  );
  return added.length === 1 ? added[0]?.name : undefined;
}

/**
 * The field a value object field can only have been renamed to: the one field of the destination
 * value object that the origin one does not have and no rename of the plan names.
 */
function newValueObjectFields(
  subject: ValueObjectFieldCoordinate,
  contracts: StatementContracts & { readonly destination: ContractWithDomain },
): readonly string[] {
  const field = renamedValueObjectField(subject, contracts) ?? subject;
  const originFields = valueObjectFields(contracts.origin, subject) ?? [];
  const renamedTo = new Set(
    resolvedRenames(contracts).flatMap((statement) =>
      statement.kind === 'rename' && statement.entity === 'valueObjectField'
        ? [statement.to.field]
        : [],
    ),
  );
  return (valueObjectFields(contracts.destination, field) ?? []).filter(
    (name) => !renamedTo.has(name) && !originFields.includes(name),
  );
}

function onlyNewValueObjectField(
  subject: ValueObjectFieldCoordinate,
  contracts: StatementContracts & { readonly destination: ContractWithDomain },
): string | undefined {
  const added = newValueObjectFields(subject, contracts);
  return added.length === 1 ? added[0] : undefined;
}

/** The plan's backfill statements, resolved; empty when they do not resolve. */
function resolvedBackfills(
  contracts: StatementContracts & { readonly destination: ContractWithDomain },
): readonly ResolvedMigrationStatement[] {
  if (!contracts.statements.some((statement) => statement.verb === 'backfill')) return [];
  const resolved = resolveStatements({
    statements: contracts.statements,
    origin: { kind: 'contract', contract: contracts.origin },
    destination: contracts.destination,
  });
  return resolved.ok ? resolved.value.filter((statement) => statement.kind === 'backfill') : [];
}

/** The fields of a model's field's destination model that the origin model does not have and no rename of the plan names. */
function newModelFields(
  subject: FieldCoordinate,
  contracts: StatementContracts & { readonly destination: ContractWithDomain },
): readonly string[] {
  const model = renamedModel(subject, contracts) ?? subject;
  const originFields = Object.keys(
    domainModel(contracts.origin, subject.namespaceId, subject.model)?.fields ?? {},
  );
  const renamedTo = new Set(
    resolvedRenames(contracts).flatMap((statement) =>
      statement.kind === 'rename' && statement.entity === 'field' && sameModel(statement.to, model)
        ? [statement.to.field]
        : [],
    ),
  );
  return Object.keys(
    domainModel(contracts.destination, model.namespaceId, model.model)?.fields ?? {},
  ).filter((name) => !renamedTo.has(name) && !originFields.includes(name));
}

/**
 * The field a model's field can only have been renamed to: the one field of the destination model
 * that the origin model does not have and no rename of the plan names.
 */
function onlyNewModelField(
  subject: FieldCoordinate,
  contracts: StatementContracts & { readonly destination: ContractWithDomain },
): string | undefined {
  const added = newModelFields(subject, contracts);
  return added.length === 1 ? added[0] : undefined;
}

/** Where a model is stored, apart from its fields: the same for two models whose data the same storage holds. */
function storedWhere(model: ContractModelBase | undefined): string | undefined {
  if (model === undefined) return undefined;
  const { fields: _fields, ...where } = model.storage;
  return canonicalizeJson(where);
}

/**
 * The root models of the destination that the origin does not have, that no rename of the plan
 * names, and that are stored where `subject` was: the models whose new data is the removed model's.
 */
function newRootModelsStoredAs(
  subject: ModelCoordinate,
  contracts: StatementContracts & { readonly destination: ContractWithDomain },
  renamedTo: readonly ModelCoordinate[],
): readonly ModelCoordinate[] {
  const where = storedWhere(domainModel(contracts.origin, subject.namespaceId, subject.model));
  return Object.entries(contracts.destination.domain.namespaces).flatMap(
    ([namespaceId, namespace]) =>
      Object.entries(namespace.models).flatMap(([model, definition]) => {
        const coordinate = { namespaceId: asNamespaceId(namespaceId), model };
        return definition.base === undefined &&
          domainModel(contracts.origin, namespaceId, model) === undefined &&
          !renamedTo.some((renamed) => sameModel(renamed, coordinate)) &&
          where !== undefined &&
          storedWhere(definition) === where
          ? [coordinate]
          : [];
      }),
  );
}

/** How a field is stored, as its model's storage writes it; undefined when the storage names no fields. */
function fieldStoredWhere(
  contract: ContractWithDomain,
  field: FieldCoordinate,
): string | undefined {
  const fields = domainModel(contract, field.namespaceId, field.model)?.storage['fields'];
  if (typeof fields !== 'object' || fields === null) return undefined;
  const stored = Object.entries(fields).find(([name]) => name === field.field)?.[1];
  return stored === undefined ? undefined : canonicalizeJson(stored);
}

/** The new fields of the field's destination model that are stored where the removed field was. */
function newModelFieldsStoredAs(
  subject: FieldCoordinate,
  contracts: StatementContracts & { readonly destination: ContractWithDomain },
): readonly string[] {
  const where = fieldStoredWhere(contracts.origin, subject);
  if (where === undefined) return [];
  const model = renamedModel(subject, contracts) ?? subject;
  return newModelFields(subject, contracts).filter(
    (field) => fieldStoredWhere(contracts.destination, { ...model, field }) === where,
  );
}

/**
 * For a removed field whose storage one new field of its model takes, the field as a statement
 * names it and the rename that keeps its values under the new field.
 */
export function reusedStorageRename(
  subject: MigrationSubject,
  contracts: StatementContracts & { readonly destination: ContractWithDomain },
): { readonly deleted: string; readonly rename: string } | undefined {
  if (subject.kind !== 'field') return undefined;
  const added = addedText(subject, contracts);
  if (added === undefined) return undefined;
  const deleted = subjectText(subject, contracts);
  return { deleted, rename: `${deleted}:${added}` };
}

/** The one new object stored in a removed model's, field's or enum value's place. */
type NewInItsPlace =
  | { readonly kind: 'model'; readonly model: ModelCoordinate }
  | { readonly kind: 'field'; readonly field: FieldCoordinate }
  | { readonly kind: 'enumValue'; readonly value: EnumValueCoordinate };

/**
 * The one new object of the destination stored where a removed subject was: a root model in its
 * table, a field of its model in its column, or an enum value with its stored value. None when no
 * new object, or more than one, is.
 */
function newInItsPlace(
  subject: MigrationSubject,
  contracts: StatementContracts & { readonly destination: ContractWithDomain },
): NewInItsPlace | undefined {
  if (subject.kind === 'model') {
    if (domainModel(contracts.origin, subject.namespaceId, subject.model)?.base !== undefined) {
      return undefined;
    }
    const [only, ...rest] = newRootModelsStoredAs(subject, contracts, modelsRenamedTo(contracts));
    return only === undefined || rest.length > 0 ? undefined : { kind: 'model', model: only };
  }
  if (subject.kind === 'field') {
    const [only, ...rest] = newModelFieldsStoredAs(subject, contracts);
    if (only === undefined || rest.length > 0) return undefined;
    const model = renamedModel(subject, contracts) ?? subject;
    return { kind: 'field', field: { ...model, field: only } };
  }
  if (subject.kind === 'enumValue') {
    const member = newMemberStoringValueOf(subject, contracts);
    if (member === undefined) return undefined;
    const renamed = renamedEnumValue(subject, contracts) ?? subject;
    return { kind: 'enumValue', value: { ...renamed, member } };
  }
  return undefined;
}

function newInItsPlaceText(added: NewInItsPlace, destination: ContractWithDomain): string {
  switch (added.kind) {
    case 'model':
      return modelStatementText(destination, added.model);
    case 'field':
      return fieldStatementText(destination, added.field);
    case 'enumValue':
      return enumValueStatementText(destination, added.value);
  }
}

/** The new object stored where a removed subject was, as a statement names it, when there is one. */
export function addedText(
  subject: MigrationSubject,
  contracts: StatementContracts & { readonly destination: ContractWithDomain },
): string | undefined {
  const added = newInItsPlace(subject, contracts);
  return added === undefined ? undefined : newInItsPlaceText(added, contracts.destination);
}

/** Whether the new field stored where a removed field was may hold no value; undefined for any other subject. */
export function addedFieldOptional(
  subject: MigrationSubject,
  contracts: StatementContracts & { readonly destination: ContractWithDomain },
): boolean | undefined {
  const added = newInItsPlace(subject, contracts);
  if (added?.kind !== 'field') return undefined;
  const { field } = added;
  return domainModel(contracts.destination, field.namespaceId, field.model)?.fields[field.field]
    ?.nullable;
}

/** The new member of the destination enum that stores the value of a removed member. */
function newMemberStoringValueOf(
  subject: EnumValueCoordinate,
  contracts: StatementContracts & { readonly destination: ContractWithDomain },
): string | undefined {
  const originMembers =
    domainEnum(contracts.origin, subject.namespaceId, subject.enum)?.members ?? [];
  const value = originMembers.find(({ name }) => name === subject.member)?.value;
  if (value === undefined) return undefined;
  const renamed = renamedEnumValue(subject, contracts) ?? subject;
  return domainEnum(contracts.destination, renamed.namespaceId, renamed.enum)?.members.find(
    (member) =>
      !originMembers.some(({ name }) => name === member.name) &&
      canonicalizeJson(member.value) === canonicalizeJson(value),
  )?.name;
}

/** The field a removed field can only have been renamed to: the one new field stored where it was, else the one new field. */
function onlyFieldRenameTarget(
  subject: FieldCoordinate,
  contracts: StatementContracts & { readonly destination: ContractWithDomain },
): string | undefined {
  const [stored, ...others] = newModelFieldsStoredAs(subject, contracts);
  return stored !== undefined && others.length === 0
    ? stored
    : onlyNewModelField(subject, contracts);
}

/** A removed variant whose base has no new variant: a rename to a model that is not a variant is refused. */
function variantWithNoVariantToRenameTo(
  subject: MigrationSubject,
  contracts: StatementContracts & { readonly destination: ContractWithDomain },
): boolean {
  return (
    subject.kind === 'model' &&
    domainModel(contracts.origin, subject.namespaceId, subject.model)?.base !== undefined &&
    newVariantsOfBase(contracts.origin, contracts.destination, subject, modelsRenamedTo(contracts))
      .length === 0
  );
}

/**
 * For a removed model, field or enum value whose stored data one new object takes over: what the
 * user changed and what becomes of that data, what renaming keeps, and what deleting does.
 */
interface ReusedPlace {
  /** The new object, as a statement names it. */
  readonly added: string;
  readonly lead: string;
  readonly renamingKeeps: string;
  readonly deleting: string;
}

/**
 * What deleting the values of a removed field does to the new field stored in its place: the
 * diff adds its column again like any new one, so it starts empty when it may hold no value, the
 * plan gives a temporary value in every existing row when it can, a backfill writes it, and
 * otherwise each row takes its default where every row can hold it, or the migration stops if the
 * model has rows. The CLI sees no column default, nor whether the column is unique, so the last
 * two are said together.
 */
function newFieldDeleting(added: FieldCoordinate, contracts: DataLossContracts): string {
  const text = fieldStatementText(contracts.destination, added);
  const model = modelStatementText(contracts.destination, added);
  const field = domainModel(contracts.destination, added.namespaceId, added.model)?.fields[
    added.field
  ];
  const key = migrationSubjectKey({ ...added, kind: 'field' });
  if (field === undefined || field.nullable) {
    return `Deleting deletes them, so "${text}" starts empty, or with its default if it has one.`;
  }
  const temporary = contracts.temporaryValues.find(
    ({ subject }) => migrationSubjectKey(subject) === key,
  );
  if (temporary !== undefined) {
    const fills = contracts.canConvert ? 'the migration fills' : 'db update fills';
    return `Deleting deletes them. "${text}" is required, so ${fills} it with ${temporaryValueText(temporary.value)} in every row, which you then replace with real values.`;
  }
  const backfilled = (contracts.canConvert ? resolvedBackfills(contracts) : []).some(
    (statement) =>
      statement.kind === 'backfill' &&
      statement.entity === 'field' &&
      sameModel(statement.field, added) &&
      statement.field.field === added.field,
  );
  if (backfilled) {
    return `Deleting deletes them, and "${text}" gets the values you write for its backfill in migration.ts.`;
  }
  return `Deleting deletes them. "${text}" is required, so each row takes its default, if the field has one every row can hold. If not, and "${model}" has rows, the migration stops before changing anything.`;
}

/** A temporary value as the target writes it, in words: an empty string or list for `''` and `'{}'`, else the value itself. */
function temporaryValueText(value: string): string {
  if (value === "''") return 'an empty string';
  if (value === "'{}'") return 'an empty list';
  return /^-?\d+(\.\d+)?$|^(true|false)$/.test(value) ? value : `the value ${value}`;
}

/** The fields that hold a removed enum value, as a message names them. */
export function enumFieldsText(stored: StoredEnumValue): string {
  const [only, ...rest] = stored.fields;
  return only !== undefined && rest.length === 0
    ? `"${only.text}"`
    : `the fields that use "${stored.enumText}"`;
}

/** What deleting a removed enum value does to the rows that hold it. */
function enumValueDeleting(stored: StoredEnumValue): string {
  const [only, ...rest] = stored.fields;
  if (only === undefined || rest.length > 0) {
    return `Deleting clears ${stored.value} from ${enumFieldsText(stored)} in those rows. For a required one of those fields, deleting works only once no row holds ${stored.value} in it: until then the migration stops before changing anything.`;
  }
  if (only.list) {
    return `Deleting removes ${stored.value} from the list in "${only.text}" in those rows.`;
  }
  return only.optional
    ? `Deleting clears ${stored.value} from "${only.text}" in those rows.`
    : `Deleting works only once no row holds ${stored.value}: "${only.text}" is required, so until then the migration stops before changing anything.`;
}

/**
 * How a user removes a stored enum value from rows by hand, as sentences after "change": the field,
 * in every row that holds the value, set to another stored value of the enum, or to no value where
 * the field may hold none, or the value taken out of the list a list field holds. `byHand` says so
 * in the sentence, where the message has not said it already.
 */
export function enumValueByHand(stored: StoredEnumValue, byHand: boolean): string {
  const [only, ...rest] = stored.fields;
  const another = `another of the stored values of "${stored.enumText}"`;
  const how = byHand ? ' by hand' : '';
  const rows = `in every row that holds ${stored.value}`;
  if (only === undefined || rest.length > 0) {
    return `${enumFieldsText(stored)}${how} ${rows}. Set each to ${another}, or to no value where the field is optional`;
  }
  if (only.list) {
    return `"${only.text}"${how} ${rows}. Remove ${stored.value} from the list, or change it to ${another}`;
  }
  return `"${only.text}"${how} ${rows}. Set it to ${another}${only.optional ? ', or to no value' : ''}`;
}

/** Why the new enum value that stores a removed one's value is no way to stop using that value. */
export function notTheNewEnumValue(stored: StoredEnumValue, added: string | undefined): string {
  return added === undefined
    ? ''
    : ` "${added}" will not do, because it also stores ${stored.value}.`;
}

function reusedPlace(
  subject: MigrationSubject,
  contracts: DataLossContracts,
): ReusedPlace | undefined {
  const variant = reusedVariantPlace(subject, contracts);
  if (variant !== undefined) return variant;
  const added = newInItsPlace(subject, contracts);
  if (added === undefined || !isContractSubject(subject)) return undefined;
  const addedName = newInItsPlaceText(added, contracts.destination);
  if (added.kind === 'model' && subject.kind === 'model') {
    const removed = modelStatementText(contracts.origin, subject);
    return {
      added: addedName,
      lead: modelReusedLead(removed, addedName),
      renamingKeeps: `Renaming keeps them as rows of "${addedName}".`,
      deleting: `Deleting deletes them, so "${addedName}" starts empty.`,
    };
  }
  if (added.kind === 'field' && subject.kind === 'field') {
    const removed = `${modelStatementText(contracts.origin, subject)}.${subject.field}`;
    return {
      added: addedName,
      lead: `Your contract removes field "${removed}" and adds field "${addedName}", stored in the same place as "${removed}", so the values of "${removed}" are still there.`,
      renamingKeeps: `Renaming keeps them as values of "${addedName}".`,
      deleting: newFieldDeleting(added.field, contracts),
    };
  }
  const stored = storedEnumValue(subject, contracts);
  if (added.kind !== 'enumValue' || subject.kind !== 'enumValue' || stored === undefined) {
    return undefined;
  }
  return {
    added: addedName,
    lead: `Your contract removes enum value "${enumValueStatementText(contracts.origin, subject)}" and adds enum value "${addedName}" with the same stored value, ${stored.value}.`,
    renamingKeeps: `Renaming makes the rows that hold ${stored.value} read as "${addedName}".`,
    deleting: enumValueDeleting(stored),
  };
}

function modelReusedLead(removed: string, added: string): string {
  return `Your contract removes model "${removed}" and adds model "${added}", stored in the same place as "${removed}", so the rows of "${removed}" are still there.`;
}

/**
 * A removed variant whose base has no new variant, when one new root model is stored where it was:
 * no rename keeps its rows, since a rename leaves them in the base's table, where a model that is
 * not a variant has none.
 */
function reusedVariantPlace(
  subject: MigrationSubject,
  contracts: DataLossContracts,
): ReusedPlace | undefined {
  if (subject.kind !== 'model' || !variantWithNoVariantToRenameTo(subject, contracts)) {
    return undefined;
  }
  const base = domainModel(contracts.origin, subject.namespaceId, subject.model)?.base;
  const [only, ...rest] = newRootModelsStoredAs(subject, contracts, modelsRenamedTo(contracts));
  if (base === undefined || only === undefined || rest.length > 0) return undefined;
  const removed = modelStatementText(contracts.origin, subject);
  const added = modelStatementText(contracts.destination, only);
  const baseName = modelStatementText(contracts.origin, {
    namespaceId: asNamespaceId(base.namespace),
    model: base.model,
  });
  return {
    added,
    lead: modelReusedLead(removed, added),
    renamingKeeps: `"${removed}" is a variant of "${baseName}" and "${added}" is not, so a rename cannot keep them as rows of "${added}".`,
    deleting: `Deleting deletes them, so "${added}" starts empty.`,
  };
}

function modelsRenamedTo(contracts: StatementContracts): readonly ModelCoordinate[] {
  return resolvedRenames(contracts).flatMap((statement) =>
    statement.kind === 'rename' && statement.entity === 'model' ? [statement.to] : [],
  );
}

function renameForm(
  subject: MigrationSubject,
  text: string,
  contracts: StatementContracts & { readonly destination: ContractWithDomain },
): string {
  if (subject.kind === 'storage') return `${text}:<new name>`;
  if (!isContractSubject(subject)) throw laterSubject(subject);
  if (subject.kind === 'model') {
    const renamedTo = modelsRenamedTo(contracts);
    const added =
      domainModel(contracts.origin, subject.namespaceId, subject.model)?.base === undefined
        ? newRootModelsStoredAs(subject, contracts, renamedTo)
        : newVariantsOfBase(contracts.origin, contracts.destination, subject, renamedTo);
    const [only] = added;
    return `${text}:${only !== undefined && added.length === 1 ? modelStatementText(contracts.destination, only) : '<new name>'}`;
  }
  const parent = text.slice(0, text.lastIndexOf('.'));
  const only =
    subject.kind === 'enumValue'
      ? onlyNewMember(subject, contracts)
      : subject.kind === 'valueObjectField'
        ? onlyNewValueObjectField(subject, contracts)
        : onlyFieldRenameTarget(subject, contracts);
  return `${text}:${parent}.${only ?? '<new name>'}`;
}

/** The labels of the operations a question is about, as one phrase. */
export function labelsText(labels: readonly string[]): string {
  const [first, ...rest] = [...new Set(labels)];
  const lowered = rest.map((label) => label.charAt(0).toLowerCase() + label.slice(1));
  const all = [first ?? '', ...lowered];
  return all.length === 1 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`;
}

/** Whether a rename statement of the plan already gives the subject a new name. */
function renamedByPlan(subject: MigrationSubject, contracts: StatementContracts): boolean {
  if (!isContractSubject(subject)) return false;
  return resolvedRenames(contracts).some((statement) => sameCoordinate(statement, subject));
}

/** Whether the destination still has the subject's model or field, under the name a rename gives it. */
function inDestination(
  subject: MigrationSubject,
  contracts: StatementContracts & { readonly destination: ContractWithDomain },
): boolean {
  if (!isContractSubject(subject)) return false;
  if (subject.kind === 'enumValue') {
    const value = renamedEnumValue(subject, contracts) ?? subject;
    const destinationEnum = domainEnum(contracts.destination, value.namespaceId, value.enum);
    return destinationEnum?.members.some(({ name }) => name === subject.member) === true;
  }
  if (subject.kind === 'valueObjectField') {
    const field = renamedValueObjectField(subject, contracts) ?? subject;
    return valueObjectFields(contracts.destination, field)?.includes(subject.field) === true;
  }
  const model = renamedModel(subject, contracts) ?? subject;
  const destinationModel = domainModel(contracts.destination, model.namespaceId, model.model);
  if (destinationModel === undefined) return false;
  return subject.kind === 'model' || Object.hasOwn(destinationModel.fields, subject.field);
}

/** Checks a statement typed at a question against the plan's other statements. */
function resolvesWith(
  statement: StatementText,
  contracts: StatementContracts & { readonly destination: ContractWithDomain },
): Result<ResolvedMigrationStatement | undefined, string> {
  const resolved = resolveStatements({
    statements: [...contracts.statements, statement],
    origin: { kind: 'contract', contract: contracts.origin },
    destination: contracts.destination,
  });
  if (!resolved.ok)
    return notOk(`${resolved.failure.message}. ${resolved.failure.why ?? ''}`.trim());
  return ok(resolved.value.at(-1));
}

/**
 * Why a command cannot carry out a delete of a subject, given as its question names it and as
 * `--delete` takes it, and what the user can do instead. Only a question that offers a rename is
 * asked with it; one with no rename has no answer, and the command refuses its plan instead.
 */
export type DeleteUnavailable = (subject: {
  readonly kind: MigrationSubject['kind'];
  readonly text: string;
  /** The rename the question offers, as `--rename` takes it. */
  readonly rename: string;
  /** The new object stored where the subject was, as a statement names it, when there is one. */
  readonly added: string | undefined;
  /** For an enum value: the value it stores, as JSON, its enum and the fields that use it. */
  readonly stored: StoredEnumValue | undefined;
}) => string;

export interface StoredEnumValue {
  readonly value: string;
  /** The enum, as a statement names it in the destination contract. */
  readonly enumText: string;
  /** The model fields of the destination contract that use the enum. */
  readonly fields: readonly EnumField[];
}

/** A model field that uses an enum: as a statement names it, whether it holds a list, and whether it may hold no value. */
export interface EnumField {
  readonly text: string;
  readonly list: boolean;
  readonly optional: boolean;
}

function fieldsUsingEnum(
  contract: ContractWithDomain,
  namespaceId: string,
  enumName: string,
): readonly EnumField[] {
  return Object.entries(contract.domain.namespaces).flatMap(([modelNamespace, namespace]) =>
    Object.entries(namespace.models).flatMap(([model, definition]) =>
      Object.entries(definition.fields).flatMap(([field, value]) =>
        value.valueSet?.entityKind === 'enum' &&
        value.valueSet.namespaceId === namespaceId &&
        value.valueSet.entityName === enumName
          ? [
              {
                text: fieldStatementText(contract, {
                  namespaceId: asNamespaceId(modelNamespace),
                  model,
                  field,
                }),
                list: value.many !== undefined && value.many !== false,
                optional: value.nullable,
              },
            ]
          : [],
      ),
    ),
  );
}

export function storedEnumValue(
  subject: MigrationSubject,
  contracts: StatementContracts & { readonly destination: ContractWithDomain },
): StoredEnumValue | undefined {
  if (subject.kind !== 'enumValue') return undefined;
  const value = domainEnum(contracts.origin, subject.namespaceId, subject.enum)?.members.find(
    ({ name }) => name === subject.member,
  )?.value;
  if (value === undefined) return undefined;
  const renamed = renamedEnumValue(subject, contracts) ?? subject;
  return {
    value: JSON.stringify(value),
    enumText: modelStatementText(contracts.destination, {
      namespaceId: renamed.namespaceId,
      model: renamed.enum,
    }),
    fields: fieldsUsingEnum(contracts.destination, renamed.namespaceId, renamed.enum),
  };
}

type DataLossContracts = StatementContracts & {
  readonly destination: ContractWithDomain;
  readonly originKnown: boolean;
  /** Whether the command writes a migration whose conversion the user fills in. */
  readonly canConvert: boolean;
  /** Set when the command cannot carry out a delete answer: why, and what the user can do instead, for the subject named. */
  readonly deleteUnavailable?: DeleteUnavailable;
  /** Set when an answer is recorded for every database at the storage: what that means for which database to answer on. */
  readonly sharedSnapshotAnswer?: string;
  /** For a command that writes no migration, the `migration plan` that would write a value it cannot. */
  readonly migrationPlan?: QuestionMigrationPlan;
  /** The command's words for the edits that keep a subject's data; none when it gives none. */
  readonly keepDataEditAdvice?: KeepDataEditAdvice;
  /** The subjects of the round's questions whose data the command may say how to keep, in question order. */
  readonly keptSubjects?: readonly KeptSubject[];
  /** The fields the plan gives a temporary value, in the destination contract, with the value as the target writes it. */
  readonly temporaryValues: readonly {
    readonly subject: MigrationSubject;
    readonly value: string;
  }[];
};

/** Where a `migration plan` a question names starts and ends, and how the CLI was run. */
interface QuestionMigrationPlan extends MigrationPlanArguments {
  readonly invocation: CliInvocation | undefined;
}

/** What a command says of keeping a subject's data: why its answer loses it, if anything, and each way to keep it. */
export interface KeepDataAdvice {
  readonly lead: string | undefined;
  readonly ways: readonly string[];
}

/** A subject whose data a command may say how to keep, with its text as a statement names it and the edits the target gives to keep it. */
export interface KeptSubject {
  readonly subject: MigrationSubject;
  readonly text: string;
  readonly edits: readonly KeepDataEdit[];
}

/**
 * How a command says to keep the data of the subject `subject`: with the edits the target gives. `kept` are the subjects of the round's questions whose data the command may say how to keep, `subject` among them, in question order; a plan keeps their data together.
 */
export type KeepDataEditAdvice = (
  subject: KeptSubject,
  kept: readonly KeptSubject[],
) => KeepDataAdvice;

/** Whether a command may say how to keep the subject's data: the target gives edits that keep it. */
function keepsDataByCommand(edits: readonly KeepDataEdit[]): boolean {
  return edits.length > 0;
}

/**
 * The model of a field subject, under the name a rename of the plan gives it, when the destination
 * has no model of that name: a rename of the field cannot be written until a statement renames the
 * model.
 */
function missingFieldModel(
  subject: MigrationSubject,
  contracts: StatementContracts & { readonly destination: ContractWithDomain },
): ModelCoordinate | undefined {
  if (subject.kind !== 'field') return undefined;
  const model = renamedModel(subject, contracts) ?? subject;
  return domainModel(contracts.destination, model.namespaceId, model.model) === undefined
    ? model
    : undefined;
}

/** What changed for a variant whose discriminator value changed, and what `--convert` does about it. */
function changedVariantNote(
  subject: MigrationSubject,
  contracts: StatementContracts & { readonly destination: ContractWithDomain },
): readonly string[] {
  const variant = changedVariant(subject, contracts);
  if (variant === undefined || subject.kind !== 'model') return [];
  const from = variantValue(contracts.origin, subject);
  const to = variantValue(contracts.destination, variant);
  const convert = statementFlag({
    verb: 'convert',
    text: modelStatementText(contracts.destination, variant),
  });
  return [
    `Its discriminator value changes from ${JSON.stringify(from)} to ${JSON.stringify(to)}: ${convert} rewrites the stored value to ${JSON.stringify(to)} and keeps the data.`,
  ];
}

/**
 * The variant a model subject is in the destination, under the name a rename of the plan gives it,
 * when it is a variant in both contracts whose discriminator value changed: a convert rewrites its
 * stored value instead of deleting its rows.
 */
function changedVariant(
  subject: MigrationSubject,
  contracts: StatementContracts & { readonly destination: ContractWithDomain },
): ModelCoordinate | undefined {
  if (subject.kind !== 'model') return undefined;
  const model = renamedModel(subject, contracts) ?? subject;
  return variantValueChanged(contracts.origin, subject, contracts.destination, model)
    ? model
    : undefined;
}

/**
 * The new required fields beside a removed field of a value object or of a model another model
 * embeds, in the destination contract, without those the run backfills: the fields of its value object
 * or model that the origin does not have and no rename of the plan names.
 */
function newRequiredFieldsBeside(
  subject: MigrationSubject,
  contracts: DataLossContracts,
): readonly MigrationSubject[] {
  if (inDestination(subject, contracts)) return [];
  const backfills = contracts.canConvert ? resolvedBackfills(contracts) : [];
  if (subject.kind === 'valueObjectField') {
    const field = renamedValueObjectField(subject, contracts) ?? subject;
    const valueObject = valueObjectAt(contracts.destination.storage, {
      plane: 'storage',
      namespaceId: field.namespaceId,
      entityKind: 'valueObject',
      entityName: field.valueObject,
    });
    return newValueObjectFields(subject, contracts)
      .filter(
        (name) =>
          valueObject?.fields[name]?.nullable === false &&
          !backfills.some(
            (backfill) =>
              backfill.kind === 'backfill' &&
              backfill.entity === 'valueObjectField' &&
              backfill.field.namespaceId === field.namespaceId &&
              backfill.field.valueObject === field.valueObject &&
              backfill.field.field === name,
          ),
      )
      .map((name): MigrationSubject => ({ ...field, kind: 'valueObjectField', field: name }));
  }
  if (subject.kind !== 'field') return [];
  const origin = domainModel(contracts.origin, subject.namespaceId, subject.model);
  if (origin?.owner === undefined) return [];
  const model = renamedModel(subject, contracts) ?? subject;
  const fields = domainModel(contracts.destination, model.namespaceId, model.model)?.fields ?? {};
  return newModelFields(subject, contracts)
    .filter(
      (name) =>
        fields[name]?.nullable === false &&
        !backfills.some(
          (backfill) =>
            backfill.kind === 'backfill' &&
            backfill.entity === 'field' &&
            sameModel(backfill.field, model) &&
            backfill.field.field === name,
        ),
    )
    .map((name): MigrationSubject => ({ ...model, kind: 'field', field: name }));
}

function newFieldText(field: MigrationSubject, destination: ContractWithDomain): string {
  switch (field.kind) {
    case 'field':
      return fieldStatementText(destination, field);
    case 'valueObjectField':
      return valueObjectFieldStatementText(destination, field);
    default:
      throw new InvariantError(
        `A new required field is a field or a value object field, not a ${field.kind}`,
      );
  }
}

/**
 * What a delete leaves in the new required fields beside a removed field of a value object or an
 * embedded model: a temporary value the plan gives, or none, which a backfill writes.
 */
function newRequiredFieldNote(
  subject: MigrationSubject,
  contracts: DataLossContracts,
): readonly string[] {
  const added = newRequiredFieldsBeside(subject, contracts);
  if (added.length === 0) return [];
  const filledKeys = new Set(
    contracts.temporaryValues.map((value) => migrationSubjectKey(value.subject)),
  );
  const filled = (each: MigrationSubject) => filledKeys.has(migrationSubjectKey(each));
  const temporary = added.filter(filled).map((each) => newFieldText(each, contracts.destination));
  const needed = added
    .filter((each) => !filled(each))
    .map((each) => newFieldText(each, contracts.destination));
  const named = (fields: readonly string[]) =>
    `${fields.length === 1 ? 'field' : 'fields'} ${quotedList(fields)}`;
  const backfills = needed.map((each) => statementFlag({ verb: 'backfill', text: each })).join(' ');
  return [
    ...(temporary.length === 0
      ? []
      : [
          `If you answer delete, the existing objects get a temporary value in the new required ${named(temporary)}.`,
        ]),
    ...(needed.length === 0
      ? []
      : !contracts.canConvert
        ? [
            `If you answer delete, the new required ${named(needed)} ${needed.length === 1 ? 'gets' : 'get'} no temporary value: ${backfillPlanText(contracts.migrationPlan, needed, needed.length === 1 ? 'its value' : 'their values')}.`,
          ]
        : needed.length === 1
          ? [
              `If you answer delete, the new required ${named(needed)} still needs a value: add ${backfills} to write it in migration.ts.`,
            ]
          : [
              `If you answer delete, the new required ${named(needed)} still need a value: add ${backfills} to write them in migration.ts.`,
            ]),
  ];
}

function quotedList(items: readonly string[]): string {
  const quoted = items.map((item) => `"${item}"`);
  return quoted.length === 1
    ? quoted.join('')
    : `${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)}`;
}

function lossQuestion(
  operations: readonly string[],
  lost: string,
  advice: readonly string[],
): string {
  return operations.length > 1
    ? [
        `These operations ${lost}:`,
        ...operations.map((label) => `- ${label}`),
        ...(advice.length === 0 ? [] : [advice.join(' ')]),
      ].join('\n')
    : [`${labelsText(operations)} ${lost}.`, ...advice].join(' ');
}

/**
 * The question about a subject whose stored data a new object takes over: what the user changed,
 * what renaming keeps, and what deleting does, or the operations it runs, when the command offers
 * delete.
 */
function reusedPlaceQuestion(
  reused: ReusedPlace,
  operations: readonly string[],
  deletable: boolean,
  advice: readonly string[],
): string {
  if (!deletable) return [reused.lead, reused.renamingKeeps, ...advice].join(' ');
  if (operations.length <= 1) {
    return [reused.lead, reused.renamingKeeps, reused.deleting, ...advice].join(' ');
  }
  return [
    `${reused.lead} ${reused.renamingKeeps} ${reused.deleting} Deleting runs these operations:`,
    ...operations.map((label) => `- ${label}`),
    ...(advice.length === 0 ? [] : [advice.join(' ')]),
  ].join('\n');
}

/**
 * The question for one operation that would lose data. A field whose type changes may be converted
 * where the command writes a migration to fill in; the convert names the field as the destination
 * names it. A variant whose discriminator value changed may be converted by any command, since
 * the convert needs no code the user writes. A model or field the destination no longer has, and no rename of the plan renamed, may
 * be renamed instead of deleted; a rename is resolved against the two contracts after the plan's
 * other renames, and its old name must be the subject. Anything else, and data no model stores,
 * can only be deleted. A field whose model the destination names differently can be renamed only
 * after a statement renames the model, so the question says to pass one. The question ends with
 * the planner's advice on keeping the data, when it gives any.
 */
export function dataLossQuestion(
  loss: PlannedDataLoss,
  contracts: DataLossContracts,
  edits: readonly KeepDataEdit[] = [],
  labels: readonly string[] = [loss.label],
): PlanQuestion {
  const subject = subjectText(loss.subject, contracts);
  const deleteNames = namesSubject('delete', subject);
  const missingModel = missingFieldModel(loss.subject, contracts);
  const keepData =
    contracts.keepDataEditAdvice === undefined || !keepsDataByCommand(edits)
      ? undefined
      : contracts.keepDataEditAdvice(
          { subject: loss.subject, text: subject, edits },
          contracts.keptSubjects ?? [{ subject: loss.subject, text: subject, edits }],
        );
  const lost = lossText(loss.subject, subject, contracts.originKnown, loss.loss);
  const operations = [...new Set(labels)];
  const reused = loss.loss === 'drop' ? reusedPlace(loss.subject, contracts) : undefined;
  const advice = [
    ...typeChangeNote(loss, contracts.canConvert),
    ...changedVariantNote(loss.subject, contracts),
    ...(missingModel === undefined ? [] : [modelRenameAdvice(missingModel, contracts)]),
    ...(loss.keepDataAdvice === undefined ? [] : [loss.keepDataAdvice]),
    ...(keepData?.lead === undefined ? [] : [keepData.lead]),
    ...(keepData?.ways ?? []),
    ...newRequiredFieldNote(loss.subject, contracts),
    ...(contracts.sharedSnapshotAnswer === undefined || loss.subject.kind === 'storage'
      ? []
      : [contracts.sharedSnapshotAnswer]),
  ];
  const question =
    reused === undefined
      ? lossQuestion(operations, lost, advice)
      : reusedPlaceQuestion(reused, operations, contracts.deleteUnavailable === undefined, advice);
  if (loss.loss === 'typeChange' && loss.subject.kind === 'field') {
    if (!contracts.canConvert || contracts.deleteUnavailable !== undefined) {
      return {
        question,
        ...ifDefined('keepDataWays', keepData?.ways),
        subject,
        verbs: contracts.deleteUnavailable === undefined ? ['delete'] : [],
        forms: {},
        validate: (_verb, text) => deleteNames(text),
      };
    }
    const field = destinationField(loss.subject, contracts);
    const convert = fieldStatementText(contracts.destination, field);
    return {
      question,
      ...ifDefined('keepDataWays', keepData?.ways),
      subject,
      verbs: ['convert', 'delete'],
      forms: { convert },
      validate: (verb, text) => {
        if (verb !== 'convert') return deleteNames(text);
        if (text !== convert) {
          return `convert names the field as the destination contract names it: ${statementFlag({ verb: 'convert', text: convert })}.`;
        }
        const resolved = resolvesWith({ verb: 'convert', text }, contracts);
        return resolved.ok ? undefined : resolved.failure;
      },
    };
  }
  const variant =
    contracts.deleteUnavailable === undefined ? changedVariant(loss.subject, contracts) : undefined;
  if (variant !== undefined) {
    const convert = modelStatementText(contracts.destination, variant);
    return {
      question,
      ...ifDefined('keepDataWays', keepData?.ways),
      subject,
      verbs: ['convert', 'delete'],
      forms: { convert },
      validate: (verb, text) => {
        if (verb !== 'convert') return deleteNames(text);
        if (text !== convert) {
          return `convert names the variant as the destination contract names it: ${statementFlag({ verb: 'convert', text: convert })}.`;
        }
        const resolved = resolvesWith({ verb: 'convert', text }, contracts);
        return resolved.ok ? undefined : resolved.failure;
      },
    };
  }
  if (!isContractSubject(loss.subject) && loss.subject.kind !== 'storage') {
    throw laterSubject(loss.subject);
  }
  const renamable =
    missingModel === undefined &&
    loss.subject.kind !== 'storage' &&
    !variantWithNoVariantToRenameTo(loss.subject, contracts) &&
    !inDestination(loss.subject, contracts) &&
    !renamedByPlan(loss.subject, contracts);
  const deletable = contracts.deleteUnavailable === undefined;
  return {
    question:
      contracts.deleteUnavailable === undefined || !renamable
        ? question
        : `${question} ${contracts.deleteUnavailable({
            kind: loss.subject.kind,
            text: subject,
            rename: renameForm(loss.subject, subject, contracts),
            added: reused?.added,
            stored: storedEnumValue(loss.subject, contracts),
          })}`,
    ...ifDefined('keepDataWays', keepData?.ways),
    subject,
    verbs: [
      ...(renamable ? (['rename'] as const) : []),
      ...(deletable ? (['delete'] as const) : []),
    ],
    forms: renamable ? { rename: renameForm(loss.subject, subject, contracts) } : {},
    validate: (verb, text) => {
      if (verb !== 'rename') return deleteNames(text);
      if (!text.includes(':')) {
        return `rename needs the new name: type rename ${renameForm(loss.subject, subject, contracts)}.`;
      }
      const resolved = resolvesWith({ verb: 'rename', text }, contracts);
      if (!resolved.ok) return resolved.failure;
      return resolved.value !== undefined && sameCoordinate(resolved.value, loss.subject)
        ? undefined
        : `The rename's old name is not "${subject}". Write it as ${renameForm(loss.subject, subject, contracts)}.`;
    },
  };
}

/**
 * The question for one operation that changes who can read or write its subject's data: it widens
 * access, or changes it in a way that can go either way. Each such operation is its own question,
 * answered by its own `allow`.
 */
export function accessChangeQuestion(
  change: PlannedAccessChange,
  contracts: StatementContracts,
): PlanQuestion {
  const subject = subjectText(change.subject, contracts);
  return {
    question: `${change.label} would ${change.widens ? 'widen' : 'change'} who can read and write its data.`,
    subject,
    verbs: ['allow'],
    forms: {},
    validate: (_verb, text) => namesSubject('allow', subject)(text),
  };
}

/** A subject the user consented to, with the statement's text as its question wrote it. */
export interface ConsentedSubject {
  readonly verb: ConsentVerb;
  readonly subject: MigrationSubject;
  readonly text: string;
  /** The position of the operation an `allow` consented to; a `delete` covers every loss of its subject. */
  readonly operationIndex: number | undefined;
  /** How the operations a `delete` answered lose the data; `undefined` for an `allow`. */
  readonly loss: MigrationDataLossKind | undefined;
}

const keyOf = (planned: PlannedSubject) => migrationSubjectKey(planned.subject);

/**
 * The namespace of the model or field a subject names, when the planner removes that namespace: a
 * `delete` of the namespace answers the question too.
 */
export function removedNamespaceOf(
  subject: MigrationSubject,
  namespaces: MigrationPlanNamespaces | undefined,
): string | undefined {
  if (!isContractSubject(subject)) return undefined;
  return namespaces?.removed.includes(subject.namespaceId) === true
    ? subject.namespaceId
    : undefined;
}

/** A question as a consent statement can answer it: by its subject, or by a namespace the planner removes. */
export interface ConsentQuestion {
  readonly text: string;
  readonly removedNamespace: string | undefined;
}

/**
 * A `delete` answers for its subject; an `allow` for its one operation, known by its label and
 * subject, since a re-plan moves every operation's position.
 */
function questionKey(verb: ConsentVerb, entry: PlannedSubject): string {
  return verb === 'allow' ? `allow:${entry.label}:${keyOf(entry)}` : `delete:${keyOf(entry)}`;
}

function checkAnswers(
  questions: readonly PlanQuestion[],
  answers: readonly (PlanAnswer | undefined)[],
): void {
  const plansAgain = answers.some(
    (answer) => answer?.verb === 'rename' || answer?.verb === 'convert',
  );
  const open = answers.findIndex((answer) => answer === undefined);
  if (open !== -1 && !plansAgain) {
    throw errorPlanAnswerInvalid(
      `answerQuestions left "${questions[open]?.question}" open, which it may do only beside a rename or convert answer that plans again.`,
      { questions: questions.map(({ subject }) => subject), answers },
    );
  }
  if (answers.length !== questions.length) {
    const noun = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
    throw errorPlanAnswerInvalid(
      `answerQuestions gave ${noun(answers.length, 'answer')} for ${noun(questions.length, 'question')}; answer each question in order, or throw to refuse.`,
      { questions: questions.map(({ subject }) => subject), answers },
    );
  }
  questions.forEach((question, index) => {
    const answer = answers[index];
    if (answer === undefined) return;
    const meta = { question: question.subject, verbs: question.verbs, answer };
    if (!question.verbs.includes(answer.verb)) {
      throw errorPlanAnswerInvalid(
        `answerQuestions answered "${question.question}" with ${answer.verb}, which it does not accept; it accepts ${question.verbs.join(' or ')}.`,
        meta,
      );
    }
    const rejected = question.validate(answer.verb, answer.text);
    if (rejected !== undefined) {
      throw errorPlanAnswerInvalid(
        `answerQuestions answered "${question.question}" wrongly: ${rejected}`,
        meta,
      );
    }
  });
}

function namespaceRenameAdvice(removed: string, added: readonly string[]): string | undefined {
  const [only] = added;
  if (only === undefined) return undefined;
  const lead = `If namespace "${removed}" was renamed, --rename ${removed}:`;
  if (added.length === 1) return `${lead}${only} renames it instead.`;
  const choices = `${added.slice(0, -1).join(', ')} or ${added.at(-1)}`;
  return `${lead}<new namespace> renames it instead, where <new namespace> is ${choices}.`;
}

/**
 * The first question about a model or field of a namespace the destination contract no longer has
 * says that a `delete` of the namespace answers every question about it, and, when the destination
 * adds a namespace, how to rename the namespace instead.
 */
function withNamespaceDeleteOnFirstQuestion(
  questions: readonly PlanQuestion[],
  added: readonly string[],
): readonly PlanQuestion[] {
  const told = new Set<string>();
  return questions.map((question) => {
    const { removedNamespace } = question;
    if (removedNamespace === undefined || told.has(removedNamespace)) return question;
    told.add(removedNamespace);
    const lines = [
      question.question,
      `--delete ${removedNamespace} answers this question and every other about a model or field of namespace "${removedNamespace}", which the destination contract no longer has.`,
      namespaceRenameAdvice(removedNamespace, added),
    ];
    return { ...question, question: lines.filter((line) => line !== undefined).join('\n') };
  });
}

/**
 * A question about a model or field of a namespace the destination removed, which also accepts the
 * namespace's own answers: a `delete` of the namespace, or a `rename` of it to another one.
 */
function acceptingNamespaceAnswers(
  question: PlanQuestion,
  removedNamespace: string | undefined,
  contracts: StatementContracts & { readonly destination: ContractWithDomain },
): PlanQuestion {
  if (removedNamespace === undefined) return question;
  const namespaceAnswer = (verb: PlanQuestionVerb, text: string): NamespaceAnswer | undefined => {
    if (verb === 'delete') return text === removedNamespace ? 'delete' : undefined;
    if (verb !== 'rename') return undefined;
    const resolved = resolvesWith({ verb: 'rename', text }, contracts);
    return resolved.ok &&
      resolved.value?.kind === 'rename' &&
      resolved.value.entity === 'namespace' &&
      resolved.value.from === removedNamespace
      ? 'rename'
      : undefined;
  };
  return {
    ...question,
    removedNamespace,
    namespaceAnswer,
    validate: (verb, text) =>
      namespaceAnswer(verb, text) !== undefined ? undefined : question.validate(verb, text),
  };
}

function withRecoveryOnFirstStorageQuestion(
  asked: readonly { readonly loss: PlannedDataLoss; readonly question: PlanQuestion }[],
  recoveryApplies: boolean,
  invocation: CliInvocation | undefined,
): readonly PlanQuestion[] {
  const first = recoveryApplies
    ? asked.findIndex(({ loss }) => loss.subject.kind === 'storage')
    : -1;
  return asked.map(({ question }, index) =>
    index === first
      ? { ...question, question: `${question.question}\n${originSnapshotRecovery(invocation)}` }
      : question,
  );
}

/**
 * Asks about every operation of a plan that would lose data and, when `askAccess`, every one that
 * would change access, until each is answered. A `delete` or `allow` text in `preAnswers`, or
 * `consentAll` for its verb, answers its question without asking. A rename or convert typed at the
 * prompt is a statement the plan did not have, so the plan is made again with every statement, and
 * the operation it answered must be gone; a loss the new plan has on the same subject, such as a
 * type change on the renamed field, is asked in the next round. The first round asks even when
 * nothing is in question, so a statement no question consumed is refused before anything is done.
 */
export async function askPlanQuestions<TPlan extends PlannedQuestions, TFailure>(input: {
  readonly plan: TPlan;
  readonly askAccess: boolean;
  /** Whether a type change may be answered with `convert`: the command writes a migration to fill in. */
  readonly canConvert: boolean;
  /** Set when a delete answer cannot be carried out: why, and what the user can do instead. */
  readonly deleteUnavailable?: DeleteUnavailable;
  /** Set when an answer is recorded for every database at the storage: what that means for which database to answer on. The first question about a model, field or enum value carries it. */
  readonly sharedSnapshotAnswer?: string;
  /** The rename, convert and backfill statements the plan carries out, in the order given. */
  readonly statements: readonly StatementText[];
  readonly preAnswers: readonly StatementText[];
  readonly consentAll: { readonly [verb in ConsentVerb]: boolean };
  readonly origin: ContractWithDomain;
  readonly originKnown: boolean;
  readonly destination: ContractWithDomain;
  readonly answer: AnswerPlanQuestions;
  readonly replan: (statements: readonly StatementText[]) => Promise<Result<TPlan, TFailure>>;
  /** The command's words for the edits that keep a subject's data. */
  readonly keepDataEditAdvice?: KeepDataEditAdvice;
  /** Where a `migration plan` a question names starts and ends. */
  readonly migrationPlan?: MigrationPlanArguments;
  /** The command line whose `--config` and `--db` the commands the questions print repeat. */
  readonly invocation: CliInvocation | undefined;
}): Promise<
  Result<
    {
      readonly plan: TPlan;
      readonly statements: readonly StatementText[];
      readonly consented: readonly ConsentedSubject[];
    },
    TFailure | CliStructuredError
  >
> {
  let plan = input.plan;
  let statements = input.statements;
  const consented = new Map<string, ConsentedSubject>();
  const usedPreAnswers = new Set<StatementText>();
  for (let round = 0; ; round += 1) {
    const answeredWithoutAsking: AnsweredWithoutAsking[] = [];
    const contracts = {
      origin: input.origin,
      originKnown: input.originKnown,
      destination: input.destination,
      canConvert: input.canConvert,
      ...ifDefined('deleteUnavailable', input.deleteUnavailable),
      ...ifDefined('sharedSnapshotAnswer', input.sharedSnapshotAnswer),
      statements,
      ...ifDefined('keepDataEditAdvice', input.keepDataEditAdvice),
      ...ifDefined(
        'migrationPlan',
        input.migrationPlan === undefined
          ? undefined
          : { ...input.migrationPlan, invocation: input.invocation },
      ),
      temporaryValues: plan.temporaryValues,
    };
    const pending = <TEntry extends PlannedSubject>(
      verb: ConsentVerb,
      planned: readonly TEntry[],
    ): readonly TEntry[] => [
      ...new Map(
        planned
          .filter((entry) => !consented.has(questionKey(verb, entry)))
          .map((entry) => [questionKey(verb, entry), entry]),
      ).values(),
    ];
    const consent = (verb: ConsentVerb, entry: PlannedSubject | PlannedDataLoss, text: string) =>
      consented.set(questionKey(verb, entry), {
        verb,
        subject: entry.subject,
        text,
        operationIndex: entry.operationIndex,
        loss: verb === 'delete' && 'loss' in entry ? entry.loss : undefined,
      });
    for (const [verb, entries] of [
      ['delete', pending('delete', plan.dataLoss)],
      ['allow', input.askAccess ? pending('allow', plan.accessChanges) : []],
    ] as const) {
      const texts = entries.map((entry) => subjectText(entry.subject, contracts));
      const given = input.preAnswers.filter(
        (statement) =>
          statement.verb === verb && (verb === 'delete' || !usedPreAnswers.has(statement)),
      );
      const matched = matchConsents(
        verb,
        entries.map((entry, index) => ({
          text: texts[index] ?? '',
          removedNamespace: removedNamespaceOf(entry.subject, plan.namespaces),
        })),
        given.map(({ text }) => text),
      );
      for (const position of matched.used) {
        const statement = given[position];
        if (statement !== undefined) usedPreAnswers.add(statement);
      }
      entries.forEach((entry, index) => {
        if (!input.consentAll[verb] && !matched.answered.has(index)) return;
        consent(verb, entry, texts[index] ?? '');
        if (!matched.answered.has(index)) {
          answeredWithoutAsking.push({
            verb,
            subject: texts[index] ?? '',
            ...ifDefined('removedNamespace', removedNamespaceOf(entry.subject, plan.namespaces)),
          });
        }
      });
    }
    const losses = pending('delete', plan.dataLoss);
    const sameSubject = (loss: PlannedDataLoss) =>
      plan.dataLoss.filter((entry) => questionKey('delete', entry) === questionKey('delete', loss));
    const editsOf = (loss: PlannedDataLoss) =>
      sameSubject(loss).flatMap((entry) =>
        entry.keepDataEdit === undefined ? [] : [entry.keepDataEdit],
      );
    const roundContracts = {
      ...contracts,
      keptSubjects: losses
        .filter((loss) => keepsDataByCommand(editsOf(loss)))
        .map((loss) => ({
          subject: loss.subject,
          text: subjectText(loss.subject, contracts),
          edits: editsOf(loss),
        })),
    };
    const accessChanges = input.askAccess ? pending('allow', plan.accessChanges) : [];
    if (losses.length + accessChanges.length === 0 && round > 0) break;
    const sharedAnswerAt = losses.findIndex(({ subject }) => subject.kind !== 'storage');
    const { sharedSnapshotAnswer: _sharedAnswer, ...withoutSharedAnswer } = roundContracts;
    const questions = [
      ...withNamespaceDeleteOnFirstQuestion(
        withRecoveryOnFirstStorageQuestion(
          losses.map((loss, index) => ({
            loss,
            question: acceptingNamespaceAnswers(
              dataLossQuestion(
                loss,
                index === sharedAnswerAt ? roundContracts : withoutSharedAnswer,
                editsOf(loss),
                sameSubject(loss).map(({ label }) => label),
              ),
              removedNamespaceOf(loss.subject, plan.namespaces),
              contracts,
            ),
          })),
          !input.originKnown,
          input.invocation,
        ),
        plan.namespaces?.added ?? [],
      ),
      ...accessChanges.map((change) => accessChangeQuestion(change, contracts)),
    ];
    const answers = await input.answer(questions, answeredWithoutAsking);
    checkAnswers(questions, answers);
    const typed: {
      readonly statement: StatementText;
      readonly loss: PlannedSubject;
      readonly ofNamespace: boolean;
    }[] = [];
    answers.forEach((answer, index) => {
      const entry = [...losses, ...accessChanges][index];
      const question = questions[index];
      if (answer === undefined || entry === undefined || question === undefined) return;
      const verb = answerVerbOf(answer.verb);
      if ('plans' in verb) {
        typed.push({
          statement: { verb: verb.plans, text: answer.text },
          loss: entry,
          ofNamespace: question.namespaceAnswer?.(answer.verb, answer.text) === 'rename',
        });
      } else consent(verb.consents, entry, question.subject);
    });
    if (typed.length === 0) {
      if (losses.length + accessChanges.length === 0) break;
      continue;
    }
    const given = new Set(statements.map(({ verb, text }) => `${verb} ${text}`));
    for (const { statement } of typed) {
      const key = `${statement.verb} ${statement.text}`;
      if (given.has(key)) continue;
      given.add(key);
      statements = [...statements, statement];
    }
    const replanned = await input.replan(statements);
    if (!replanned.ok) return replanned;
    plan = replanned.value;
    for (const entry of plan.accessChanges) {
      const allowed = consented.get(questionKey('allow', entry));
      if (allowed !== undefined) {
        consented.set(questionKey('allow', entry), {
          ...allowed,
          operationIndex: entry.operationIndex,
        });
      }
    }
    const operationOf = (entry: PlannedSubject) => `${entry.label}:${keyOf(entry)}`;
    const stillPlanned = new Set(plan.dataLoss.map(operationOf));
    const unresolved = typed.find(
      ({ loss, ofNamespace }) => !ofNamespace && stillPlanned.has(operationOf(loss)),
    );
    if (unresolved !== undefined) {
      return notOk(
        errorStatementDidNotResolveLoss(
          unresolved.statement,
          subjectText(unresolved.loss.subject, contracts),
        ),
      );
    }
  }
  const unused = input.preAnswers.filter((statement) => !usedPreAnswers.has(statement));
  if (unused.length > 0) {
    return notOk(
      errorStatementAnswersNoQuestion(
        unused,
        questionSubjects(plan, input.askAccess, { ...input, statements }),
      ),
    );
  }
  return ok({ plan, statements, consented: [...consented.values()] });
}

function questionSubjects(
  plan: PlannedQuestions,
  askAccess: boolean,
  contracts: StatementContracts,
): readonly string[] {
  const subjects = [...plan.dataLoss, ...(askAccess ? plan.accessChanges : [])].map((entry) =>
    subjectText(entry.subject, contracts),
  );
  return [...new Set(subjects)];
}

/**
 * Refuses the `delete` and `allow` statements that name no subject a plan asks about, without
 * asking anything: a run that only plans still says which statements would consent to nothing.
 * The plan carries out its other statements, so they are not checked here.
 */
export function refuseUnusedConsents(input: {
  readonly plan: PlannedQuestions;
  readonly statements: readonly StatementText[];
  readonly contracts: StatementContracts;
}): Result<void, CliStructuredError> {
  const subjects = questionSubjects(input.plan, true, input.contracts);
  const unused: UnusedConsent[] = [];
  for (const [verb, entries] of [
    ['delete', input.plan.dataLoss],
    ['allow', input.plan.accessChanges],
  ] as const) {
    const questions = entries.map((entry) => ({
      text: subjectText(entry.subject, input.contracts),
      removedNamespace:
        verb === 'delete' ? removedNamespaceOf(entry.subject, input.plan.namespaces) : undefined,
    }));
    const given = input.statements.filter((statement) => statement.verb === verb);
    unused.push(
      ...matchConsents(
        verb,
        verb === 'delete' ? [...new Map(questions.map((q) => [q.text, q])).values()] : questions,
        given.map(({ text }) => text),
      ).unused,
    );
  }
  const answersNothing = unused.filter(({ alreadyAnsweredBy }) => alreadyAnsweredBy === undefined);
  if (answersNothing.length > 0) {
    return notOk(errorStatementAnswersNoQuestion(answersNothing, subjects));
  }
  return unused.length === 0 ? ok(undefined) : notOk(errorConsentUnused(unused, subjects));
}

/**
 * The subjects the `delete` and `allow` flags a run was given consent to, or every subject of a
 * verb `consentAll` names: what an apply would consent to without asking, which a dry run reports.
 */
export function givenConsents(input: {
  readonly plan: PlannedQuestions;
  readonly statements: readonly StatementText[];
  readonly consentAll: { readonly [verb in ConsentVerb]: boolean };
  readonly contracts: StatementContracts;
}): readonly ConsentedSubject[] {
  const consented: ConsentedSubject[] = [];
  for (const [verb, planned] of [
    ['delete', input.plan.dataLoss],
    ['allow', input.plan.accessChanges],
  ] as const) {
    const entries: readonly (PlannedSubject | PlannedDataLoss)[] = [
      ...new Map(planned.map((entry) => [questionKey(verb, entry), entry])).values(),
    ];
    const texts = entries.map((entry) => subjectText(entry.subject, input.contracts));
    const matched = matchConsents(
      verb,
      entries.map((entry, index) => ({
        text: texts[index] ?? '',
        removedNamespace: removedNamespaceOf(entry.subject, input.plan.namespaces),
      })),
      input.statements.filter((statement) => statement.verb === verb).map(({ text }) => text),
    );
    entries.forEach((entry, index) => {
      if (!input.consentAll[verb] && !matched.answered.has(index)) return;
      consented.push({
        verb,
        subject: entry.subject,
        text: texts[index] ?? '',
        operationIndex: entry.operationIndex,
        loss: verb === 'delete' && 'loss' in entry ? entry.loss : undefined,
      });
    });
  }
  return consented;
}

/** Which question each consent flag answered, by position, and the flags no question took. */
export interface ConsentMatch {
  /** The flag text that answers each question, by the question's position. */
  readonly answered: ReadonlyMap<number, string>;
  /** The positions of the flags some question took. */
  readonly used: ReadonlySet<number>;
  readonly unused: readonly UnusedConsent[];
}

/**
 * Matches `--delete` or `--allow` flags to questions as an apply does, whatever their order. A
 * `delete` naming a subject answers every question about it; then a `delete` naming a removed
 * namespace answers the questions of the namespace still open. An `allow` answers one operation,
 * so each question takes a flag of its own. A flag no question took is unused, and says what had
 * already answered its question, if anything had. Every path that matches consent flags asks this,
 * so a dry run and an apply refuse the same flags.
 */
export function matchConsents(
  verb: ConsentVerb,
  questions: readonly ConsentQuestion[],
  texts: readonly string[],
): ConsentMatch {
  const answered = new Map<number, string>();
  const used = new Set<number>();
  const take = (index: number, position: number) => {
    const text = texts[position];
    if (text === undefined) return;
    answered.set(index, text);
    used.add(position);
  };
  questions.forEach((question, index) => {
    const position = texts.findIndex(
      (text, at) => text === question.text && (verb === 'delete' || !used.has(at)),
    );
    if (position !== -1) take(index, position);
  });
  if (verb === 'delete') {
    questions.forEach((question, index) => {
      if (answered.has(index) || question.removedNamespace === undefined) return;
      const position = texts.indexOf(question.removedNamespace);
      if (position !== -1) take(index, position);
    });
  }
  const unused = texts.flatMap((text, position): UnusedConsent[] => {
    if (used.has(position)) return [];
    const subject = questions.find((question) => question.text === text);
    return [
      {
        verb,
        text,
        alreadyAnsweredBy:
          subject !== undefined
            ? { kind: 'subject', subject: text, flag: { verb, text } }
            : questions.some(({ removedNamespace }) => removedNamespace === text)
              ? { kind: 'namespace', namespace: text }
              : undefined,
      },
    ];
  });
  return { answered, used, unused };
}
