import type { NonExhaustive } from '@internal/utils/types';
import type { MongoAcceptedValues } from './mongo-data-type';

/** One object shape a collection validator describes: a root model's fields, or a variant's. */
export interface ValidatorShape {
  readonly properties: Readonly<Record<string, unknown>>;
  readonly required: readonly string[];
  /** Whether the shape allows no field but its properties (`additionalProperties: false`). */
  readonly closed: boolean;
}

/** A root model's shape in a collection validator, with one shape per variant. */
export interface ValidatorRootShape extends ValidatorShape {
  readonly variants: readonly ValidatorShape[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function records(value: unknown): readonly Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function shapeOf(schema: Record<string, unknown>): ValidatorShape {
  const properties = schema['properties'];
  const required = schema['required'];
  return {
    properties: isRecord(properties) ? properties : {},
    required: Array.isArray(required)
      ? required.filter((name): name is string => typeof name === 'string')
      : [],
    closed: schema['additionalProperties'] === false,
  };
}

/**
 * The root model shapes a collection validator's `$jsonSchema` describes, as `deriveCollectionValidators` writes it: one per `anyOf` branch when the collection stores several root models, otherwise the schema itself, each with its variants' `oneOf` branches.
 */
export function validatorRootShapesOf(jsonSchema: unknown): readonly ValidatorRootShape[] {
  if (!isRecord(jsonSchema)) return [];
  const roots = Array.isArray(jsonSchema['anyOf']) ? records(jsonSchema['anyOf']) : [jsonSchema];
  return roots.map((root) => ({
    ...shapeOf(root),
    variants: records(root['oneOf']).map(shapeOf),
  }));
}

/** Every field name a collection validator declares, for a root model or for a variant. */
export function validatorFieldNamesOf(jsonSchema: unknown): ReadonlySet<string> {
  return new Set(
    validatorRootShapesOf(jsonSchema).flatMap((root) => [
      ...Object.keys(root.properties),
      ...root.variants.flatMap((variant) => Object.keys(variant.properties)),
    ]),
  );
}

/**
 * The discriminator a variant branch selects on: its one property whose schema is only
 * `{ enum: [value] }`, as the derived validator writes it. A field typed by a one-value enum also has
 * a `bsonType`.
 */
export interface ValidatorDiscriminator {
  readonly field: string;
  readonly value: unknown;
}

/**
 * One kind of document a collection validator describes: a root model with no variants, or a
 * variant with its root's required fields and properties. `key` names the same kind of document in
 * another validator of the collection: its `root`, and the variant's discriminator value, or its
 * position when it has none. `sameKindOfDocumentIn` also matches a variant with a shape whose key
 * differs; see there.
 */
export interface ValidatorDocumentShape {
  readonly key: string;
  /**
   * The root's position in `anyOf` and the number of roots. A validator names no root model, so
   * position is the root's only identity. `deriveCollectionValidators` writes roots in name order, and
   * a root model added or removed moves the others, so roots of validators with different numbers of
   * roots never match.
   */
  readonly root: string;
  readonly rootIndex: number;
  readonly discriminator: ValidatorDiscriminator | undefined;
  readonly required: readonly string[];
  readonly properties: Readonly<Record<string, unknown>>;
  readonly closed: boolean;
}

function discriminatorOf(
  properties: Readonly<Record<string, unknown>>,
): ValidatorDiscriminator | undefined {
  const named = Object.entries(properties).flatMap(([field, schema]) => {
    if (!isRecord(schema) || Object.keys(schema).length !== 1) return [];
    const values = schema['enum'];
    return Array.isArray(values) && values.length === 1 ? [{ field, value: values[0] }] : [];
  });
  const [only, ...others] = named;
  return others.length === 0 ? only : undefined;
}

/** Each kind of document a collection validator's `$jsonSchema` describes. */
export function validatorDocumentShapesOf(jsonSchema: unknown): readonly ValidatorDocumentShape[] {
  const roots = validatorRootShapesOf(jsonSchema);
  return roots.flatMap((root, rootIndex): ValidatorDocumentShape[] => {
    const rootKey = `${rootIndex}/${roots.length}`;
    if (root.variants.length === 0) {
      return [
        {
          key: rootKey,
          root: rootKey,
          rootIndex,
          discriminator: undefined,
          required: root.required,
          properties: root.properties,
          closed: root.closed,
        },
      ];
    }
    return root.variants.map((variant, variantIndex) => {
      const discriminator = discriminatorOf(variant.properties);
      return {
        key: `${rootKey}:${discriminator === undefined ? variantIndex : JSON.stringify([discriminator.field, discriminator.value])}`,
        root: rootKey,
        rootIndex,
        discriminator,
        required: [...new Set([...root.required, ...variant.required])],
        properties: { ...root.properties, ...variant.properties },
        closed: root.closed || variant.closed,
      };
    });
  });
}

/** A shape of another validator of the collection that describes the same kind of document, and which rule of `sameKindOfDocumentIn` found it. */
export interface SameKindOfDocument {
  readonly shape: ValidatorDocumentShape;
  readonly matchedBy: NonExhaustive<'key' | 'root' | 'discriminatorValue'>;
}

/**
 * The shape among `shapes`, from another validator of the collection, that describes the same kind
 * of document as `shape`: the one with the same key; for a variant, otherwise the root it comes
 * from when that root had no variants, or the variant of that root with the same discriminator
 * value when the discriminator field changes.
 */
export function sameKindOfDocumentIn(
  shapes: readonly ValidatorDocumentShape[],
  shape: ValidatorDocumentShape,
): SameKindOfDocument | undefined {
  const matched = (
    found: ValidatorDocumentShape | undefined,
    matchedBy: SameKindOfDocument['matchedBy'],
  ) => (found === undefined ? undefined : { shape: found, matchedBy });
  const sameKey = matched(
    shapes.find(({ key }) => key === shape.key),
    'key',
  );
  if (sameKey !== undefined || shape.discriminator === undefined) return sameKey;
  const value = JSON.stringify(shape.discriminator.value);
  return (
    matched(
      shapes.find(({ key }) => key === shape.root),
      'root',
    ) ??
    matched(
      shapes.find(
        ({ root, discriminator }) =>
          root === shape.root &&
          discriminator !== undefined &&
          JSON.stringify(discriminator.value) === value,
      ),
      'discriminatorValue',
    )
  );
}

const NUMBER_TYPES = ['int', 'long', 'double', 'decimal'];

/**
 * The BSON types a property schema's `bsonType` names, `number` read as every numeric type; none
 * when it names none.
 */
export function propertyBsonTypesOf(schema: unknown): readonly string[] {
  const bsonType = isRecord(schema) ? schema['bsonType'] : undefined;
  const names = Array.isArray(bsonType) ? bsonType : bsonType === undefined ? [] : [bsonType];
  return names
    .filter((name): name is string => typeof name === 'string')
    .flatMap((name) => (name === 'number' ? NUMBER_TYPES : [name]));
}

/** The values a property schema allows: the BSON types that Prisma writes, `null` among them, and what the schema accepts beside them. */
export interface PropertyValues {
  readonly written: readonly string[];
  readonly accepted: readonly MongoAcceptedValues[];
}

const KEYWORDS_BESIDE_ANY_OF: ReadonlySet<string> = new Set(['bsonType', 'anyOf', 'enum']);
const KEYWORDS_IN_BRANCH: ReadonlySet<string> = new Set([
  'bsonType',
  'minimum',
  'maximum',
  'multipleOf',
]);

function hasOnly(schema: Record<string, unknown>, keywords: ReadonlySet<string>): boolean {
  return Object.keys(schema).every((keyword) => keywords.has(keyword));
}

/** Whether `schema` is the form that Prisma derives for one object that may be `null`. */
function isObjectOrNull({ oneOf, ...others }: Record<string, unknown>): boolean {
  if (!Array.isArray(oneOf) || oneOf.length !== 2 || Object.keys(others).length > 0) return false;
  const [nothing, object] = records(oneOf);
  return (
    nothing?.['bsonType'] === 'null' &&
    hasOnly(nothing, new Set(['bsonType'])) &&
    object?.['bsonType'] === 'object'
  );
}

/**
 * The values that a property schema allows, as far as its BSON types say. An object that may be `null` has a `oneOf`, and any other `oneOf` gives `undefined`. In an `anyOf` that Prisma derived, the first branch names the BSON types that Prisma writes, and the `bsonType` beside it lists the types of all branches in their order. Any other `anyOf` gives `undefined`, because in one that somebody wrote by hand the first branch has no special meaning.
 */
export function propertyValuesOf(schema: unknown): PropertyValues | undefined {
  if (isRecord(schema) && Object.hasOwn(schema, 'oneOf')) {
    return isObjectOrNull(schema) ? { written: ['null', 'object'], accepted: [] } : undefined;
  }
  if (!isRecord(schema) || !Object.hasOwn(schema, 'anyOf')) {
    return { written: propertyBsonTypesOf(schema), accepted: [] };
  }
  const { bsonType: allTypes, anyOf } = schema;
  const branches = records(anyOf);
  const [written, ...others] = branches;
  if (
    written === undefined ||
    !Array.isArray(anyOf) ||
    anyOf.length !== branches.length ||
    JSON.stringify(allTypes) !== JSON.stringify(branches.flatMap(({ bsonType }) => bsonType)) ||
    others.some((branch) => propertyBsonTypesOf(branch).includes('null')) ||
    !hasOnly(schema, KEYWORDS_BESIDE_ANY_OF) ||
    !hasOnly(written, new Set(['bsonType'])) ||
    !others.every(
      (branch) =>
        hasOnly(branch, KEYWORDS_IN_BRANCH) &&
        (branch['multipleOf'] === undefined || branch['multipleOf'] === 1),
    )
  ) {
    return undefined;
  }
  return {
    written: propertyBsonTypesOf(written),
    accepted: others.flatMap((branch) => {
      const { minimum, maximum, multipleOf } = branch;
      return propertyBsonTypesOf(branch).map((bsonType) => ({
        bsonType,
        ...(typeof minimum === 'number' ? { minimum } : {}),
        ...(typeof maximum === 'number' ? { maximum } : {}),
        ...(multipleOf === 1 ? { whole: true as const } : {}),
      }));
    }),
  };
}
