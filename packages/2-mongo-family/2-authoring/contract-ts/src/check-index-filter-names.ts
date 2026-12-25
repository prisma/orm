import { storedIndexFilter } from '@internal/mongo-contract/index-filter';
import { extendedJsonKeyOf } from '@internal/mongo-value/stored-values';
import { signatureWithoutFilter } from './build-collections';
import { storedNameOf } from './build-models';
import type { BuildRefusal } from './build-refusals';
import type { FieldNode, ModelNode, ValueObjectNode } from './contract-definition';
import { ownEntry } from './own-keys';

/** A field or an embed relation, at one place in the documents. */
interface Member {
  readonly name: string;
  readonly storedName: string;
  /** What the documents hold under it. */
  readonly members: () => readonly Member[];
}

interface Definitions {
  readonly models: ReadonlyMap<string, ModelNode>;
  readonly valueObjects: ReadonlyMap<string, ValueObjectNode>;
}

function typeMembers(type: FieldNode['type'], definitions: Definitions): readonly Member[] {
  return type.kind === 'valueObject'
    ? fieldMembers(definitions.valueObjects.get(type.entityName)?.fields ?? [], definitions)
    : [];
}

function fieldMembers(fields: readonly FieldNode[], definitions: Definitions): readonly Member[] {
  return fields.map((field) => ({
    name: field.fieldName,
    storedName: storedNameOf(field),
    members: () => typeMembers(field.type, definitions),
  }));
}

/** What the documents of a model hold: a variant's hold the fields of its base too. */
function modelMembers(model: ModelNode | undefined, definitions: Definitions): readonly Member[] {
  if (model === undefined) return [];
  const base = model.base && definitions.models.get(model.base.model);
  return [
    ...ownMembers(model, definitions),
    ...(base === undefined ? [] : ownMembers(base, definitions)),
  ];
}

function ownMembers(model: ModelNode, definitions: Definitions): readonly Member[] {
  const embeds = (model.relations ?? [])
    .filter((relation) => relation.on === undefined)
    .map(({ relationName, toModel }) => ({
      name: relationName,
      storedName: ownEntry(model.storageRelations ?? {}, relationName)?.field ?? relationName,
      members: () => modelMembers(definitions.models.get(toModel), definitions),
    }));
  const unmapped = (model.unmappedFields ?? []).map(({ storedName, type }) => ({
    name: storedName,
    storedName,
    members: () => typeMembers(type, definitions),
  }));
  return [...fieldMembers(model.fields, definitions), ...unmapped, ...embeds];
}

interface FollowedPath {
  /** The path with each name of the schema replaced by the stored one. */
  readonly stored: string;
  /** What the documents hold at the end of the path. */
  readonly members: readonly Member[];
}

/** Follows a path of a filter. A name that is nobody's stored name, and is the schema's name of a member stored under another, is a mistake; any other unknown name may be in the documents without the schema saying so. */
function followPath(path: string, start: readonly Member[]): FollowedPath {
  let members = start;
  const stored = path.split('.').map((name) => {
    const holders = members.filter((member) => member.storedName === name);
    const misnamed =
      holders.length === 0 ? members.find((member) => member.name === name) : undefined;
    const isListPosition = holders.length === 0 && /^\d+$/.test(name);
    if (!isListPosition) {
      members = (misnamed === undefined ? holders : [misnamed]).flatMap((member) =>
        member.members(),
      );
    }
    return misnamed?.storedName ?? name;
  });
  return { stored: stored.join('.'), members };
}

interface Misnamed {
  /** Where the key is in the filter, with the key itself. */
  readonly at: string;
  readonly key: string;
  readonly stored: string;
}

function misnamedKeysIn(value: unknown, members: readonly Member[], at: string): Misnamed[] {
  const placeOf = (key: string | number) => (at === '' ? String(key) : `${at}.${key}`);
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) => misnamedKeysIn(entry, members, placeOf(index)));
  }
  if (typeof value !== 'object' || value === null) return [];
  if (extendedJsonKeyOf(value) !== undefined) return [];
  return Object.entries(value).flatMap(([key, entry]) => {
    if (key.startsWith('$')) return misnamedKeysIn(entry, members, placeOf(key));
    const followed = followPath(key, members);
    return [
      ...(followed.stored === key ? [] : [{ at: placeOf(key), key, stored: followed.stored }]),
      ...misnamedKeysIn(entry, followed.members, placeOf(key)),
    ];
  });
}

/**
 * Refuses an index's filter that names a field as the schema does where documents store it under another name: MongoDB would look for a field no document has, and the index would hold the wrong documents: none, or, for a comparison with `null`, every one. A name that any model of the collection stores a field under is right, and so is one the schema does not know.
 */
export function checkIndexFilterNames(input: {
  readonly models: readonly ModelNode[];
  readonly valueObjects: readonly ValueObjectNode[] | undefined;
  readonly refusals: BuildRefusal[];
}): void {
  const { models, refusals } = input;
  const definitions: Definitions = {
    models: new Map(models.map((model) => [model.modelName, model])),
    valueObjects: new Map((input.valueObjects ?? []).map((type) => [type.name, type])),
  };
  for (const model of models) {
    for (const [position, index] of (model.indexes ?? []).entries()) {
      const filter = index.options?.partialFilterExpression;
      if (filter === undefined || model.collection === undefined) continue;
      // The builder has refused a filter that cannot be stored, such as one that contains itself.
      const stored = storedIndexFilter(filter);
      if (!stored.ok) continue;
      const others = models.filter(
        (other) => other !== model && other.collection === model.collection,
      );
      // The model's own members come first, so that its stored name is the one to write.
      const members = [model, ...others].flatMap((each) => modelMembers(each, definitions));
      for (const { at, key, stored: name } of misnamedKeysIn(stored.value, members, '')) {
        refusals.push({
          kind: 'indexFilter',
          key: { kind: 'index', model: model.modelName, position },
          refusal: {
            path: at,
            found: `the name "${key}", which documents store as "${name}"`,
            fix: `write "${name}" instead`,
          },
          signature: signatureWithoutFilter(index, model.fields),
        });
      }
    }
  }
}
