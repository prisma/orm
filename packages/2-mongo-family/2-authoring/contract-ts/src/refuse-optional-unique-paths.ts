import type { NonExhaustive } from '@internal/utils/types';
import { indexSignature } from './build-collections';
import type { IndexKey } from './build-refusals';
import type { ContractDefinition, IndexNode } from './contract-definition';
import {
  type IndexPathPart,
  type IndexPathScope,
  indexPathScopeOf,
  isWildcardKey,
  resolveIndexPath,
} from './index-paths';

/** Why a part of a path may have no value: it is optional, it is a list, which may be empty, it is a list with nullable elements, or it is an embedded model, which a contract cannot say is required. */
export type ValuelessPart = NonExhaustive<
  'optional' | 'list' | 'nullableElements' | 'embeddedModel'
>;

/** A unique index on a path that may have no value in some documents. */
export interface OptionalUniquePathRefusal {
  readonly key: IndexKey;
  /** The path as the source wrote it. */
  readonly path: string;
  /** The path as MongoDB stores it, which is how a filter names it. */
  readonly storedPath: string;
  /** The path up to and including the part `cause` is about: the one no filter can help with, or else the first that may have no value. */
  readonly partPath: string;
  readonly cause: ValuelessPart;
  /** Whether a filter can leave out each document without a value. From the first list on, every part must have one: with a value in one element and none in another, MongoDB indexes the document with both. */
  readonly filterFits: boolean;
  /** Whether `sparse: true` leaves out each document without a value. */
  readonly sparseFits: boolean;
  readonly signature: string;
}

function choosesDocuments({ options }: IndexNode): boolean {
  return options?.sparse === true || options?.partialFilterExpression !== undefined;
}

function causeOf(part: IndexPathPart): ValuelessPart | undefined {
  if (part.many !== false) return 'list';
  if (part.type === undefined) return 'embeddedModel';
  return part.nullable ? 'optional' : undefined;
}

interface PartCause {
  /** The position of the part in its path. */
  readonly position: number;
  readonly cause: ValuelessPart;
}

function firstCause(parts: readonly IndexPathPart[], from: number): PartCause | undefined {
  for (const [position, part] of parts.entries()) {
    const cause = position < from ? undefined : causeOf(part);
    if (cause !== undefined) return { position, cause };
  }
  return undefined;
}

/** The part by which one element of a list can have a value and another none. */
function gapBelowList(parts: readonly IndexPathPart[]): PartCause | undefined {
  const position = parts.findIndex(({ many }) => many !== false);
  const list = parts[position];
  if (list === undefined) return undefined;
  if (list.many !== false && list.many.elementNullable) {
    return { position, cause: 'nullableElements' };
  }
  return firstCause(parts, position + 1);
}

/** A sparse index leaves out a document that has nothing at any of its keys, and an element of a list that has nothing there. It holds one that stores `null` or an empty list at the end of the path. A variant's index has a filter, which MongoDB does not allow beside `sparse`. */
function sparseFits(
  index: IndexNode,
  parts: readonly IndexPathPart[],
  isVariant: boolean,
): boolean {
  const last = parts.at(-1);
  return (
    !isVariant &&
    Object.keys(index.fields).length === 1 &&
    last?.nullable === false &&
    last.many === false
  );
}

interface NestedKey {
  readonly path: string;
  readonly parts: readonly IndexPathPart[];
}

/** The keys that lead into an embedded document, or name an embedded model. */
function nestedKeysOf(index: IndexNode, modelName: string, scope: IndexPathScope): NestedKey[] {
  return Object.keys(index.fields).flatMap((path) => {
    const resolved = isWildcardKey(path) ? undefined : resolveIndexPath(path, modelName, scope);
    if (!resolved?.ok) return [];
    const parts = resolved.value;
    return parts.length === 1 && parts[0]?.type !== undefined ? [] : [{ path, parts }];
  });
}

interface FoundPart extends NestedKey, PartCause {
  readonly filterFits: boolean;
}

/** The part to report: one no filter can help with, or else the first that may have no value. */
function valuelessPartIn(keys: readonly NestedKey[]): FoundPart | undefined {
  for (const key of keys) {
    const gap = gapBelowList(key.parts);
    if (gap !== undefined) return { ...key, ...gap, filterFits: false };
  }
  for (const key of keys) {
    const found = firstCause(key.parts, 0);
    if (found !== undefined) return { ...key, ...found, filterFits: true };
  }
  return undefined;
}

/**
 * Finds each unique index on a path that may have no value, for the Prisma 8 authoring sources to refuse. MongoDB indexes such a document as null, so the plain index would refuse the second one. An index with a filter or `sparse: true` is accepted as written. The builder does not check this, because the Prisma 6 reader describes the plain indexes Prisma 6 built.
 */
export function refuseOptionalUniquePaths(
  definition: ContractDefinition,
): readonly OptionalUniquePathRefusal[] {
  const scope = indexPathScopeOf(definition.models, definition.valueObjects);
  return definition.models.flatMap(({ modelName, base, indexes = [] }) =>
    indexes.flatMap((index, position): OptionalUniquePathRefusal[] => {
      if (index.options?.unique !== true || choosesDocuments(index)) return [];
      const found = valuelessPartIn(nestedKeysOf(index, modelName, scope));
      if (found === undefined) return [];
      const { path, parts, cause, filterFits } = found;
      return [
        {
          key: { kind: 'index', model: modelName, position },
          path,
          storedPath: parts.map(({ storedName }) => storedName).join('.'),
          partPath: parts
            .slice(0, found.position + 1)
            .map(({ name }) => name)
            .join('.'),
          cause,
          filterFits,
          sparseFits: sparseFits(index, parts, base !== undefined),
          signature: indexSignature(index, modelName, scope),
        },
      ];
    }),
  );
}
