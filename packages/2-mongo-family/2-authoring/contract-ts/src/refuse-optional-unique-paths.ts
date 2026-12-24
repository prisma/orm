import type { NonExhaustive } from '@internal/utils/types';
import { indexSignature } from './build-collections';
import type { IndexKey } from './build-refusals';
import type { ContractDefinition, IndexNode } from './contract-definition';
import {
  type IndexPathPart,
  indexPathScopeOf,
  isWildcardKey,
  resolveIndexPath,
} from './index-paths';

/** Why a part of a path may have no value: it is optional, it is a list, which may be empty, or it is an embedded model, which a contract cannot say is required. */
export type ValuelessPart = NonExhaustive<'optional' | 'list' | 'embeddedModel'>;

/** A unique index on a path that may have no value in some documents. */
export interface OptionalUniquePathRefusal {
  readonly key: IndexKey;
  /** The path as the source wrote it. */
  readonly path: string;
  /** The path as MongoDB stores it, which is how a filter names it. */
  readonly storedPath: string;
  /** The path up to and including the first part that may have no value. */
  readonly partPath: string;
  readonly cause: ValuelessPart;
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

/** A sparse index leaves out a document that has nothing at any of its keys, an empty list on the way included. It holds one that stores `null` or an empty list at the end of the path. */
function sparseFits(index: IndexNode, parts: readonly IndexPathPart[]): boolean {
  const last = parts.at(-1);
  return Object.keys(index.fields).length === 1 && last?.nullable === false && last.many === false;
}

/**
 * Finds each unique index on a path that may have no value, for the Prisma 8 authoring sources to refuse. MongoDB indexes such a document as null, so the plain index would refuse the second one. An index with a filter or `sparse: true` is accepted as written. The builder does not check this, because the Prisma 6 reader describes the plain indexes Prisma 6 built.
 */
export function refuseOptionalUniquePaths(
  definition: ContractDefinition,
): readonly OptionalUniquePathRefusal[] {
  const scope = indexPathScopeOf(definition.models, definition.valueObjects);
  return definition.models.flatMap(({ modelName, indexes = [] }) =>
    indexes.flatMap((index, position): OptionalUniquePathRefusal[] => {
      if (index.options?.unique !== true || choosesDocuments(index)) return [];
      for (const path of Object.keys(index.fields)) {
        const resolved = isWildcardKey(path) ? undefined : resolveIndexPath(path, modelName, scope);
        if (!resolved?.ok) continue;
        const parts = resolved.value;
        if (parts.length === 1 && parts[0]?.type !== undefined) continue;
        const names: string[] = [];
        for (const part of parts) {
          names.push(part.name);
          const cause = causeOf(part);
          if (cause === undefined) continue;
          return [
            {
              key: { kind: 'index', model: modelName, position },
              path,
              storedPath: parts.map(({ storedName }) => storedName).join('.'),
              partPath: names.join('.'),
              cause,
              sparseFits: sparseFits(index, parts),
              signature: indexSignature(index, modelName, scope),
            },
          ];
        }
      }
      return [];
    }),
  );
}
