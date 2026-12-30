import type { NonExhaustive } from '@internal/utils/types';
import { canonicalize } from './canonicalize';
import { plainValueOf, type StoredDocument, type TypedStoredValue } from './stored-document';
import { DOCUMENT_ID, unaddressableKeyReason } from './stored-names';
import {
  type ParsedValidator,
  propertyBsonTypesOf,
  type ValidatorDocumentShape,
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
 * - `unaddressableName`: the validator allows no fields but those it names, and MongoDB cannot check a field of this name, for the reason `unaddressableKeyReason` gives, so no value would fit.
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
  | (ProblemPlace & { readonly kind: 'unaddressableName' }),
  'kind'
>;

/** A place in the document that was not read deep enough to check. */
interface UnreadPlace {
  readonly kind: 'unread';
  readonly path: readonly string[];
}

/** A value that several branches of a `oneOf` accept, which MongoDB refuses though no branch gives a reason. */
interface AmbiguousValue {
  readonly kind: 'ambiguous';
}

type Finding = DocumentProblem | UnreadPlace | AmbiguousValue;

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

function describesFields(schema: Readonly<Record<string, unknown>>): boolean {
  return ['properties', 'required', 'additionalProperties'].some((keyword) =>
    Object.hasOwn(schema, keyword),
  );
}

function valueFindings(
  stored: TypedStoredValue,
  schema: unknown,
  place: ProblemPlace,
): readonly Finding[] {
  if (!isRecord(schema)) return [];
  const allowed = allowedTypesOf(schema);
  if (allowed.length > 0 && !allowed.includes(stored.type)) {
    return [{ ...place, kind: 'type', type: stored.type, allowed }];
  }
  const listed = schema['enum'];
  if (Array.isArray(listed)) {
    const value = plainValueOf(stored);
    if (!listed.some((member) => canonicalize(member) === canonicalize(value))) {
      return [{ ...place, kind: 'value', value }];
    }
  }
  const { path } = place;
  const unread: UnreadPlace = { kind: 'unread', path };
  const inFields = (): readonly Finding[] => {
    if (stored.type !== 'object' || !describesFields(schema)) return [];
    return stored.fields === undefined
      ? [unread]
      : fieldFindings(stored.fields, fieldsShapeOf(schema), path);
  };
  const inElements = (): readonly Finding[] => {
    const { items } = schema;
    if (stored.type !== 'array' || !isRecord(items) || Object.keys(items).length === 0) return [];
    return stored.elements === undefined
      ? [unread]
      : stored.elements.flatMap((element) =>
          valueFindings(element, items, { path, inElement: true }),
        );
  };
  const branches = branchesOf(schema);
  const ofBranches = branches
    .filter((branch) => {
      const types = allowedTypesOf(branch);
      return types.length === 0 || types.includes(stored.type);
    })
    .map((branch) => valueFindings(stored, branch, place))
    .sort((a, b) => Number(a.some(isProblem)) - Number(b.some(isProblem)) || a.length - b.length);
  if (branches.length > 0 && ofBranches.length === 0) {
    const ofAnyBranch = [...new Set(branches.flatMap(allowedTypesOf))];
    return [{ ...place, kind: 'type', type: stored.type, allowed: ofAnyBranch }];
  }
  const [nearest = []] = ofBranches;
  const accepting = ofBranches.filter((findings) => !findings.some(isProblem));
  const ambiguous: readonly Finding[] =
    Object.hasOwn(schema, 'oneOf') && accepting.length > 1
      ? [...accepting.flat(), { kind: 'ambiguous' }]
      : [];
  return [...inFields(), ...inElements(), ...nearest, ...ambiguous];
}

function fieldFindings(
  fields: StoredDocument,
  shape: FieldsShape,
  parents: readonly string[],
): readonly Finding[] {
  const at = (name: string): ProblemPlace => ({ path: [...parents, name], inElement: false });
  const isAddressable = (name: string) =>
    name === DOCUMENT_ID || unaddressableKeyReason(name) === undefined;
  const addressable = [...fields].filter(([name]) => isAddressable(name));
  return [
    ...(shape.closed
      ? [...fields.keys()]
          .filter((name) => !isAddressable(name))
          .map((name) => ({ ...at(name), kind: 'unaddressableName' as const }))
      : []),
    ...shape.required
      .filter((name) => !fields.has(name))
      .map((name) => ({ ...at(name), kind: 'missing' as const })),
    ...addressable.flatMap(([name, stored]) =>
      valueFindings(stored, propertyOf(shape.properties, name), at(name)),
    ),
    ...(shape.closed
      ? addressable
          .filter(([name]) => !Object.hasOwn(shape.properties, name))
          .map(([name]) => ({ ...at(name), kind: 'undeclared' as const }))
      : []),
  ];
}

function withoutRepeats<Found extends Finding>(findings: readonly Found[]): readonly Found[] {
  return [...new Map(findings.map((finding) => [canonicalize(finding), finding])).values()];
}

function isUnread(finding: Finding): finding is UnreadPlace {
  return finding.kind === 'unread';
}

function isProblem(finding: Finding): finding is DocumentProblem {
  return !isUnread(finding) && finding.kind !== 'ambiguous';
}

function declaredCount(document: StoredDocument, shape: ValidatorDocumentShape): number {
  return [...document.keys()].filter((name) => Object.hasOwn(shape.properties, name)).length;
}

/**
 * How a document compares with a validator:
 *
 * - `fits`: it is a document of kind `shape`, or the collection has no validator, and then `shape` is `undefined`.
 * - `misfits`: it is no document of any kind, for the reasons each entry gives. There are several entries when the document is equally near to several kinds, since it does not say which it is.
 * - `undecided`: no reason was found against its being of kind `shape`, but not everything was compared: the document was not read deep enough at the paths in `unread`, or, when there are none, the validator says something its shapes do not hold or accepts the document in several branches of a `oneOf`, of which only one may. `shape` is `undefined` when it has no shapes at all.
 */
export type DocumentFit = NonExhaustive<
  | { readonly kind: 'fits'; readonly shape: ValidatorDocumentShape | undefined }
  | { readonly kind: 'misfits'; readonly misfits: readonly DocumentMisfit[] }
  | {
      readonly kind: 'undecided';
      readonly shape: ValidatorDocumentShape | undefined;
      readonly unread: readonly (readonly string[])[];
    },
  'kind',
  'kind'
>;

/**
 * Compares `document` with a collection's validator and says why it does not fit.
 *
 * A document that some kind accepts fits, whatever its discriminator value. For any other, the reasons depend on the kind of document it is meant to be. That is the variant whose discriminator value it holds, or else the kind that names most of its fields and then has the fewest problems. The kind is one of `validator.documentShapes`; `modelsOfShapes` names its root model.
 */
export function documentFitOf(document: StoredDocument, validator: ParsedValidator): DocumentFit {
  const { documentShapes, complete } = validator;
  if (documentShapes.length === 0) {
    return complete
      ? { kind: 'fits', shape: undefined }
      : { kind: 'undecided', shape: undefined, unread: [] };
  }
  const isSelected = ({ discriminator }: ValidatorDocumentShape) => {
    const stored = discriminator === undefined ? undefined : document.get(discriminator.field);
    return (
      stored !== undefined &&
      canonicalize(plainValueOf(stored)) === canonicalize(discriminator?.value)
    );
  };
  const kinds = documentShapes.map((shape) => {
    const findings = withoutRepeats(fieldFindings(document, shape, []));
    return {
      shape,
      problems: findings.filter(isProblem),
      unread: findings.filter(isUnread).map(({ path }) => path),
      ambiguous: findings.some(({ kind }) => kind === 'ambiguous'),
      declared: declaredCount(document, shape),
    };
  });
  const withoutProblem = kinds.filter(({ problems }) => problems.length === 0);
  const decided = withoutProblem.find(
    ({ shape, unread, ambiguous }) =>
      unread.length === 0 &&
      !ambiguous &&
      withoutProblem.every((other) => other.shape === shape || other.shape.root !== shape.root),
  );
  const fitting = decided ?? withoutProblem[0];
  if (fitting !== undefined) {
    const { shape, unread } = fitting;
    return complete && decided !== undefined
      ? { kind: 'fits', shape }
      : { kind: 'undecided', shape, unread };
  }
  const selected = kinds.filter(({ shape }) => isSelected(shape));
  const candidates = selected.length > 0 ? selected : kinds;
  const declared = Math.max(...candidates.map((candidate) => candidate.declared));
  const naming = candidates.filter((candidate) => candidate.declared === declared);
  const fewest = Math.min(...naming.map(({ problems }) => problems.length));
  const nearest = new Map<string, DocumentMisfit>();
  for (const { shape, problems } of naming) {
    const text = canonicalize(problems);
    if (problems.length === fewest && !nearest.has(text)) nearest.set(text, { shape, problems });
  }
  return { kind: 'misfits', misfits: [...nearest.values()] };
}
