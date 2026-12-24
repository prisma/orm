import type { NonExhaustive } from '@internal/utils/types';
import { canonicalize } from './canonicalize';
import type { StoredDocument, StoredValue } from './stored-document';
import { DOCUMENT_ID, unrewritableKeyReason } from './stored-names';
import {
  propertyBsonTypesOf,
  type ValidatorDocumentShape,
  validatorDocumentShapesOf,
} from './validator-shapes';

interface ProblemPlace {
  /** The stored name of the field, below those of the fields it is inside. */
  readonly path: readonly string[];
  /** Whether the problem is an element of the list stored at `path`. */
  readonly inElement: boolean;
}

/**
 * One reason a document does not fit a validator:
 *
 * - `missing`: a required field is absent.
 * - `type`: the value has a BSON type the validator does not allow; it allows `allowed`.
 * - `value`: the value is not one the validator lists.
 * - `undeclared`: the validator does not name the field and allows no others.
 * - `unreadableName`: MongoDB cannot check the field, for the reason `unrewritableKeyReason` gives for its name, so no value would fit.
 */
export type DocumentProblem = NonExhaustive<
  | (ProblemPlace & { readonly kind: 'missing' })
  | (ProblemPlace & {
      readonly kind: 'type';
      readonly type: string;
      readonly allowed: readonly string[];
    })
  | (ProblemPlace & { readonly kind: 'value'; readonly value: unknown })
  | (ProblemPlace & { readonly kind: 'undeclared' })
  | (ProblemPlace & { readonly kind: 'unreadableName' }),
  'kind'
>;

/** A kind of document a validator describes, and why a document is not one of that kind. */
export interface DocumentMisfit {
  readonly shape: ValidatorDocumentShape;
  readonly problems: readonly DocumentProblem[];
}

type FieldsShape = Pick<ValidatorDocumentShape, 'required' | 'properties' | 'closed'>;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function propertyOf(properties: Readonly<Record<string, unknown>>, name: string): unknown {
  return Object.hasOwn(properties, name) ? properties[name] : undefined;
}

function fieldsShapeOf(schema: Readonly<Record<string, unknown>>): FieldsShape {
  const { properties, required } = schema;
  return {
    properties: isRecord(properties) ? properties : {},
    required: Array.isArray(required) ? required.filter((name) => typeof name === 'string') : [],
    closed: schema['additionalProperties'] === false,
  };
}

function branchesOf(schema: unknown): readonly unknown[] {
  if (!isRecord(schema)) return [];
  const branches = schema['oneOf'] ?? schema['anyOf'];
  return Array.isArray(branches) ? branches : [];
}

/** The BSON types a property schema allows; none when it allows every type. */
function allowedTypesOf(schema: unknown): readonly string[] {
  const own = propertyBsonTypesOf(schema);
  if (own.length > 0) return own;
  const ofBranches = branchesOf(schema).map(allowedTypesOf);
  return ofBranches.some((types) => types.length === 0) ? [] : [...new Set(ofBranches.flat())];
}

function valueProblems(
  stored: StoredValue,
  schema: unknown,
  place: ProblemPlace,
): readonly DocumentProblem[] {
  if (!isRecord(schema)) return [];
  const allowed = allowedTypesOf(schema);
  if (allowed.length > 0 && !allowed.includes(stored.type)) {
    return [{ ...place, kind: 'type', type: stored.type, allowed }];
  }
  const listed = schema['enum'];
  if (Array.isArray(listed)) {
    const value = canonicalize(stored.value);
    if (!listed.some((member) => canonicalize(member) === value)) {
      return [{ ...place, kind: 'value', value: stored.value }];
    }
  }
  const { path } = place;
  const inFields =
    stored.fields === undefined ? [] : fieldProblems(stored.fields, fieldsShapeOf(schema), path);
  const inElements = (stored.elements ?? []).flatMap((element) =>
    valueProblems(element, schema['items'], { path, inElement: true }),
  );
  const [nearest = []] = branchesOf(schema)
    .filter((branch) => {
      const types = allowedTypesOf(branch);
      return types.length === 0 || types.includes(stored.type);
    })
    .map((branch) => valueProblems(stored, branch, place))
    .sort((a, b) => a.length - b.length);
  return [...inFields, ...inElements, ...nearest];
}

function fieldProblems(
  fields: StoredDocument,
  shape: FieldsShape,
  parents: readonly string[],
): readonly DocumentProblem[] {
  const at = (name: string): ProblemPlace => ({ path: [...parents, name], inElement: false });
  const isReadable = (name: string) =>
    name === DOCUMENT_ID || unrewritableKeyReason(name) === undefined;
  const names = [...fields.keys()];
  const readable = [...fields].filter(([name]) => isReadable(name));
  return [
    ...names
      .filter((name) => !isReadable(name))
      .map((name) => ({ ...at(name), kind: 'unreadableName' as const })),
    ...shape.required
      .filter((name) => !fields.has(name))
      .map((name) => ({ ...at(name), kind: 'missing' as const })),
    ...readable.flatMap(([name, stored]) =>
      valueProblems(stored, propertyOf(shape.properties, name), at(name)),
    ),
    ...(shape.closed
      ? readable
          .filter(([name]) => !Object.hasOwn(shape.properties, name))
          .map(([name]) => ({ ...at(name), kind: 'undeclared' as const }))
      : []),
  ];
}

function withoutRepeats(problems: readonly DocumentProblem[]): readonly DocumentProblem[] {
  return [...new Map(problems.map((problem) => [canonicalize(problem), problem])).values()];
}

function declaredCount(document: StoredDocument, shape: ValidatorDocumentShape): number {
  return [...document.keys()].filter((name) => Object.hasOwn(shape.properties, name)).length;
}

/**
 * Why `document` does not fit the validator with this `$jsonSchema`, or nothing when it finds no reason.
 *
 * The reasons depend on the kind of document it is meant to be. That is the variant whose discriminator value it holds, or else the kind that names most of its fields and then has the fewest problems. When several kinds are equally near, it returns one entry for each, since the document does not say which it is.
 *
 * It reads the keywords that `deriveCollectionValidators` writes, so whether a document fits is for the server to say.
 */
export function documentMisfitsOf(
  document: StoredDocument,
  jsonSchema: unknown,
): readonly DocumentMisfit[] {
  const shapes = validatorDocumentShapesOf(jsonSchema);
  const selected = shapes.filter(({ discriminator }) => {
    const stored = discriminator === undefined ? undefined : document.get(discriminator.field);
    return (
      stored !== undefined &&
      canonicalize(stored.value) === canonicalize(discriminator?.value)
    );
  });
  const candidates = (selected.length > 0 ? selected : shapes).map((shape) => ({
    shape,
    problems: withoutRepeats(fieldProblems(document, shape, [])),
    declared: declaredCount(document, shape),
  }));
  if (candidates.some(({ problems }) => problems.length === 0)) return [];
  const declared = Math.max(...candidates.map((candidate) => candidate.declared));
  const naming = candidates.filter((candidate) => candidate.declared === declared);
  const fewest = Math.min(...naming.map(({ problems }) => problems.length));
  const nearest = new Map<string, DocumentMisfit>();
  for (const { shape, problems } of naming) {
    const text = canonicalize(problems);
    if (problems.length === fewest && !nearest.has(text)) nearest.set(text, { shape, problems });
  }
  return [...nearest.values()];
}
