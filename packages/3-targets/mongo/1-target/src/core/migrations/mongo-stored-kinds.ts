import type { ContractModel } from '@internal/contract/types';
import type { ModelCoordinate } from '@internal/framework-components/control';
import {
  canonicalize,
  collectionRootModelsOf,
  type MongoContract,
  type MongoModelStorage,
  modelsOfShapes,
  mongoModelsOf,
  pairValidators,
  parseValidator,
  propertyBsonTypesOf,
  type SelectedVariant,
  selectedVariantOf,
  type ValidatorDocumentShape,
  type ValidatorPairing,
  type ValidatorRootShape,
} from '@internal/mongo-contract';
import type { MongoSchemaIR } from '@internal/mongo-schema-ir';
import type { JsonPathStep } from './stored-key-path';

type ModelsByName = Readonly<Record<string, ContractModel<MongoModelStorage>>>;

/** The models of every namespace of a contract, by name. */
export function modelsByName(contract: Pick<MongoContract, 'domain'>): ModelsByName {
  return Object.assign(
    {},
    ...Object.keys(contract.domain.namespaces).map((id) => mongoModelsOf(contract.domain, id)),
  );
}

/** What a kind of document says of a field: that its documents have it, may have it, or do not. */
export type FieldInKind = 'required' | 'optional' | 'absent';

/**
 * What a plan does with a required field of the new contract in the documents already stored:
 *
 * - `nothing`: they have it, or were allowed to leave it out before, or there are none.
 * - `fill`: every document the fill would write into is known to be of the field's model, and lacks it.
 * - `leaveRemovedKind`: a fill would also write into documents of a removed variant.
 * - `leaveUncertain`: some may lack it, and nothing says for certain which documents are of the field's model.
 */
export type RequiredFieldPlan = 'nothing' | 'fill' | 'leaveRemovedKind' | 'leaveUncertain';

/**
 * The kinds of document a collection stores, as its old validator describes them, for a plan with no origin contract. Every planner asks here what it may do to them, so that one rule holds for all: a rewrite is planned only when every document it reaches is known to be of the kind it is meant for. ADR 324, "Two validators without an origin contract", states the rule.
 */
export interface StoredKinds {
  /** What to do with a field that `model` requires; `fieldIn` says what a kind of document says of it. */
  requiredField(
    model: ModelCoordinate,
    fieldIn: (kind: ValidatorDocumentShape) => FieldInKind,
  ): RequiredFieldPlan;
  /** Whether the values of a stored field, or of keys inside it, may be offered for removal when the new validator no longer has them. */
  mayRemoveFrom(field: string): boolean;
  /** Whether documents of a removed variant may have the field, so that a rewrite of it has to select the variants that stay. */
  isInRemovedKind(field: string): boolean;
  /** Whether the values of a field may be cast: with several old root models nothing says whose documents a cast reaches. */
  readonly mayCast: boolean;
  readonly pairing: ValidatorPairing;
}

export function fieldInKind(field: string): (kind: ValidatorDocumentShape) => FieldInKind {
  return ({ properties, required }) => {
    if (!Object.hasOwn(properties, field)) return 'absent';
    return required.includes(field) ? 'required' : 'optional';
  };
}

/** What a kind of document says of the key at `place`: a kind that has no object there says nothing that a new key would change. */
export function keyInKind(
  place: { readonly field: string; readonly steps: readonly JsonPathStep[] },
  key: string,
) {
  return ({ properties, closed }: ValidatorDocumentShape): FieldInKind => {
    if (!closed && !Object.hasOwn(properties, place.field)) return 'absent';
    let objects = withBranches(
      Object.hasOwn(properties, place.field) ? properties[place.field] : undefined,
    );
    for (const step of place.steps) {
      if (objects.some(saysNothingInside)) return 'absent';
      const inside = objects.flatMap((schema) =>
        step.kind === 'wildcard'
          ? partsOf(schema, 'items')
          : partsOf(partsOf(schema, 'properties')[0], step.name),
      );
      const mayBeInside =
        step.kind === 'member' && objects.some((schema) => canHold(schema, [step.name]));
      if (inside.length === 0 && mayBeInside) return 'absent';
      objects = inside;
    }
    if (objects.some(saysNothingInside)) return 'absent';
    const described = objects.filter((schema) => partsOf(schema, 'properties').length > 0);
    if (described.every((schema) => partsOf(partsOf(schema, 'properties')[0], key).length > 0)) {
      return described.every((schema) =>
        [Reflect.get(Object(schema), 'required')].flat().includes(key),
      )
        ? 'required'
        : 'optional';
    }
    return 'absent';
  };
}

/** Whether a schema allows an object or a list and says nothing of what is inside, as that of a `Json` field does. Its documents may have any key there, or lack it. */
function saysNothingInside(schema: unknown): boolean {
  if (!isRecord(schema)) return false;
  if (
    ['properties', 'items', 'oneOf', 'anyOf', 'enum'].some((keyword) =>
      Object.hasOwn(schema, keyword),
    )
  ) {
    return false;
  }
  const types = propertyBsonTypesOf(schema);
  return types.length === 0 || types.includes('object') || types.includes('array');
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether a value that fits `schema` can have a field at `path`. */
export function canHold(schema: unknown, path: readonly string[]): boolean {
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

/** A schema with the branches it allows instead, such as `null` beside an object. */
function withBranches(schema: unknown): readonly unknown[] {
  if (typeof schema !== 'object' || schema === null) return [];
  const branches = ['oneOf', 'anyOf'].flatMap((keyword): readonly unknown[] => {
    const value: unknown = Reflect.get(schema, keyword);
    return Array.isArray(value) ? value : [];
  });
  return [schema, ...branches.flatMap(withBranches)];
}

function partsOf(schema: unknown, name: string): readonly unknown[] {
  return typeof schema === 'object' && schema !== null && Object.hasOwn(schema, name)
    ? withBranches(Reflect.get(schema, name))
    : [];
}

/** Whether a document of `kind` can hold the discriminator value that selects `variant`. */
function canBeSelected(
  { discriminator, properties, closed }: ValidatorDocumentShape,
  variant: SelectedVariant,
): boolean {
  return discriminator?.field === variant.field
    ? canonicalize(discriminator.value) === canonicalize(variant.value)
    : !closed || Object.hasOwn(properties, variant.field);
}

function hasValue({ discriminator }: ValidatorDocumentShape, variant: SelectedVariant): boolean {
  return (
    discriminator !== undefined && canonicalize(discriminator.value) === canonicalize(variant.value)
  );
}

/** `undefined` when the collection has no validator yet: then nothing says what its documents hold. */
export function storedKindsOf(
  input: {
    readonly contract: MongoContract;
    readonly schema: MongoSchemaIR;
    readonly destination: MongoSchemaIR;
  },
  collection: string,
): StoredKinds | undefined {
  const { contract } = input;
  const validatorBefore = input.schema.collection(collection)?.validator;
  if (validatorBefore === undefined) return undefined;
  const validatorAfter = input.destination.collection(collection)?.validator;
  const before = parseValidator(validatorBefore.jsonSchema);
  const after = parseValidator(validatorAfter?.jsonSchema);
  const pairing = pairValidators(before, after);
  const kindsOf = (root: ValidatorRootShape) =>
    before.documentShapes.filter((kind) => kind.root === root);

  /** The old shape known to be root model `name`'s, or else each that may be: none for a model that is plainly new. */
  const oldRootsOf = (
    name: string,
    models: ModelsByName,
  ): { readonly known: boolean; readonly roots: readonly ValidatorRootShape[] } => {
    if (validatorAfter === undefined) {
      const rootModels =
        new Map(Object.entries(collectionRootModelsOf(models))).get(collection) ?? [];
      return {
        known: before.rootShapes.length === 1 && rootModels.length === 1,
        roots: before.rootShapes,
      };
    }
    const names = modelsOfShapes(after, models, collection);
    const counterpartOf = (root: ValidatorRootShape) =>
      pairing.rootShapes.find((pair) => pair.after === root)?.before;
    const named = after.rootShapes.find((root) => names.get(root) === name);
    const known = named === undefined ? undefined : counterpartOf(named);
    if (known !== undefined) return { known: true, roots: [known] };
    const possible =
      named === undefined ? after.rootShapes.filter((root) => !names.has(root)) : [named];
    const counterparts = possible.map(counterpartOf);
    return {
      known: false,
      roots: before.rootShapes.filter(
        (root) =>
          counterparts.includes(root) ||
          (counterparts.includes(undefined) &&
            !pairing.rootShapes.some((pair) => pair.before === root)),
      ),
    };
  };

  /** The variants a root model had and has no more; one that has no variants any more keeps all its documents. */
  const removedKindsOf = (
    name: string,
    models: ModelsByName,
  ): readonly ValidatorDocumentShape[] => {
    if (validatorAfter !== undefined) return pairing.unpairedBefore;
    const values = Object.keys(models[name]?.variants ?? {});
    return values.length === 0
      ? []
      : before.documentShapes.filter(
          ({ discriminator }) =>
            discriminator !== undefined && !values.includes(String(discriminator.value)),
        );
  };

  const requiredField: StoredKinds['requiredField'] = (model, fieldIn) => {
    const models = modelsByName(contract);
    const name = models[model.model]?.base?.model ?? model.model;
    const variant = selectedVariantOf(contract.domain, model);
    const { known, roots } = oldRootsOf(name, models);
    const isOwn = (kind: ValidatorDocumentShape) =>
      variant === undefined || hasValue(kind, variant) || canBeSelected(kind, variant);
    const own = roots.flatMap(kindsOf).filter(isOwn);
    const lacks = (kind: ValidatorDocumentShape) => fieldIn(kind) === 'absent';
    if (!known) return own.some(lacks) ? 'leaveUncertain' : 'nothing';

    const removed = removedKindsOf(name, models);
    const staying = own.filter((kind) => !removed.includes(kind));
    const reached = before.documentShapes.filter(
      (kind) => variant === undefined || canBeSelected(kind, variant),
    );
    const wouldChange = reached.filter((kind) => fieldIn(kind) !== 'required');
    if (staying.length > 0 && !staying.some(lacks)) return 'nothing';
    if (variant === undefined && before.rootShapes.length > 1) return 'leaveUncertain';
    const others = wouldChange.filter((kind) => !staying.includes(kind));
    if (others.some((kind) => !removed.includes(kind))) return 'leaveUncertain';
    if (others.length > 0) return 'leaveRemovedKind';
    const isExact =
      wouldChange.every(lacks) && staying.filter(lacks).every((kind) => reached.includes(kind));
    return isExact ? 'fill' : 'leaveUncertain';
  };

  const isInRemovedKind = (field: string) =>
    pairing.unpairedBefore.some(
      ({ properties, closed }) => !closed || Object.hasOwn(properties, field),
    );

  return {
    requiredField,
    isInRemovedKind,
    mayRemoveFrom: (field) =>
      before.rootShapes.length === 1 && after.rootShapes.length === 1 && !isInRemovedKind(field),
    mayCast: before.rootShapes.length === 1,
    pairing,
  };
}
