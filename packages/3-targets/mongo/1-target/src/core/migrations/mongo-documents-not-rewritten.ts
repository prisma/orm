import {
  type ContractField,
  type ContractValueObjectField,
  valueObjectAt,
  valueObjectsWithCoordinates,
} from '@internal/contract/types';
import {
  fieldStatementText,
  type MigrationPlannerConflict,
  type ModelCoordinate,
  modelDisplayName,
} from '@internal/framework-components/control';
import { collectionOfModel, selectedVariantOf } from '@internal/mongo-contract';
import { managedTimeSeriesCollection } from './mongo-control-policy';
import { modelCoordinates } from './mongo-model-coordinates';
import { TIME_SERIES_UPDATES } from './mongo-rewrite-refusals';
import {
  destinationFieldOf,
  destinationModelOf,
  embeddedModelReason,
  type ModelMatchInput,
  modelAt,
  originFieldOf,
  originModelOf,
} from './mongo-statement-planning';

type AnyField = ContractField | ContractValueObjectField;

const NOT_A_STATEMENT =
  'No statement (--rename, --delete, --convert, --backfill) covers this change, so the plan does not rewrite the documents. Write a dataTransform in migration.ts, before the validator change, that rewrites them to fit; until they fit, the validator change checks the documents and fails the apply. With db update, plan the change with migration plan instead.';

function warning(summary: string): MigrationPlannerConflict {
  return { kind: 'documentsNotRewritten', summary, why: NOT_A_STATEMENT };
}

function typeKey(field: AnyField): string {
  const { type } = field;
  const many = field.many !== undefined && field.many !== false;
  if (type.kind === 'scalar') return JSON.stringify(['scalar', type.codecId, many]);
  if (type.kind === 'valueObject') {
    return JSON.stringify(['valueObject', type.namespaceId, type.entityName, many]);
  }
  return JSON.stringify(['union', many]);
}

function valueSetName(field: AnyField): string | undefined {
  return field.valueSet?.entityName;
}

function valueObjectName(field: AnyField): string | undefined {
  return field.type.kind === 'valueObject' ? field.type.entityName : undefined;
}

/** What changes for a field kept by both contracts that the plan does not rewrite, in words. */
function untouchedChange(name: string, before: AnyField, after: AnyField): string | undefined {
  const enumBefore = valueSetName(before);
  const enumAfter = valueSetName(after);
  if (enumAfter !== undefined && enumBefore === undefined) {
    return `Field "${name}" gains enum "${enumAfter}"`;
  }
  if (enumAfter !== undefined && enumBefore !== undefined && enumAfter !== enumBefore) {
    return `Field "${name}" changes from enum "${enumBefore}" to enum "${enumAfter}"`;
  }
  const objectBefore = valueObjectName(before);
  const objectAfter = valueObjectName(after);
  if (objectBefore !== undefined && objectAfter !== undefined && objectBefore !== objectAfter) {
    return `Field "${name}" moves from value object "${objectBefore}" to value object "${objectAfter}"`;
  }
  if (objectBefore === undefined && objectAfter !== undefined && before.type.kind === 'scalar') {
    return `Field "${name}" changes from a scalar to value object "${objectAfter}"`;
  }
  if (objectBefore !== undefined && objectAfter === undefined && after.type.kind === 'scalar') {
    return `Field "${name}" changes from value object "${objectBefore}" to a scalar`;
  }
  return undefined;
}

/**
 * What changes for each field of an embedded model kept by both contracts that the plan does not rewrite: a field whose type changes. A removed or renamed field is a statement, and a required field that is new or was optional is filled, which the plan rewrites.
 */
function embeddedModelChanges(
  fieldName: (field: string) => string,
  originField: (field: string) => string,
  model: string,
  before: { readonly fields: Readonly<Record<string, AnyField>> },
  after: { readonly fields: Readonly<Record<string, AnyField>> },
): readonly string[] {
  return Object.entries(after.fields).flatMap(([field, definition]) => {
    const origin = originField(field);
    const previous = Object.hasOwn(before.fields, origin) ? before.fields[origin] : undefined;
    return previous !== undefined && typeKey(previous) !== typeKey(definition)
      ? [`Field "${fieldName(field)}" of embedded model "${model}" changes type`]
      : [];
  });
}

/**
 * The changes the plan does not rewrite the documents for, and that are not statements: a type change of a field of an embedded model, a field of a value object whose type changes, a field that moves to
 * another value object or between a scalar and a value object, and a field that gains an enum or
 * changes enum. Each is a warning that names the field; the validator change's document check then
 * fails the apply until the documents fit.
 */
export function documentsNotRewrittenWarnings(
  input: ModelMatchInput,
): readonly MigrationPlannerConflict[] {
  const modelFields = modelCoordinates(input.contract).flatMap((model) => {
    if (inTimeSeriesCollection(input.contract, model)) return [];
    const after = modelAt(input.contract, model);
    const origin = originModelOf(model, input);
    const before = origin === undefined ? undefined : modelAt(input.fromContract, origin);
    if (after === undefined || before === undefined) return [];
    if (embeddedModelReason(input.contract, model) !== undefined) {
      const fieldName = (field: string) => fieldStatementText(input.contract, { ...model, field });
      const originField = (field: string) => originFieldOf({ ...model, field }, input.fieldRenames);
      return embeddedModelChanges(fieldName, originField, model.model, before, after).map(warning);
    }
    return Object.entries(after.fields).flatMap(([field, definition]) => {
      const originField = originFieldOf({ ...model, field }, input.fieldRenames);
      if (!Object.hasOwn(before.fields, originField)) return [];
      const previous = before.fields[originField];
      const change =
        previous === undefined
          ? undefined
          : untouchedChange(
              fieldStatementText(input.contract, { ...model, field }),
              previous,
              definition,
            );
      return change === undefined ? [] : [warning(change)];
    });
  });
  const valueObjectFields = valueObjectsWithCoordinates(input.contract.storage).flatMap(
    ({ coordinate, valueObject }) => {
      const before = valueObjectAt(input.fromContract.storage, coordinate);
      if (before === undefined) return [];
      return Object.entries(valueObject.fields).flatMap(([field, definition]) => {
        const previous = Object.hasOwn(before.fields, field) ? before.fields[field] : undefined;
        if (previous === undefined) return [];
        const name = `${coordinate.entityName}.${field}`;
        const change =
          untouchedChange(name, previous, definition) ??
          (typeKey(previous) === typeKey(definition)
            ? undefined
            : `Field "${name}" of a value object changes type`);
        return change === undefined ? [] : [warning(change)];
      });
    },
  );
  return [...modelFields, ...valueObjectFields];
}

function inTimeSeriesCollection(
  contract: ModelMatchInput['contract'],
  model: ModelCoordinate,
): boolean {
  const collection = collectionOfModel(contract.domain, model);
  return collection !== undefined && managedTimeSeriesCollection(contract, collection);
}

const MAY_LACK = 'a document written before may lack the field, and the ORM reads it as missing.';
const KEEPS_FIELD = 'they keep the field, which the ORM no longer reads.';
const KEEPS_TYPE = 'they keep the values of the old type, and the ORM reads them as they are.';

interface KeptDocuments {
  readonly change: string;
  readonly consequence: string;
}

/** What changes for each field both `before` and `after` describe, or one of them alone, that documents written before keep as it was. */
function fieldChanges(
  label: (field: string) => string,
  before: { readonly fields: Readonly<Record<string, AnyField>> },
  after: { readonly fields: Readonly<Record<string, AnyField>> },
  originName: (field: string) => string,
  destinationName: (field: string) => string,
): readonly KeptDocuments[] {
  const kept = Object.entries(after.fields).flatMap(([field, definition]): KeptDocuments[] => {
    const origin = originName(field);
    const previous = Object.hasOwn(before.fields, origin) ? before.fields[origin] : undefined;
    if (previous === undefined) {
      return definition.nullable
        ? []
        : [{ change: `${label(field)} is new and required`, consequence: MAY_LACK }];
    }
    if (typeKey(previous) !== typeKey(definition) || untouchedChange('', previous, definition)) {
      return [{ change: `${label(field)} changes type`, consequence: KEEPS_TYPE }];
    }
    if (previous.nullable && !definition.nullable) {
      return [{ change: `${label(field)} becomes required`, consequence: MAY_LACK }];
    }
    return [];
  });
  const removed = Object.keys(before.fields)
    .filter((field) => !Object.hasOwn(after.fields, destinationName(field)))
    .map((field) => ({ change: `${label(field)} is removed`, consequence: KEEPS_FIELD }));
  return [...kept, ...removed];
}

/** The enum values a field's enum loses, which documents written before may still hold. */
function removedEnumValues(
  input: ModelMatchInput,
  label: string,
  before: AnyField,
  after: AnyField,
): readonly KeptDocuments[] {
  const ref = after.valueSet;
  if (ref === undefined || before.valueSet?.entityName !== ref.entityName) return [];
  const membersOf = (contract: ModelMatchInput['contract'] | ModelMatchInput['fromContract']) =>
    contract.domain?.namespaces[ref.namespaceId]?.enum?.[ref.entityName]?.members ?? [];
  const values = new Set(membersOf(input.contract).map(({ value }) => JSON.stringify(value)));
  return membersOf(input.fromContract)
    .filter(({ value }) => !values.has(JSON.stringify(value)))
    .map(({ name }) => ({
      change: `enum value "${ref.entityName}.${name}" is removed from ${label}`,
      consequence: 'a document written before may hold the value, and the ORM reads it as it is.',
    }));
}

/** What changes for a model the destination keeps in its time-series collection: its variant's discriminator value, its fields, their enums, and the fields of the value objects they hold. */
function keptModelChanges(
  input: ModelMatchInput,
  origin: ModelCoordinate,
  destination: ModelCoordinate,
): readonly KeptDocuments[] {
  const before = modelAt(input.fromContract, origin);
  const after = modelAt(input.contract, destination);
  if (before === undefined || after === undefined) return [];
  const variantBefore = selectedVariantOf(input.fromContract.domain, origin);
  const variantAfter = selectedVariantOf(input.contract.domain, destination);
  const variant =
    variantBefore === undefined ||
    variantAfter === undefined ||
    String(variantBefore.value) === String(variantAfter.value)
      ? []
      : [
          {
            change: `variant ${JSON.stringify(modelDisplayName(origin))} changes discriminator value from ${JSON.stringify(String(variantBefore.value))} to ${JSON.stringify(String(variantAfter.value))}`,
            consequence: `its documents keep discriminator value ${JSON.stringify(String(variantBefore.value))}.`,
          },
        ];
  const fieldLabel = (field: string) =>
    `field "${fieldStatementText(input.contract, { ...destination, field })}"`;
  const fields = fieldChanges(
    (field) =>
      Object.hasOwn(after.fields, field)
        ? fieldLabel(field)
        : `field "${fieldStatementText(input.fromContract, { ...origin, field })}"`,
    before,
    after,
    (field) => originFieldOf({ ...destination, field }, input.fieldRenames),
    (field) => destinationFieldOf({ ...origin, field }, input.fieldRenames),
  );
  const nested = Object.entries(after.fields).flatMap(([field, definition]) => {
    const origin = originFieldOf({ ...destination, field }, input.fieldRenames);
    const previous = Object.hasOwn(before.fields, origin) ? before.fields[origin] : undefined;
    if (previous === undefined) return [];
    return [
      ...removedEnumValues(input, fieldLabel(field), previous, definition),
      ...valueObjectChanges(input, previous, definition),
    ];
  });
  return [...variant, ...fields, ...nested];
}

/** What changes for the fields of the value object a field holds in both contracts. */
function valueObjectChanges(
  input: ModelMatchInput,
  before: AnyField,
  after: AnyField,
): readonly KeptDocuments[] {
  if (after.type.kind !== 'valueObject' || before.type.kind !== 'valueObject') return [];
  if (after.type.entityName !== before.type.entityName) return [];
  const objectBefore = valueObjectAt(input.fromContract.storage, before.type);
  const objectAfter = valueObjectAt(input.contract.storage, after.type);
  if (objectBefore === undefined || objectAfter === undefined) return [];
  const name = after.type.entityName;
  return fieldChanges(
    (field) => `value object field "${name}.${field}"`,
    objectBefore,
    objectAfter,
    (field) => field,
    (field) => field,
  );
}

/**
 * The warnings for the changes to models stored in a time-series collection whose control policy is `managed`. The plan rewrites documents only to fit a validator, and such a collection has none, so it rewrites none of them: a new or newly required field, a removed field, a type change, a removed enum value, a value object's field, a removed variant and a variant's new discriminator value. Each warning names the change and what the documents written before keep.
 */
export function timeSeriesDocumentsNotRewrittenWarnings(
  input: ModelMatchInput,
): readonly MigrationPlannerConflict[] {
  const seen = new Set<string>();
  return modelCoordinates(input.fromContract).flatMap((origin) => {
    if (embeddedModelReason(input.fromContract, origin) !== undefined) return [];
    const originCollection = collectionOfModel(input.fromContract.domain, origin);
    if (originCollection === undefined) return [];
    const collection = input.collectionAfterRenames(originCollection);
    if (!managedTimeSeriesCollection(input.contract, collection)) return [];
    const destination = destinationModelOf(origin, input);
    const variant = selectedVariantOf(input.fromContract.domain, origin);
    const changes =
      destination === undefined
        ? variant === undefined
          ? []
          : [
              {
                change: `variant ${JSON.stringify(modelDisplayName(origin))} is removed`,
                consequence: `its documents keep discriminator value ${JSON.stringify(String(variant.value))}.`,
              },
            ]
        : keptModelChanges(input, origin, destination);
    return changes.flatMap(({ change, consequence }) => {
      const summary = `documents not rewritten: ${change} — collection ${JSON.stringify(collection)} is a time-series collection`;
      if (seen.has(summary)) return [];
      seen.add(summary);
      return [
        {
          kind: 'timeSeriesDocumentsNotRewritten',
          summary,
          why: `${TIME_SERIES_UPDATES}, and the collection has no validator for them to fit, so the plan leaves the documents written before as they are: ${consequence}`,
          meta: { collection },
        },
      ];
    });
  });
}
