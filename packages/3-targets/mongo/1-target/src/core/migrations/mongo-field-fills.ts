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
import { fieldInKind, type RequiredFieldPlan, storedKindsOf } from './mongo-stored-kinds';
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
  | 'mayBeNew'
  | 'insideObject';

interface NotFilledText {
  readonly cause: string;
  /** What stops the apply later. A validator does so only when the new contract has one for the collection. */
  readonly stop: { readonly by: 'index' | 'validator'; readonly text: string };
}

const STAYS_WITHOUT_FIELD =
  'the documents already in the collection will not have the field, and applying the migration stops if any of them fail the new validator.';

const NOT_FILLED_TEXTS: Record<NotFilledReason, NotFilledText> = {
  noTemporaryValue: {
    cause: 'The plan has no temporary value for its type',
    stop: { by: 'validator', text: `, so ${STAYS_WITHOUT_FIELD}` },
  },
  underUniqueIndex: {
    cause:
      'A unique index covers it, and one temporary value in every document would break the index',
    stop: {
      by: 'index',
      text: ', so the documents already in the collection will not have the field, and building the index stops the apply if more than one of them lacks it.',
    },
  },
  mayBeNew: {
    cause:
      'Prisma has no saved copy of the contract the database is at, and the old validator does not say for certain which documents the field is new to',
    stop: {
      by: 'validator',
      text: '. So the plan writes nothing into them, and applying it stops while a document that lacks the field fails the new validator.',
    },
  },
  insideObject: {
    cause:
      'Prisma has no saved copy of the contract the database is at, and without it the plan fills no field inside an object that a document holds',
    stop: {
      by: 'validator',
      text: '. Applying the plan stops while a document that lacks the field fails the new validator.',
    },
  },
  reachesRemovedKind: {
    cause:
      'The database may still have documents of a model or variant that is no longer in the contract, and a temporary value would be written into them too',
    stop: { by: 'validator', text: `. So ${STAYS_WITHOUT_FIELD}` },
  },
};

const NOTHING_STOPS =
  '. The new contract has no validator for the collection, so nothing checks the documents: the change applies, and they stay without the field.';

function notFilledText(reason: NotFilledReason, hasValidator: boolean): string {
  const { cause, stop } = NOT_FILLED_TEXTS[reason];
  return `${cause}${stop.by === 'index' || hasValidator ? stop.text : NOTHING_STOPS}`;
}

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

/** The warning that a new required field, `field` as a statement names it, gets no value in the documents already stored; `hasValidator` says whether the new contract has a validator for a collection that holds them. */
export function requiredFieldNotFilledWarning(
  field: string,
  reason: NotFilledReason,
  route: ValueRoute,
  hasValidator: boolean,
): MongoPlannerConflict {
  return {
    kind: 'MIGRATION.REQUIRED_FIELD_NOT_FILLED',
    summary: `New required field "${field}" gets no value in the existing documents`,
    why: `${notFilledText(reason, hasValidator)} ${valueText(field, route)}`,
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

/** What to do with a required field: nothing when the origin model stored it, unless a rename moves the origin's field of that name away; without an origin contract, the stored kinds of document decide. */
function requiredFieldPlan(
  input: FillInput,
  field: FieldCoordinate,
  collection: string,
  storedName: string,
): RequiredFieldPlan {
  const { match } = input;
  if (match === undefined) {
    return (
      storedKindsOf(input, collection)?.requiredField(field, fieldInKind(storedName)) ?? 'nothing'
    );
  }
  const origin = originModelOf(field, match);
  const model = origin === undefined ? undefined : modelAt(match.fromContract, origin);
  if (origin === undefined || model === undefined) return 'nothing';
  const originField = originFieldOf(field, match.fieldRenames);
  const movedAway =
    destinationFieldOf({ ...origin, field: originField }, match.fieldRenames) !== field.field;
  return !movedAway &&
    (Object.hasOwn(model.fields, originField) || storedFieldsKeptOf(match, origin).has(storedName))
    ? 'nothing'
    : 'fill';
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
        input.destination.collection(collection)?.validator !== undefined,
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
        const planned = requiredFieldPlan(input, coordinate, collection, storedName);
        if (planned === 'nothing') return [];
        if (definition.discriminator?.field === field) {
          const refusal = newDiscriminatorRefusal(input, model, field, collection);
          if (refusal !== undefined) refusals.push(refusal);
          return [];
        }
        if (underUniqueIndex(input.destination, collection, storedName)) {
          return notFilled(coordinate, collection, 'underUniqueIndex');
        }
        if (planned === 'leaveUncertain') return notFilled(coordinate, collection, 'mayBeNew');
        const value = temporaryValueOf(contractField, input.lookups);
        if (value === undefined) return notFilled(coordinate, collection, 'noTemporaryValue');
        if (planned === 'leaveRemovedKind') {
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
