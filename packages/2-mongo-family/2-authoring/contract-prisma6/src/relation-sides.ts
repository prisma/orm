import type { FieldSymbol, ModelSymbol, ResolvedAttribute } from '@internal/psl-parser';
import { identifierList, stringArgument } from './attribute-arguments';

/** The name the reader gives a relation without one, because Prisma 6 pairs an unnamed relation field only with an unnamed one. No schema can write it. */
export const UNNAMED_RELATION = '\0unnamed';

function relationAttribute(field: FieldSymbol): ResolvedAttribute | undefined {
  return field.attributes.find((attribute) => attribute.name === 'relation');
}

export function relationNameOf(field: FieldSymbol): string | undefined {
  const relation = relationAttribute(field);
  return relation === undefined ? undefined : stringArgument(relation);
}

function keyNames(field: FieldSymbol, argument: 'fields' | 'references'): readonly string[] {
  const arg = relationAttribute(field)?.args.find((candidate) => candidate.name === argument);
  return arg === undefined ? [] : (identifierList(arg) ?? []);
}

function relationFieldsTo(holder: ModelSymbol, targetModel: string): FieldSymbol[] {
  return Object.values(holder.fields).filter(
    (field) => field.typeName === targetModel && field.typeConstructor === undefined,
  );
}

/** The relation field on the other model that Prisma 6 pairs with `field` of model `modelName`. */
export function oppositeField(
  other: ModelSymbol,
  modelName: string,
  field: FieldSymbol,
): FieldSymbol | undefined {
  return relationFieldsTo(other, modelName).find(
    (candidate) => candidate !== field && relationNameOf(candidate) === relationNameOf(field),
  );
}

export function holdsKey(field: FieldSymbol): boolean {
  return keyNames(field, 'fields').length > 0;
}

/** Whether a relation field is marked `@ignore`. The Prisma 6 client then has the relation on neither side. */
export function isIgnored(field: FieldSymbol): boolean {
  return field.attributes.some((attribute) => attribute.name === 'ignore');
}

const fieldSetKey = (names: readonly string[]) => JSON.stringify([...names].sort());

/** The unique field sets that relations need: Prisma 6 refuses a relation that refers to fields without `@unique`, and a one-to-one key without it. */
export class RelationUniques {
  readonly #needed = new Set<string>();

  constructor(models: ReadonlyMap<string, ModelSymbol>) {
    for (const model of models.values()) {
      for (const field of Object.values(model.fields)) {
        const target = models.get(field.typeName);
        const fields = keyNames(field, 'fields');
        if (target === undefined || fields.length === 0) continue;
        this.#need(target.name, keyNames(field, 'references'));
        if (oppositeField(target, model.name, field)?.list === false)
          this.#need(model.name, fields);
      }
    }
  }

  #need(model: string, fields: readonly string[]): void {
    this.#needed.add(JSON.stringify([model, fieldSetKey(fields)]));
  }

  isNeeded(model: string, fields: readonly string[]): boolean {
    return this.#needed.has(JSON.stringify([model, fieldSetKey(fields)]));
  }
}

/** What is wrong with a relation field that no key side matches, and the edit Prisma 6 accepts. Prisma 6 refuses each of these. */
export function orphanedRelationMessage(
  modelName: string,
  field: FieldSymbol,
  other: ModelSymbol,
): string {
  const label = `"${modelName}.${field.name}"`;
  const opposite = oppositeField(other, modelName, field);
  if (opposite?.list === true && field.list) {
    return `Relation fields ${label} and "${other.name}.${opposite.name}" are both lists, and neither names a key. Prisma 6 refuses this on MongoDB too. Remove both, or make one of them a single field with @relation(fields: [...], references: [...]).`;
  }
  if (opposite !== undefined) {
    return `Neither relation field ${label} nor "${other.name}.${opposite.name}" says which field holds the key. Prisma 6 refuses this on MongoDB too. Add @relation(fields: [...], references: [...]) to the one whose model stores the key.`;
  }
  const [differing] = relationFieldsTo(other, modelName).filter((candidate) => candidate !== field);
  if (differing === undefined) {
    return `Relation field ${label} has no opposite relation field on model "${other.name}". Prisma 6 refuses this too. Add one there, with @relation(fields: [...], references: [...]), or remove ${label}.`;
  }
  const nameOf = (side: FieldSymbol) => {
    const name = relationNameOf(side);
    return name === undefined ? 'has no relation name' : `has the relation name "${name}"`;
  };
  return `Relation field ${label} ${nameOf(field)}, but "${other.name}.${differing.name}" ${nameOf(differing)}, so they are not one relation. Prisma 6 refuses this too. Give both the same name in @relation, or neither a name.`;
}

/** Why a relation field without keys cannot be the other side of a relation over a list of ids, and the edit Prisma 6 accepts. */
export function idListMissingMessage(
  modelName: string,
  field: FieldSymbol,
  idListSide: FieldSymbol,
): string {
  const other = field.typeName;
  const listName = `${other.charAt(0).toLowerCase()}${other.slice(1)}IDs`;
  const makeList = field.list ? 'Add' : `Make "${field.name}" a list, add`;
  return `Relation field "${modelName}.${field.name}": "${other}.${idListSide.name}" is a many-to-many relation over a list of ids, so "${modelName}" needs a list of its own. Prisma 6 refuses the relation without it. ${makeList} a list with the type of the "${other}" id, such as "${listName}", and name it in @relation(fields: [...], references: [...]) on "${field.name}".`;
}
