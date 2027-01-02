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
  collectionOfModel,
  embeddingModelOf,
  type MongoContract,
  ownStoredNameOf,
  type SelectedVariant,
  selectedVariantOf,
  validatorFieldNamesOf,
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
export type NotFilledReason = 'noTemporaryValue' | 'underUniqueIndex';

const NOT_FILLED_REASONS: Record<NotFilledReason, string> = {
  noTemporaryValue:
    'The plan has no temporary value for its type, so the documents already in the collection will not have the field, and applying the migration stops if any of them fail the new validator.',
  underUniqueIndex:
    'A unique index covers it or a field inside it, and one temporary value in every document could break the index, so the documents already in the collection will not have the field, and building the index may stop the apply if more than one of them lacks it.',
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

/** Whether the origin stored the field: in the origin model, unless a rename moves the origin's field of that name away, or, without an origin contract, in the origin validator. */
function inOrigin(
  input: FillInput,
  field: FieldCoordinate,
  collection: string,
  storedName: string,
) {
  if (input.match === undefined) {
    const validator = input.schema.collection(collection)?.validator;
    return validator === undefined || validatorFieldNamesOf(validator.jsonSchema).has(storedName);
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

/** Whether one value for the field at `path` in every document could break a unique index that covers it or a field inside it. A sparse index whose keys are all inside it can't break: it leaves out a document without the field and one with an empty list, and only a list with fields inside it has a temporary value. */
export function underUniqueIndex(
  destination: MongoSchemaIR,
  collection: string,
  path: string,
): boolean {
  return (destination.collection(collection)?.indexes ?? []).some(({ unique, sparse, keys }) => {
    const isInside = ({ field }: { readonly field: string }) => field.startsWith(`${path}.`);
    if (!unique || (sparse && keys.every(isInside))) return false;
    return keys.some((key) => key.field === path || isInside(key));
  });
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
 * old discriminator the plan removes, the plan is refused instead, offering its rename.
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
