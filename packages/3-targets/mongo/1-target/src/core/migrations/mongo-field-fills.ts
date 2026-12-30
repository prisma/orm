import type { ContractField, ContractValueObjectField } from '@internal/contract/types';
import type { TypeLookups } from '@internal/framework-components/codec';
import {
  type FieldCoordinate,
  fieldStatementText,
  type MigrationSubject,
  type ModelCoordinate,
  type ResolvedMigrationStatement,
} from '@internal/framework-components/control';
import {
  canonicalize,
  collectionOfModel,
  embeddingModelOf,
  type MongoContract,
  modelsOfShapes,
  mongoModelsOf,
  ownStoredNameOf,
  pairValidators,
  parseValidator,
  type SelectedVariant,
  selectedVariantOf,
  type ValidatorRootShape,
  type ValidatorShape,
  variantFilter,
} from '@internal/mongo-contract';
import {
  type MongoTemporaryValue,
  temporaryValueOfCodec,
} from '@internal/mongo-contract/data-type';
import type { MongoSchemaIR } from '@internal/mongo-schema-ir';
import { notOk, ok, type Result } from '@internal/utils/result';
import { unrewritableFieldNameReason } from './migration-factories';
import { collectionControlPolicy } from './mongo-control-policy';
import { discriminatorRenameOf } from './mongo-discriminator-renames';
import { modelCoordinates } from './mongo-model-coordinates';
import type { MongoPlannerConflict } from './mongo-planner-conflict';
import { rewriteRefusals } from './mongo-rewrite-refusals';
import {
  destinationFieldOf,
  type ModelMatchInput,
  modelAt,
  originFieldOf,
  originModelOf,
  storedFieldsKeptOf,
} from './mongo-statement-planning';
import { FillFieldCall } from './op-factory-call';

const EMPTY_LIST: MongoTemporaryValue = { expression: [], text: '[]' };

/** A new required field the plan fills with a temporary value, where the documents lack it or hold `null`. */
export interface FieldFill {
  readonly call: FillFieldCall;
  /** The field, as the destination contract names it. */
  readonly subject: MigrationSubject;
  readonly text: string;
  /** The variant whose documents the fill selects; `undefined` for a root model's documents. */
  readonly variant: SelectedVariant | undefined;
}

/** Why the plan writes no temporary value into a new required field. */
export type NotFilledReason =
  | 'noTemporaryValue'
  | 'underUniqueIndex'
  | 'reachesRemovedKind'
  | 'mayBeNew';

const NOT_FILLED_REASONS: Record<NotFilledReason, string> = {
  noTemporaryValue:
    'The plan has no temporary value for its type, so the documents already in the collection will not have the field, and applying the migration stops if any of them fail the new validator.',
  underUniqueIndex:
    'A unique index covers it, and one temporary value in every document would break the index, so the documents already in the collection will not have the field, and building the index stops the apply if more than one of them lacks it.',
  mayBeNew:
    'Prisma has no saved copy of the contract the database is at. The collection stores several models, and the old validator does not show which documents are of this one. So the plan writes nothing into them, and applying it stops while a document that lacks the field fails the new validator.',
  reachesRemovedKind:
    'The database may still have documents of a model or variant that is no longer in the contract, and a temporary value would be written into them too. So the documents already in the collection will not have the field, and applying the migration stops if any of them fail the new validator.',
};

/**
 * How the user can choose the value of a new required field: `migrationPlan` prints the warning itself when the plan starts from a contract and not from a database, and then has just written the migration that `--backfill` would replace. `byHand` is for a field that no `--backfill` is accepted for, or that no contract is known to start from.
 */
export type ValueRoute = 'migrationPlanAgain' | 'migrationPlan' | 'byHand';

export function valueRouteOf(input: {
  readonly fromContract: boolean;
  readonly acceptsBackfill: boolean;
  readonly fromDatabase: boolean;
}): ValueRoute {
  if (!input.fromContract || !input.acceptsBackfill) return 'byHand';
  return input.fromDatabase ? 'migrationPlan' : 'migrationPlanAgain';
}

function valueText(field: string, route: ValueRoute): string {
  switch (route) {
    case 'migrationPlanAgain':
      return `To choose the value, delete the migration this command has just written, run the command again with --backfill ${field}, and write the value in the migration.ts it writes.`;
    case 'migrationPlan':
      return `To choose the value, plan the change with prisma migration plan --backfill ${field} instead of db update, and write the value in the migration.ts it writes.`;
    case 'byHand':
      return 'Set the value yourself, only in the documents of this model, before you apply the change: with an update in mongosh that sets bypassDocumentValidation: true, because the old validator may refuse the field.';
  }
}

/** The warning that a new required field, `field` as a statement names it, gets no value in the documents already stored. */
export function requiredFieldNotFilledWarning(
  field: string,
  reason: NotFilledReason,
  route: ValueRoute,
): MongoPlannerConflict {
  return {
    kind: 'MIGRATION.REQUIRED_FIELD_NOT_FILLED',
    summary: `New required field "${field}" gets no value in the existing documents`,
    why: `${NOT_FILLED_REASONS[reason]} ${valueText(field, route)}`,
  };
}

/** The temporary value of a field's type: an empty list for any list, and for a scalar the one its codec declares. A value object, an enum or a dictionary has none. */
export function temporaryValueOf(
  field: ContractField | ContractValueObjectField,
  lookups: TypeLookups,
): MongoTemporaryValue | undefined {
  if (field.many !== undefined && field.many !== false) return EMPTY_LIST;
  if (field.type.kind !== 'scalar' || field.valueSet !== undefined || field.dict === true) {
    return undefined;
  }
  return temporaryValueOfCodec(field.type.codecId, lookups);
}

interface FillInput {
  readonly contract: MongoContract;
  readonly lookups: TypeLookups;
  /** How to find a model or field in the origin contract; `undefined` without one. */
  readonly match: ModelMatchInput | undefined;
  /** The schema the plan starts from, with renamed collections under their new names. */
  readonly schema: MongoSchemaIR;
  readonly destination: MongoSchemaIR;
  readonly statements: readonly ResolvedMigrationStatement[];
}

function backfilled(statements: readonly ResolvedMigrationStatement[], field: FieldCoordinate) {
  return statements.some(
    (statement) =>
      statement.kind === 'backfill' &&
      statement.entity === 'field' &&
      statement.field.namespaceId === field.namespaceId &&
      statement.field.model === field.model &&
      statement.field.field === field.field,
  );
}

/** What is known of a required field in the documents already stored: they had it, or may have had it, before the change; it is new to them; or it may be new, because nothing says which documents are its model's. */
type OriginOfField = 'stored' | 'new' | 'mayBeNew';

/**
 * Without an origin contract, what the validators say of a field of `model`. When its root model's shape pairs, that shape's old counterpart decides. When it does not, each old shape without a counterpart may be the model's, with other fields; with no such shape the model is new, and has no documents. With no validator in the destination there is no shape to look for, and any model's field of that name counts.
 */
function inOriginValidator(
  { contract, schema, destination }: FillInput,
  model: ModelCoordinate,
  collection: string,
  storedName: string,
): OriginOfField {
  const before = schema.collection(collection)?.validator;
  if (before === undefined) return 'stored';
  const shapesBefore = parseValidator(before.jsonSchema);
  const after = destination.collection(collection)?.validator;
  const isDeclaredBy = (shape: ValidatorShape) => Object.hasOwn(shape.properties, storedName);
  const isDeclaredIn = (root: ValidatorRootShape) => [root, ...root.variants].some(isDeclaredBy);
  if (after === undefined) {
    return shapesBefore.documentShapes.some(isDeclaredBy) ? 'stored' : 'new';
  }
  const shapes = parseValidator(after.jsonSchema);
  const rootName = modelAt(contract, model)?.base?.model ?? model.model;
  const names = modelsOfShapes(
    shapes,
    mongoModelsOf(contract.domain, model.namespaceId),
    collection,
  );
  const pairs = pairValidators(shapesBefore, shapes).rootShapes;
  const counterpartOf = (root: ValidatorRootShape) =>
    pairs.find((pair) => pair.after === root)?.before;
  const named = shapes.rootShapes.find((root) => names.get(root) === rootName);
  const known = named === undefined ? undefined : counterpartOf(named);
  if (known !== undefined) return isDeclaredIn(known) ? 'stored' : 'new';
  const possible =
    named === undefined ? shapes.rootShapes.filter((root) => !names.has(root)) : [named];
  const counterparts = possible.map(counterpartOf);
  const candidates = [
    ...counterparts.flatMap((root) => (root === undefined ? [] : [root])),
    ...(counterparts.includes(undefined)
      ? shapesBefore.rootShapes.filter((root) => !pairs.some((pair) => pair.before === root))
      : []),
  ];
  return candidates.every(isDeclaredIn) ? 'stored' : 'mayBeNew';
}

/**
 * Without an origin contract, whether a fill of `model`'s field would also write into documents of a kind the destination validator is not known to describe, such as those of a removed variant.
 */
function reachesUnpairedKind(
  { contract, schema, destination, match }: FillInput,
  model: ModelCoordinate,
  collection: string,
): boolean {
  const before = schema.collection(collection)?.validator;
  const after = destination.collection(collection)?.validator;
  if (match !== undefined || before === undefined || after === undefined) return false;
  const variant = selectedVariantOf(contract.domain, model);
  const { unpairedBefore } = pairValidators(
    parseValidator(before.jsonSchema),
    parseValidator(after.jsonSchema),
  );
  return unpairedBefore.some(({ discriminator, properties, closed }) => {
    if (variant === undefined) return true;
    if (discriminator?.field === variant.field) {
      return canonicalize(discriminator.value) === canonicalize(variant.value);
    }
    return !closed || Object.hasOwn(properties, variant.field);
  });
}

/** What the origin says of the field: whether the origin model stored it, unless a rename moves the origin's field of that name away, or, without an origin contract, what the origin validator says. */
function inOrigin(
  input: FillInput,
  field: FieldCoordinate,
  collection: string,
  storedName: string,
): OriginOfField {
  if (input.match === undefined) {
    return inOriginValidator(input, field, collection, storedName);
  }
  const origin = originModelOf(field, input.match);
  const model = origin === undefined ? undefined : modelAt(input.match.fromContract, origin);
  if (origin === undefined || model === undefined) return 'stored';
  const originField = originFieldOf(field, input.match.fieldRenames);
  const movedAway =
    destinationFieldOf({ ...origin, field: originField }, input.match.fieldRenames) !== field.field;
  return !movedAway &&
    (Object.hasOwn(model.fields, originField) ||
      storedFieldsKeptOf(input.match, origin).has(storedName))
    ? 'stored'
    : 'new';
}

/** Whether a unique index covers the field, so that one value in every document would break it. */
function underUniqueIndex(
  destination: MongoSchemaIR,
  collection: string,
  storedName: string,
): boolean {
  return (destination.collection(collection)?.indexes ?? []).some(
    (index) => index.unique && index.keys.some((key) => key.field === storedName),
  );
}

/** Whether the planner would accept a `--backfill` of the field, which it refuses where the rewrite would reach other models' documents, and in a time-series collection. */
function acceptsBackfill(
  { contract, schema }: FillInput,
  field: FieldCoordinate,
  collection: string,
): boolean {
  const definition = modelAt(contract, field);
  if (definition === undefined) return false;
  const model = { namespaceId: field.namespaceId, model: field.model };
  return (
    rewriteRefusals(
      {
        kind: 'backfill',
        collection,
        field: ownStoredNameOf(definition, field.field),
        variant: selectedVariantOf(contract.domain, model),
        model,
        storedKey: undefined,
        keepAdvice: undefined,
        statement: undefined,
      },
      contract,
      { timeSeries: schema.collection(collection)?.options?.timeseries !== undefined },
      undefined,
    ).length === 0
  );
}

/**
 * The refusal of a new required discriminator whose values the documents hold in the origin's
 * discriminator, which the plan removes: a temporary value names no variant, and only a rename of
 * the old discriminator keeps each document's variant. `undefined` when the destination has no such
 * rename to offer, such as for a base's first discriminator; the validator change then checks the
 * documents.
 */
function newDiscriminatorRefusal(
  input: FillInput,
  model: ModelCoordinate,
  field: string,
  collection: string,
): MongoPlannerConflict | undefined {
  const rename =
    input.match === undefined
      ? undefined
      : discriminatorRenameOf(originModelOf(model, input.match), model, {
          fromContract: input.match.fromContract,
          contract: input.contract,
          statements: input.statements,
          fieldRenames: input.match.fieldRenames,
        });
  if (rename === undefined) return undefined;
  const text = fieldStatementText(input.contract, { ...model, field });
  return {
    kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
    summary: `Cannot plan the migration: new discriminator field "${text}" has no value in the documents of collection ${collection}`,
    why: `A document's discriminator value says which variant it is, and no temporary value names a variant, so the plan does not fill the field. The documents hold their variant in "${rename.from}", which the plan removes: add ${rename.flags} to keep it, and run the command again.`,
  };
}

/**
 * Each required field of the destination that is new on a collection the plan keeps, with the
 * temporary value its type declares, unless a `--backfill` statement names it. A field whose type
 * declares none, or that a unique index covers, gets a warning and is left to the validator
 * change's document check, and so is a new discriminator, without one, since a temporary value
 * would leave every document matched by no variant; when the documents hold their variants in an
 * old discriminator the plan removes, the plan is refused instead, offering its rename. Without an
 * origin contract, a fill that would also reach documents of a removed kind gets the warning too, and
 * so does a field that may be new, because nothing says which documents are its model's.
 */
export function planFieldFills(
  input: FillInput,
): Result<
  { readonly fills: readonly FieldFill[]; readonly warnings: readonly MongoPlannerConflict[] },
  readonly MongoPlannerConflict[]
> {
  const refusals: MongoPlannerConflict[] = [];
  const warnings: MongoPlannerConflict[] = [];
  const notFilled = (
    coordinate: FieldCoordinate,
    collection: string,
    reason: NotFilledReason,
  ): FieldFill[] => {
    warnings.push(
      requiredFieldNotFilledWarning(
        fieldStatementText(input.contract, coordinate),
        reason,
        valueRouteOf({
          fromContract: input.match !== undefined,
          acceptsBackfill: acceptsBackfill(input, coordinate, collection),
          fromDatabase: input.schema.fromDatabase,
        }),
      ),
    );
    return [];
  };
  const fills = modelCoordinates(input.contract).flatMap((model) => {
    const definition = modelAt(input.contract, model);
    const collection = collectionOfModel(input.contract.domain, model);
    if (
      definition === undefined ||
      collection === undefined ||
      embeddingModelOf(input.contract.domain, model) !== undefined
    ) {
      return [];
    }
    if (input.schema.collection(collection) === undefined) return [];
    if (collectionControlPolicy(input.contract, collection) !== 'managed') return [];
    return Object.entries(definition.fields)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .flatMap(([field, contractField]): FieldFill[] => {
        const coordinate = { ...model, field };
        const storedName = ownStoredNameOf(definition, field);
        if (contractField.nullable || unrewritableFieldNameReason(storedName) !== undefined) {
          return [];
        }
        if (backfilled(input.statements, coordinate)) return [];
        const origin = inOrigin(input, coordinate, collection, storedName);
        if (origin === 'stored') return [];
        if (definition.discriminator?.field === field) {
          const refusal = newDiscriminatorRefusal(input, model, field, collection);
          if (refusal !== undefined) refusals.push(refusal);
          return [];
        }
        if (origin === 'mayBeNew') return notFilled(coordinate, collection, 'mayBeNew');
        if (underUniqueIndex(input.destination, collection, storedName)) {
          return notFilled(coordinate, collection, 'underUniqueIndex');
        }
        const value = temporaryValueOf(contractField, input.lookups);
        if (value === undefined) return notFilled(coordinate, collection, 'noTemporaryValue');
        if (reachesUnpairedKind(input, model, collection)) {
          return notFilled(coordinate, collection, 'reachesRemovedKind');
        }
        const variant = selectedVariantOf(input.contract.domain, model);
        return [
          {
            call: new FillFieldCall({
              collection,
              field: storedName,
              value: value.expression,
              ...(variant === undefined ? {} : { filter: variantFilter(variant) }),
            }),
            subject: { kind: 'field', ...coordinate },
            text: value.text,
            variant,
          },
        ];
      });
  });
  return refusals.length > 0 ? notOk(refusals) : ok({ fills, warnings });
}
