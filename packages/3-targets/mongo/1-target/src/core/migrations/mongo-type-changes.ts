import type { ContractField, ContractWithDomain } from '@internal/contract/types';
import type { TypeLookups } from '@internal/framework-components/codec';
import {
  type FieldCoordinate,
  fieldStatementText,
  type MigrationSubject,
  type ResolvedFieldConvertStatement,
} from '@internal/framework-components/control';
import {
  collectionOfModel,
  type MongoContract,
  ownStoredNameOf,
  propertyValuesOf,
  type SelectedVariant,
  selectedVariantOf,
  validatorDocumentShapesOf,
  variantFilter,
} from '@internal/mongo-contract';
import {
  acceptedValuesOfCodec,
  bsonTypesOfCodec,
  type MongoAcceptedValues,
} from '@internal/mongo-contract/data-type';
import type { MongoSchemaIR } from '@internal/mongo-schema-ir';
import { castsFrom, isConvertTarget, isNumberType } from './bson-convert';
import { type CastFieldOptions, unrewritableFieldNameReason } from './migration-factories';
import { collectionControlPolicy } from './mongo-control-policy';
import { modelCoordinates } from './mongo-model-coordinates';
import { thenEmit } from './mongo-plan-text';
import type { MongoPlannerConflict } from './mongo-planner-conflict';
import {
  destinationFieldOf,
  destinationModelOf,
  embeddedModelReason,
  type FieldRemovalInput,
  modelAt,
} from './mongo-statement-planning';
import { CastFieldCall } from './op-factory-call';

type Document = Record<string, unknown>;

/** The BSON types that Prisma writes in a field, `null` left out, what the field accepts beside them, and whether it is a list. No types means any value. */
interface FieldShape {
  readonly types: readonly string[];
  readonly accepted: readonly MongoAcceptedValues[];
  readonly list: boolean;
}

/** A field whose stored values the new type does not take, in the documents a plan keeps. */
export interface TypeChange {
  readonly subject: MigrationSubject;
  /** The field as the destination contract names it, when the origin contract is known. */
  readonly destination: FieldCoordinate | undefined;
  readonly collection: string;
  /** The field's stored name after the plan's renames. */
  readonly field: string;
  readonly from: FieldShape;
  readonly to: FieldShape;
  /** The variant whose documents the change is about; `undefined` for a root model's documents. */
  readonly variant: SelectedVariant | undefined;
  /** The cast's types, when every old type casts to the new one keeping what the values mean; `undefined` when only a conversion can change the values. */
  readonly cast: Pick<CastFieldOptions, 'from' | 'to' | 'via' | 'list'> | undefined;
}

function withoutNull(types: readonly string[]): readonly string[] {
  return types.filter((type) => type !== 'null');
}

function fieldShapeOf(
  field: ContractField | undefined,
  lookups: TypeLookups,
): FieldShape | undefined {
  if (field?.type.kind !== 'scalar' || field.dict === true) return undefined;
  const types = bsonTypesOfCodec(field.type.codecId, lookups);
  return types === undefined
    ? undefined
    : {
        types: withoutNull(types),
        accepted: acceptedValuesOfCodec(field.type.codecId, lookups),
        list: field.many !== undefined && field.many !== false,
      };
}

function isRecord(value: unknown): value is Document {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function valueShapeOf(schema: Document, list: boolean): FieldShape | undefined {
  if (['properties', 'oneOf'].some((keyword) => Object.hasOwn(schema, keyword))) return undefined;
  const values = propertyValuesOf(schema);
  return values === undefined
    ? undefined
    : { types: withoutNull(values.written), accepted: values.accepted, list };
}

/** The shape a validator's property schema gives a field; `undefined` for an object, whose fields are not compared here. */
function propertyShapeOf(schema: unknown): FieldShape | undefined {
  if (!isRecord(schema)) return undefined;
  const shape = valueShapeOf(schema, false);
  const items = schema['items'];
  return shape?.types.length === 1 && shape.types[0] === 'array' && isRecord(items)
    ? valueShapeOf(items, true)
    : shape;
}

/** Whether a field of shape `to` takes every one of `values`. */
function takesValues(to: FieldShape, values: MongoAcceptedValues): boolean {
  return (
    to.types.includes(values.bsonType) ||
    to.accepted.some(
      ({ bsonType, minimum, maximum, whole }) =>
        bsonType === values.bsonType &&
        (minimum === undefined || (values.minimum ?? Number.NEGATIVE_INFINITY) >= minimum) &&
        (maximum === undefined || (values.maximum ?? Number.POSITIVE_INFINITY) <= maximum) &&
        (whole !== true || values.whole === true || ['int', 'long'].includes(bsonType)),
    )
  );
}

/** Whether a field of shape `to` takes every value a field of shape `from` holds, and Prisma goes on writing the type it wrote: `Int` to `BigInt` is a change although a `BigInt` accepts every `int`. */
function takesEveryValue(from: FieldShape, to: FieldShape): boolean {
  if (to.types.length === 0 && !to.list) return true;
  if (from.list !== to.list) return false;
  if (to.types.length === 0) return true;
  return (
    from.types.length > 0 &&
    from.types.every((type) => to.types.includes(type)) &&
    from.accepted.every((values) => takesValues(to, values))
  );
}

function castOptions(
  from: FieldShape,
  to: FieldShape,
): Pick<CastFieldOptions, 'from' | 'to' | 'via' | 'list'> | undefined {
  const [target, ...others] = to.types;
  if (from.types.length === 0) return undefined;
  if (from.list !== to.list || target === undefined || others.length > 0) return undefined;
  const held = [...from.types, ...from.accepted.map(({ bsonType }) => bsonType)];
  const [written, ...otherWritten] = from.types;
  const via =
    from.accepted.length > 0 && otherWritten.length === 0 && held.every(isNumberType)
      ? written
      : undefined;
  const cast = via === undefined ? held : from.types;
  if (!isConvertTarget(target) || !cast.every((type) => castsFrom(type, target))) return undefined;
  return {
    from: held,
    to: target,
    ...(via === undefined ? {} : { via }),
    ...(to.list ? { list: true } : {}),
  };
}

function typeChange(input: Omit<TypeChange, 'cast'>): TypeChange {
  return { ...input, cast: castOptions(input.from, input.to) };
}

/** The `castField` call that carries out a type change, when it has a cast. */
export function castFieldCallOf(change: TypeChange): CastFieldCall | undefined {
  return change.cast === undefined
    ? undefined
    : new CastFieldCall({
        collection: change.collection,
        field: change.field,
        ...change.cast,
        ...(change.variant === undefined ? {} : { filter: variantFilter(change.variant) }),
      });
}

/**
 * Each top-level field of a model or variant, in a collection the plan keeps, whose destination
 * type does not take every value its origin type holds, read from the BSON types of the two codecs.
 */
export function planFieldTypeChanges(
  input: FieldRemovalInput,
  lookups: TypeLookups,
): readonly TypeChange[] {
  return modelCoordinates(input.fromContract).flatMap((origin) => {
    const model = modelAt(input.fromContract, origin);
    if (model === undefined || embeddedModelReason(input.fromContract, origin) !== undefined) {
      return [];
    }
    const destination = destinationModelOf(origin, input);
    const destinationModel =
      destination === undefined ? undefined : modelAt(input.contract, destination);
    if (destination === undefined || destinationModel === undefined) return [];
    const collection = collectionOfModel(input.contract.domain, destination);
    if (collection === undefined || !input.keptCollections.has(collection)) return [];
    if (collectionControlPolicy(input.contract, collection) !== 'managed') return [];
    return Object.keys(model.fields)
      .sort()
      .flatMap((field): TypeChange[] => {
        const destinationField = destinationFieldOf({ ...origin, field }, input.fieldRenames);
        if (!Object.hasOwn(destinationModel.fields, destinationField)) return [];
        const from = fieldShapeOf(model.fields[field], lookups);
        const to = fieldShapeOf(destinationModel.fields[destinationField], lookups);
        const storedName = ownStoredNameOf(destinationModel, destinationField);
        if (from === undefined || to === undefined || takesEveryValue(from, to)) return [];
        if (storedName === '_id') return [];
        return [
          typeChange({
            subject: { kind: 'field', ...origin, field },
            destination: { ...destination, field: destinationField },
            collection,
            field: storedName,
            from,
            to,
            variant: selectedVariantOf(input.contract.domain, destination),
          }),
        ];
      });
  });
}

/**
 * Without an origin contract, each field a root model of both validators declares whose new
 * property schema does not take every value the old one does, named by its storage name.
 */
export function planValidatorTypeChanges(input: {
  readonly origin: MongoSchemaIR;
  readonly destination: MongoSchemaIR;
  readonly contract: MongoContract;
}): readonly TypeChange[] {
  return input.origin.collections.flatMap((originCollection) => {
    const collection = originCollection.name;
    if (collectionControlPolicy(input.contract, collection) !== 'managed') return [];
    const destination = input.destination.collection(collection);
    if (destination?.validator === undefined || originCollection.validator === undefined) return [];
    const before = validatorDocumentShapesOf(originCollection.validator.jsonSchema);
    const changes = validatorDocumentShapesOf(destination.validator.jsonSchema).flatMap((after) => {
      const matched = before.find(({ key }) => key === after.key);
      if (matched === undefined) return [];
      return Object.keys(after.properties)
        .filter((field) => field !== '_id' && Object.hasOwn(matched.properties, field))
        .flatMap((field) => {
          const from = propertyShapeOf(matched.properties[field]);
          const to = propertyShapeOf(after.properties[field]);
          if (from === undefined || to === undefined || takesEveryValue(from, to)) return [];
          return [{ shape: after, field, from, to }];
        });
    });
    const sameEverywhere = (field: string, rootIndex: number) => {
      const shapes = validatorDocumentShapesOf(destination.validator?.jsonSchema).filter(
        (shape) => shape.rootIndex === rootIndex,
      );
      const found = changes.filter(
        (change) => change.field === field && change.shape.rootIndex === rootIndex,
      );
      return (
        found.length === shapes.length &&
        found.every(
          (change) =>
            JSON.stringify([change.from, change.to]) ===
            JSON.stringify([found[0]?.from, found[0]?.to]),
        )
      );
    };
    const planned = new Map<string, TypeChange>();
    for (const { shape, field, from, to } of changes) {
      const whole = shape.discriminator === undefined || sameEverywhere(field, shape.rootIndex);
      const variant = whole ? undefined : shape.discriminator;
      const key = JSON.stringify([shape.rootIndex, field, variant ?? null]);
      if (planned.has(key)) continue;
      planned.set(
        key,
        typeChange({
          subject: { kind: 'storage', name: `${collection}.${field}` },
          destination: undefined,
          collection,
          field,
          from,
          to,
          variant,
        }),
      );
    }
    return [...planned.values()].sort((a, b) =>
      a.field < b.field ? -1 : a.field > b.field ? 1 : 0,
    );
  });
}

function shapeText(shape: FieldShape): string {
  const types = shape.types.length === 0 ? 'any value' : shape.types.join(', ');
  return shape.list ? `list of ${types}` : types;
}

function fieldText(change: TypeChange, contract: ContractWithDomain): string {
  return change.destination === undefined
    ? change.subject.kind === 'storage'
      ? change.subject.name
      : change.field
    : fieldStatementText(contract, change.destination);
}

/** A type change of a field whose stored name MongoDB reads as a path or an operator: neither a cast nor a conversion can rewrite it. */
export function unrewritableTypeChangeRefusals(
  changes: readonly TypeChange[],
  contract: ContractWithDomain,
): readonly MongoPlannerConflict[] {
  return changes.flatMap((change) => {
    const reason = unrewritableFieldNameReason(change.field);
    if (reason === undefined) return [];
    return [
      {
        kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
        summary: `Cannot change the type of field "${fieldText(change, contract)}" in collection "${change.collection}": its stored name ${JSON.stringify(change.field)} cannot be rewritten: ${reason}`,
        why: `A cast or a conversion would have to rewrite the field. ${thenEmit('Put back the field\'s old type in the contract source, or give the field, with @map, a stored name without "." that does not start with "$"')}; then run the command again.`,
      },
    ];
  });
}

/** A type change with no cast that keeps what the values mean: only a conversion the user writes keeps the field. */
export function noCastRefusals(
  changes: readonly TypeChange[],
  contract: ContractWithDomain,
): readonly MongoPlannerConflict[] {
  return changes
    .filter((change) => change.cast === undefined)
    .map((change) => {
      const field = fieldText(change, contract);
      return {
        kind: 'MIGRATION.CHANGE_CANNOT_BE_PLANNED',
        summary: `Cannot change the type of field "${field}" in collection "${change.collection}" from ${shapeText(change.from)} to ${shapeText(change.to)}: MongoDB has no cast from ${shapeText(change.from)} to ${shapeText(change.to)} that keeps what the values mean`,
        why:
          change.destination === undefined
            ? 'Its values cannot be cast, so --delete cannot keep the field. Plan the change with migration plan --from <hash of the migration the database is at> and --convert, and write the conversion in migration.ts.'
            : `Its values cannot be cast, so --delete cannot keep the field. Plan the change with migration plan and --convert ${field}, and write the conversion in migration.ts.`,
      };
    });
}

function sameField(a: FieldCoordinate, b: FieldCoordinate): boolean {
  return a.namespaceId === b.namespaceId && a.model === b.model && a.field === b.field;
}

/** The type change a convert statement names, if it names one. */
export function typeChangeConverted(
  statement: ResolvedFieldConvertStatement,
  changes: readonly TypeChange[],
): TypeChange | undefined {
  return changes.find(
    (change) => change.destination !== undefined && sameField(change.destination, statement.field),
  );
}
