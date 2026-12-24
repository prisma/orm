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
export type NotFilledReason = 'noTemporaryValue' | 'underUniqueIndex' | 'reachesRemovedKind';

const NOT_FILLED_REASONS: Record<NotFilledReason, string> = {
  noTemporaryValue:
    'The plan has no temporary value for its type, so the documents already in the collection will not have the field, and applying the migration stops if any of them fail the new validator.',
  underUniqueIndex:
    'A unique index covers it, and one temporary value in every document would break the index, so the documents already in the collection will not have the field, and building the index stops the apply if more than one of them lacks it.',
  reachesRemovedKind:
    'The database may still have documents of a model or variant that is no longer in the contract, and a temporary value would be written into them too. So the documents already in the collection will not have the field, and applying the migration stops if any of them fail the new validator.',
};

/** The warning that a new required field, `field` as a statement names it, gets no value in the documents already stored. */
export function requiredFieldNotFilledWarning(
  field: string,
  reason: NotFilledReason,
): MongoPlannerConflict {
  return {
    kind: 'MIGRATION.REQUIRED_FIELD_NOT_FILLED',
    summary: `New required field "${field}" gets no value in the existing documents`,
    why: `${NOT_FILLED_REASONS[reason]} Plan with --backfill ${field} and write their value in migration.ts. With db update, which cannot take --backfill, plan the change with migration plan instead.`,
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

/**
 * Without an origin contract, whether a field of `model` may already be stored: its root model's
 * shape in the origin validator declares it, or no shape there is known to be that model's. With no
 * validator in the destination there is no shape to look for, and any model's field of that name counts.
 */
function inOriginValidator(
  { contract, schema, destination }: FillInput,
  model: ModelCoordinate,
  collection: string,
  storedName: string,
): boolean {
  const before = schema.collection(collection)?.validator;
  if (before === undefined) return true;
  const shapesBefore = parseValidator(before.jsonSchema);
  const after = destination.collection(collection)?.validator;
  const isDeclaredBy = (shape: ValidatorShape) => Object.hasOwn(shape.properties, storedName);
  if (after === undefined) return shapesBefore.documentShapes.some(isDeclaredBy);
  const shapes = parseValidator(after.jsonSchema);
  const rootName = modelAt(contract, model)?.base?.model ?? model.model;
  const names = modelsOfShapes(
    shapes,
    mongoModelsOf(contract.domain, model.namespaceId),
    collection,
  );
  const origin = pairValidators(shapesBefore, shapes).rootShapes.find(
    (pair) => names.get(pair.after) === rootName,
  )?.before;
  return origin === undefined || [origin, ...origin.variants].some(isDeclaredBy);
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

/** Whether the origin stored the field: in the origin model, unless a rename moves the origin's field of that name away, or, without an origin contract, in the origin validator. */
function inOrigin(
  input: FillInput,
  field: FieldCoordinate,
  collection: string,
  storedName: string,
) {
  if (input.match === undefined) {
    return inOriginValidator(input, field, collection, storedName);
  }
  const origin = originModelOf(field, input.match);
  const model = origin === undefined ? undefined : modelAt(input.match.fromContract, origin);
  if (origin === undefined || model === undefined) return true;
  const originField = originFieldOf(field, input.match.fieldRenames);
  const movedAway =
    destinationFieldOf({ ...origin, field: originField }, input.match.fieldRenames) !== field.field;
  return (
    !movedAway &&
    (Object.hasOwn(model.fields, originField) ||
      storedFieldsKeptOf(input.match, origin).has(storedName))
  );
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
 * origin contract, a fill that would also reach documents of a removed kind gets the warning too.
 */
export function planFieldFills(
  input: FillInput,
): Result<
  { readonly fills: readonly FieldFill[]; readonly warnings: readonly MongoPlannerConflict[] },
  readonly MongoPlannerConflict[]
> {
  const refusals: MongoPlannerConflict[] = [];
  const warnings: MongoPlannerConflict[] = [];
  const notFilled = (coordinate: FieldCoordinate, reason: NotFilledReason): FieldFill[] => {
    warnings.push(
      requiredFieldNotFilledWarning(fieldStatementText(input.contract, coordinate), reason),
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
        if (inOrigin(input, coordinate, collection, storedName)) return [];
        if (definition.discriminator?.field === field) {
          const refusal = newDiscriminatorRefusal(input, model, field, collection);
          if (refusal !== undefined) refusals.push(refusal);
          return [];
        }
        if (underUniqueIndex(input.destination, collection, storedName)) {
          return notFilled(coordinate, 'underUniqueIndex');
        }
        const value = temporaryValueOf(contractField, input.lookups);
        if (value === undefined) return notFilled(coordinate, 'noTemporaryValue');
        if (reachesUnpairedKind(input, model, collection)) {
          return notFilled(coordinate, 'reachesRemovedKind');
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
