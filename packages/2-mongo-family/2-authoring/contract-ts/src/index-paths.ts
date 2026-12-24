import type { ContractFieldType } from '@internal/contract/types';
import type { FieldOwner } from '@internal/mongo-contract';
import { notOk, ok, type Result } from '@internal/utils/result';
import { storedNameOf } from './build-models';
import type {
  ContractDefinition,
  EmbedRelationNode,
  FieldNode,
  ModelNode,
  RelationNode,
  ValueObjectNode,
} from './contract-definition';

/** The models and value objects a path can lead through, by name. */
export interface IndexPathScope {
  readonly models: ReadonlyMap<string, ModelNode>;
  readonly valueObjects: ReadonlyMap<string, ValueObjectNode>;
}

/** One name of a path such as `address.city`, resolved. */
export interface IndexPathPart {
  readonly name: string;
  readonly storedName: string;
  readonly nullable: boolean;
  readonly many: FieldNode['many'];
  /** The type of a field; undefined for a relation to an embedded model. */
  readonly type: ContractFieldType | undefined;
  /** What declares the fields inside this part, when it holds embedded documents. */
  readonly embeds: FieldOwner | undefined;
}

export type IndexPathProblem =
  | { readonly kind: 'fieldUnknown'; readonly owner: FieldOwner; readonly fieldName: string }
  /** The path goes on after a part that is not an embedded document. */
  | {
      readonly kind: 'notEmbedded';
      readonly part: IndexPathPart;
      /** The path up to and including the part. */
      readonly partPath: string;
    }
  /** The path goes on after a relation to a model stored in another collection. */
  | {
      readonly kind: 'otherCollection';
      readonly partPath: string;
      readonly toModel: string;
    };

export function indexPathScopeOf(
  models: readonly ModelNode[],
  valueObjects: ContractDefinition['valueObjects'],
): IndexPathScope {
  return {
    models: new Map(models.map((model) => [model.modelName, model])),
    valueObjects: new Map((valueObjects ?? []).map((node) => [node.name, node])),
  };
}

function fieldPart(field: FieldNode): IndexPathPart {
  const { fieldName: name, nullable, many, type } = field;
  return {
    name,
    storedName: storedNameOf(field),
    nullable,
    many,
    type,
    embeds:
      type.kind === 'valueObject' ? { kind: 'valueObject', name: type.entityName } : undefined,
  };
}

/** A single embedded model counts as nullable, because a contract cannot say that it is required. */
function embedPart(relation: EmbedRelationNode, model: ModelNode): IndexPathPart {
  const { relationName: name, toModel } = relation;
  const isList = relation.cardinality === '1:N';
  const storageRelations = model.storageRelations ?? {};
  const stored = Object.hasOwn(storageRelations, name) ? storageRelations[name] : undefined;
  return {
    name,
    storedName: stored?.field ?? name,
    nullable: !isList,
    many: isList ? { elementNullable: false } : false,
    type: undefined,
    embeds: { kind: 'model', name: toModel },
  };
}

function isEmbed(relation: RelationNode): relation is EmbedRelationNode {
  return relation.on === undefined;
}

function partIn(owner: FieldOwner, name: string, scope: IndexPathScope): IndexPathPart | undefined {
  if (owner.kind === 'valueObject') {
    const valueObject = scope.valueObjects.get(owner.name);
    const member = valueObject?.fields.find(({ fieldName }) => fieldName === name);
    return member === undefined ? undefined : fieldPart(member);
  }
  const model = scope.models.get(owner.name);
  if (model === undefined) return undefined;
  const field = model.fields.find(({ fieldName }) => fieldName === name);
  if (field !== undefined) return fieldPart(field);
  const embed = model.relations?.filter(isEmbed).find(({ relationName }) => relationName === name);
  return embed === undefined ? undefined : embedPart(embed, model);
}

/**
 * Resolves a path that names fields as the schema does, starting at a field or embed relation of `modelName`. Each part but the last holds an embedded document or a list of them; the last may be any field. A model's own field whose name contains a dot is that field, not a path.
 */
export function resolveIndexPath(
  path: string,
  modelName: string,
  scope: IndexPathScope,
): Result<readonly IndexPathPart[], IndexPathProblem> {
  const whole = partIn({ kind: 'model', name: modelName }, path, scope);
  if (whole !== undefined) return ok([whole]);
  const names = path.split('.');
  const parts: IndexPathPart[] = [];
  let owner: FieldOwner = { kind: 'model', name: modelName };
  for (const [position, name] of names.entries()) {
    const isLast = position === names.length - 1;
    const partPath = names.slice(0, position + 1).join('.');
    const part = partIn(owner, name, scope);
    if (part === undefined) {
      const relation =
        isLast || owner.kind !== 'model'
          ? undefined
          : scope.models.get(owner.name)?.relations?.find((each) => each.relationName === name);
      return notOk(
        relation === undefined
          ? { kind: 'fieldUnknown', owner, fieldName: name }
          : { kind: 'otherCollection', partPath, toModel: relation.toModel },
      );
    }
    parts.push(part);
    if (isLast) break;
    if (part.embeds === undefined) return notOk({ kind: 'notEmbedded', part, partPath });
    owner = part.embeds;
  }
  return ok(parts);
}

const WILDCARD = '$**';

/** The path an index key names: all of the key, or its scope when it is a wildcard. Undefined for a wildcard over the whole document. */
export function pathOfIndexKey(key: string): string | undefined {
  if (key === WILDCARD) return undefined;
  return key.endsWith(`.${WILDCARD}`) ? key.slice(0, -WILDCARD.length - 1) : key;
}

export function isWildcardKey(key: string): boolean {
  return key === WILDCARD || key.endsWith(`.${WILDCARD}`);
}

/** The stored form of an index key: the stored name of each part of its path, with a wildcard kept. A path that does not resolve is kept as written. */
export function storedIndexKey(key: string, modelName: string, scope: IndexPathScope): string {
  const path = pathOfIndexKey(key);
  if (path === undefined) return key;
  const resolved = resolveIndexPath(path, modelName, scope);
  if (!resolved.ok) return key;
  const stored = resolved.value.map(({ storedName }) => storedName).join('.');
  return isWildcardKey(key) ? `${stored}.${WILDCARD}` : stored;
}
