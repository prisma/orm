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
} from '@internal/framework-components/control';
import { collectionOfModel } from '@internal/mongo-contract';
import { rewritesToFitValidator } from './mongo-control-policy';
import { modelCoordinates } from './mongo-model-coordinates';
import {
  embeddedModelReason,
  type ModelMatchInput,
  modelAt,
  originFieldOf,
  originModelOf,
} from './mongo-statement-planning';
import { collectionsHolding, type ValueObjectRef } from './mongo-stored-places';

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
    if (inCollectionWithoutValidator(input.contract, model)) return [];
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
      if (heldOnlyWithoutValidator(input.contract, coordinate)) return [];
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

/** Whether the collection of `model` gets no validator, so a warning's advice about a validator change does not apply. */
function inCollectionWithoutValidator(
  contract: ModelMatchInput['contract'],
  model: ModelCoordinate,
): boolean {
  const collection = collectionOfModel(contract.domain, model);
  return collection !== undefined && !rewritesToFitValidator(contract, collection);
}

/** Whether every collection whose documents hold objects of `valueObject` gets no validator, so a warning's advice about a validator change does not apply. */
function heldOnlyWithoutValidator(
  contract: ModelMatchInput['contract'],
  valueObject: ValueObjectRef,
): boolean {
  const collections = collectionsHolding(contract, { kind: 'valueObject', valueObject });
  return (
    collections.length > 0 &&
    collections.every((collection) => !rewritesToFitValidator(contract, collection))
  );
}
