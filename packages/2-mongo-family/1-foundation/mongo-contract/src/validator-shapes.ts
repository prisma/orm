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

/** Each kind of document a collection validator's `$jsonSchema` describes. */
export function validatorDocumentShapesOf(jsonSchema: unknown): readonly ValidatorDocumentShape[] {
  return validatorRootShapesOf(jsonSchema).flatMap(documentShapesOfRoot);
}

/** What a collection validator describes, read once. Functions that compare validators or documents take it whole, and name the shapes in their results by these objects. */
export interface ValidatorShapes {
  /** The shape of each root model. */
  readonly rootShapes: readonly ValidatorRootShape[];
  /** The shape of each kind of document: a root model without variants, or a variant. */
  readonly documentShapes: readonly ValidatorDocumentShape[];
  /** Whether the shapes hold everything the validator says, which is so for every validator Prisma derives. */
  readonly complete: boolean;
}

/** Whether a schema uses only the keywords the shapes hold. */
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

/** Reads a collection validator's `$jsonSchema`. `undefined`, for a collection without one, gives no shapes. */
export function validatorShapesOf(jsonSchema: unknown): ValidatorShapes {
  const rootShapes = validatorRootShapesOf(jsonSchema);
  const readsBesideBranches =
    isRecord(jsonSchema) && Array.isArray(jsonSchema['anyOf'])
      ? !['properties', 'required', 'additionalProperties'].some((keyword) =>
          Object.hasOwn(jsonSchema, keyword),
        )
      : true;
  return {
    rootShapes,
    documentShapes: rootShapes.flatMap(documentShapesOfRoot),
    complete: readsBesideBranches && usesKnownKeywords(jsonSchema),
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
