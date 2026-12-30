import { canonicalize } from './canonicalize';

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
function rootShapesOf(jsonSchema: unknown): readonly ValidatorRootShape[] {
  if (!isRecord(jsonSchema)) return [];
  const roots = Array.isArray(jsonSchema['anyOf']) ? records(jsonSchema['anyOf']) : [jsonSchema];
  return roots.map((root) => ({
    ...shapeOf(root),
    variants: records(root['oneOf']).map(shapeOf),
  }));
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

/** One kind of document a collection validator describes: a root model with no variants, or a variant with its root's required fields and properties. */
export interface ValidatorDocumentShape extends ValidatorShape {
  readonly root: ValidatorRootShape;
  /** `undefined` for a root model with no variants, and for a variant branch that selects no value. */
  readonly discriminator: ValidatorDiscriminator | undefined;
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

function documentShapesOfRoot(root: ValidatorRootShape): readonly ValidatorDocumentShape[] {
  const { properties, required, closed, variants } = root;
  if (variants.length === 0) {
    return [{ root, discriminator: undefined, required, properties, closed }];
  }
  return variants.map((variant) => ({
    root,
    discriminator: discriminatorOf(variant.properties),
    required: [...new Set([...required, ...variant.required])],
    properties: { ...properties, ...variant.properties },
    closed: closed || variant.closed,
  }));
}

/** What a collection validator describes, as `parseValidator` reads it. Functions that compare validators or documents take it whole, and name the shapes in their results by these objects. */
export interface ParsedValidator {
  /** The shape of each root model. */
  readonly rootShapes: readonly ValidatorRootShape[];
  /** The shape of each kind of document: a root model without variants, or a variant. */
  readonly documentShapes: readonly ValidatorDocumentShape[];
  /** Whether the shapes hold everything the validator says, which is so for every validator Prisma derives, and without one. */
  readonly complete: boolean;
}

/** Whether a property's schema uses only the keywords `documentFitOf` reads. */
function usesKnownKeywords(schema: unknown): boolean {
  if (!isRecord(schema) || (Object.hasOwn(schema, 'oneOf') && Object.hasOwn(schema, 'anyOf'))) {
    return false;
  }
  return Object.entries(schema).every(([keyword, value]) => {
    switch (keyword) {
      case 'bsonType':
      case 'enum':
      case 'required':
      case 'title':
      case 'description':
        return true;
      case 'additionalProperties':
        return typeof value === 'boolean';
      case 'properties':
        return isRecord(value) && Object.values(value).every(usesKnownKeywords);
      case 'items':
        return usesKnownKeywords(value);
      case 'oneOf':
      case 'anyOf':
        return Array.isArray(value) && value.every(usesKnownKeywords);
      default:
        return false;
    }
  });
}

/** Whether a schema of a whole document has only rules a shape holds, besides the branches under `branches`. */
function isHeldByShape(
  schema: unknown,
  branches?: 'oneOf' | 'anyOf',
): schema is Record<string, unknown> {
  return (
    isRecord(schema) &&
    Object.entries(schema).every(([keyword, value]) => {
      switch (keyword) {
        case 'bsonType':
          return [value].flat().includes('object');
        case 'required':
        case 'title':
        case 'description':
          return true;
        case 'additionalProperties':
          return typeof value === 'boolean';
        case 'properties':
          return isRecord(value) && Object.values(value).every(usesKnownKeywords);
        default:
          return keyword === branches && Array.isArray(value);
      }
    })
  );
}

/** Whether a variant's document shape, which joins the root's rules with the variant's, says the same as both. */
function joinsWithoutLoss(root: ValidatorShape, variant: ValidatorShape): boolean {
  const declares = (shape: ValidatorShape, other: ValidatorShape) =>
    Object.keys(other.properties).every((name) => Object.hasOwn(shape.properties, name));
  const discriminator = discriminatorOf(variant.properties);
  /** The variant's value replaces the root's schema of the discriminator, so the root has to allow it. */
  const allowsValue = (schema: unknown) => {
    const listed = isRecord(schema) ? schema['enum'] : undefined;
    const value = canonicalize(discriminator?.value);
    return !Array.isArray(listed) || listed.some((member) => canonicalize(member) === value);
  };
  return (
    (!root.closed || declares(root, variant)) &&
    (!variant.closed || declares(variant, root)) &&
    Object.entries(variant.properties).every(
      ([name, schema]) =>
        (name === discriminator?.field && allowsValue(root.properties[name])) ||
        !Object.hasOwn(root.properties, name) ||
        canonicalize(root.properties[name]) === canonicalize(schema),
    )
  );
}

function isRootHeldByShapes(schema: unknown): boolean {
  if (!isHeldByShape(schema, 'oneOf')) return false;
  const root = shapeOf(schema);
  const { oneOf = [] } = schema;
  return (
    Array.isArray(oneOf) &&
    oneOf.every((variant) => isHeldByShape(variant) && joinsWithoutLoss(root, shapeOf(variant)))
  );
}

/** Reads a collection validator's `$jsonSchema`. `undefined` stands for a collection without a validator, which accepts every document and has no shapes. */
export function parseValidator(jsonSchema: unknown): ParsedValidator {
  if (jsonSchema === undefined) return { rootShapes: [], documentShapes: [], complete: true };
  const rootShapes = rootShapesOf(jsonSchema);
  const branches = isRecord(jsonSchema) ? jsonSchema['anyOf'] : undefined;
  const complete = Array.isArray(branches)
    ? isHeldByShape(jsonSchema, 'anyOf') &&
      !['properties', 'required', 'additionalProperties'].some((keyword) =>
        Object.hasOwn(jsonSchema, keyword),
      ) &&
      branches.every(isRootHeldByShapes)
    : isRootHeldByShapes(jsonSchema);
  return {
    rootShapes,
    documentShapes: rootShapes.flatMap(documentShapesOfRoot),
    complete,
  };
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
