import type { TypeLookups } from '@internal/framework-components/codec';
import { bsonTypesOfCodec } from '@internal/mongo-contract/data-type';
import type {
  BuildRefusal,
  IndexKey,
  MissingValueCause,
  PartToMakeRequired,
} from './build-refusals';
import type { IndexNode, ModelNode } from './contract-definition';
import {
  type IndexPathPart,
  type IndexPathScope,
  isWildcardKey,
  resolveIndexPath,
} from './index-paths';

type UniquePathRefusal = Extract<BuildRefusal, { readonly kind: 'uniquePathMayLackValue' }>;

interface ResolvedKey {
  readonly path: string;
  readonly parts: readonly IndexPathPart[];
}

/** A part of a key that may have no value. */
interface MissingPart extends ResolvedKey {
  readonly position: number;
  readonly cause: MissingValueCause;
}

function resolvedKeysOf(index: IndexNode, modelName: string, scope: IndexPathScope): ResolvedKey[] {
  return Object.keys(index.fields).flatMap((path) => {
    const resolved = isWildcardKey(path) ? undefined : resolveIndexPath(path, modelName, scope);
    return resolved?.ok ? [{ path, parts: resolved.value }] : [];
  });
}

/** Whether the key leads into an embedded document, or names an embedded model. */
function isNested({ parts }: ResolvedKey): boolean {
  return parts.length > 1 || parts[0]?.type === undefined;
}

function causeOf(part: IndexPathPart): MissingValueCause | undefined {
  if (part.many !== false) return 'list';
  if (part.type === undefined) return 'embeddedModel';
  return part.nullable ? 'optional' : undefined;
}

function missingPartsOf(key: ResolvedKey, from = 0): readonly MissingPart[] {
  return key.parts.flatMap((part, position) => {
    const cause = position < from ? undefined : causeOf(part);
    return cause === undefined ? [] : [{ ...key, position, cause }];
  });
}

/** The parts that let one element of a list have a value while another has none: the list itself if its elements may be null, and each part after it that may have no value. */
function missingPartsInList(key: ResolvedKey): readonly MissingPart[] {
  const position = key.parts.findIndex(({ many }) => many !== false);
  const list = key.parts[position];
  if (list === undefined) return [];
  const below = missingPartsOf(key, position + 1);
  return list.many !== false && list.many.elementNullable
    ? [{ ...key, position, cause: 'nullableElements' }, ...below]
    : below;
}

function canBeMadeRequired({ cause }: MissingPart): boolean {
  return cause === 'optional' || cause === 'nullableElements';
}

function storedPathOf({ parts }: ResolvedKey): string {
  return parts.map(({ storedName }) => storedName).join('.');
}

function schemaPathOf({ parts, position }: MissingPart): string {
  return parts
    .slice(0, position + 1)
    .map(({ name }) => name)
    .join('.');
}

function partsToMakeRequired(parts: readonly MissingPart[]): readonly PartToMakeRequired[] {
  const required = parts.map((part) => ({
    path: schemaPathOf(part),
    elements: part.cause === 'nullableElements',
  }));
  return required.filter(
    ({ path, elements }, position) =>
      required.findIndex((other) => other.path === path && other.elements === elements) ===
      position,
  );
}

function isText({ parts }: ResolvedKey, lookups: TypeLookups): boolean {
  const type = parts.at(-1)?.type;
  if (type?.kind !== 'scalar') return false;
  const bsonTypes = bsonTypesOfCodec(type.codecId, lookups);
  return bsonTypes?.length === 1 && bsonTypes[0] === 'string';
}

/**
 * Refuses a unique index on a path that may have no value. An ordinary field without a value doesn't get an index refused, but the advice covers every key, because the filter it gives is kept as written. MongoDB indexes a document without a value as null, so the index would reject the second such document. An index with a filter or `sparse: true` is accepted as written, and so is one whose source says `nullsDistinct: false`.
 */
export function uniquePathRefusal(
  index: IndexNode,
  model: ModelNode,
  key: IndexKey,
  signature: string,
  input: { readonly scope: IndexPathScope; readonly lookups: TypeLookups },
): UniquePathRefusal | undefined {
  const { unique, sparse, partialFilterExpression } = index.options ?? {};
  if (unique !== true || index.nullsDistinct === false) return undefined;
  if (sparse === true || partialFilterExpression !== undefined) return undefined;
  const keys = resolvedKeysOf(index, model.modelName, input.scope);
  const lacking = keys.filter((resolved) => missingPartsOf(resolved).length > 0);
  const [first] = lacking.filter(isNested).flatMap((nested) => missingPartsOf(nested));
  if (first === undefined) return undefined;

  const storedPaths = lacking.map(storedPathOf);
  const refusal = (
    part: MissingPart,
    fix: Pick<UniquePathRefusal, 'makeRequired' | 'leaveOutWith'>,
  ): UniquePathRefusal => ({
    kind: 'uniquePathMayLackValue',
    key,
    path: part.path,
    storedPaths,
    partPath: schemaPathOf(part),
    cause: part.cause,
    ...fix,
    textFilter:
      fix.leaveOutWith === 'filter' && lacking.every((resolved) => isText(resolved, input.lookups))
        ? Object.fromEntries(storedPaths.map((path) => [path, { $gte: '' }]))
        : undefined,
    signature,
  });

  const inLists = keys.flatMap(missingPartsInList);
  const last = first.parts.at(-1);
  // A sparse index leaves out a document only if it has none of the keys, and it holds a stored null or an empty list. The index of a variant gets a filter, which MongoDB doesn't allow beside `sparse`.
  const sparseCanFit =
    model.base === undefined && Object.keys(index.fields).length === 1 && last?.many === false;
  if (sparseCanFit && last.nullable === false) {
    return refusal(first, { makeRequired: [], leaveOutWith: 'sparse' });
  }
  const lastInList = inLists.at(-1);
  if (sparseCanFit && last.type !== undefined && lastInList !== undefined) {
    return refusal(lastInList, {
      makeRequired: partsToMakeRequired([lastInList]),
      leaveOutWith: 'sparse',
    });
  }
  const permanent = inLists.find((part) => !canBeMadeRequired(part));
  if (permanent !== undefined) {
    return refusal(permanent, { makeRequired: [], leaveOutWith: undefined });
  }
  const [inList] = inLists;
  return inList === undefined
    ? refusal(first, { makeRequired: [], leaveOutWith: 'filter' })
    : refusal(inList, { makeRequired: partsToMakeRequired(inLists), leaveOutWith: 'filter' });
}
