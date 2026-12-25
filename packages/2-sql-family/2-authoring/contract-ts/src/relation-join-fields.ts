import {
  normalizeRelationFieldNames,
  type RelationState,
  resolveRelationModelName,
} from './contract-dsl';
import { contractError } from './contract-errors';
import type { RuntimeModelSpec } from './runtime-model-spec';

type JoinOption = 'localFields' | 'targetFields';

/** Fields that another relation joins with the same fields, so it is the same join written from elsewhere. */
interface Counterpart {
  readonly relation: string;
  /** How a message introduces the relation. */
  readonly role: string;
  /** Where the relation states the fields. */
  readonly option: 'to' | JoinOption;
  readonly joined: ReadonlyMap<string, string>;
}

interface JoinSide {
  readonly owner: RuntimeModelSpec;
  readonly relationName: string;
  readonly option: JoinOption;
  /** The model whose fields are joined: the relation's own for `localFields`, its target for `targetFields`. */
  readonly model: RuntimeModelSpec;
  readonly stated: string | readonly string[] | undefined;
  /** The fields on the other side of the join, in order, and the option that states them. */
  readonly joinedWith: readonly string[];
  readonly joinedWithOption: 'by' | 'from' | 'to';
  /** The `belongsTo` relations, and the many-to-many relations back. Within a group one that agrees is enough, because the others are other relations over the same fields. */
  readonly counterparts: readonly (readonly Counterpart[])[];
}

const listed = (fields: readonly string[]) => fields.map((field) => `"${field}"`).join(', ');

function written(fields: readonly string[]): string {
  const names = fields.map((field) => `'${field}'`);
  return names.length === 1 ? names.join() : `[${names.join(', ')}]`;
}

const sameSet = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((field) => right.includes(field));

/** The fields a counterpart joins, in the order this relation needs them. */
const fieldsOf = (counterpart: Counterpart, joinedWith: readonly string[]) =>
  joinedWith.flatMap((field) => counterpart.joined.get(field) ?? []);

function uniqueKeysOf(model: RuntimeModelSpec): readonly (readonly string[])[] {
  return [
    ...Object.entries(model.fieldBuilders)
      .filter(([, builder]) => builder.build().unique !== undefined)
      .map(([fieldName]) => [fieldName]),
    ...(model.attributesSpec?.uniques ?? []).map(({ fields }) => fields),
  ];
}

function assertStatedFieldsExist(side: JoinSide, fields: readonly string[]): void {
  const { owner, relationName, model, option } = side;
  const names = Object.keys(model.fieldBuilders);
  const unknown = fields.find((field) => !names.includes(field));
  if (unknown === undefined) return;
  const last = names.at(-1);
  const existing =
    last === undefined
      ? 'It has no fields.'
      : names.length === 1
        ? `Its only field is "${last}".`
        : `Its fields are ${listed(names.slice(0, -1))} and "${last}".`;
  throw contractError(
    'CONTRACT.FIELD_UNKNOWN',
    `Relation "${owner.modelName}.${relationName}" names the field "${unknown}" in \`${option}\`, which model "${model.modelName}" does not have. ${existing}`,
    { meta: { modelName: model.modelName, fieldName: unknown, relationName } },
  );
}

function assertSameCount(side: JoinSide, fields: readonly string[]): void {
  const { owner, relationName, option, joinedWith, joinedWithOption } = side;
  if (fields.length === joinedWith.length) return;
  throw contractError(
    'CONTRACT.RELATION_INVALID',
    `Relation "${owner.modelName}.${relationName}" maps ${fields.length} \`${option}\` field(s) to ${joinedWith.length} \`${joinedWithOption}\` field(s). Name them in the same order, one for each.`,
    { meta: { modelName: owner.modelName, relationName, reason: 'field-count-mismatch' } },
  );
}

/** The one field that is a view's only unique key. The order of keys, and of the fields in one, means nothing, so no other key decides a join. */
function onlyKeyOf(side: JoinSide): readonly string[] {
  const { owner, relationName, model, option, joinedWith, counterparts } = side;
  const [key, ...others] = uniqueKeysOf(model);
  if (key?.length === 1 && others.length === 0) return key;
  const [counterpart] = counterparts.flat();
  const fix =
    counterpart === undefined
      ? `Name them in \`${option}\`.`
      : `Write \`${option}: ${written(fieldsOf(counterpart, joinedWith))}\`, as "${counterpart.relation}" does.`;
  const why =
    key === undefined
      ? 'states no unique key'
      : others.length > 0
        ? 'states several unique keys'
        : 'states a unique key of several fields';
  throw contractError(
    'CONTRACT.RELATION_INVALID',
    `Relation "${owner.modelName}.${relationName}" does not say which fields of model "${model.modelName}" it joins on. The model is read from the view "${model.sourceName}", which has no primary key and ${why}. ${fix}`,
    { meta: { modelName: owner.modelName, relationName, reason: 'join-fields-not-stated' } },
  );
}

/** Refuses fields that a group of counterparts doesn't join on: the two sides would give different rows for the same relation. */
function assertAgreesWithCounterparts(side: JoinSide, fields: readonly string[]): void {
  const { owner, relationName, model, option, joinedWith, counterparts } = side;
  const agrees = (counterpart: Counterpart) =>
    joinedWith.every((field, position) => counterpart.joined.get(field) === fields[position]);
  const [counterpart] = counterparts.find((group) => group.length > 0 && !group.some(agrees)) ?? [];
  if (counterpart === undefined) return;
  const relation = `${owner.modelName}.${relationName}`;
  const theirs = fieldsOf(counterpart, joinedWith);
  throw contractError(
    'CONTRACT.RELATION_INVALID',
    `Relation "${relation}" joins on ${listed(fields)} of model "${model.modelName}", but "${counterpart.relation}", ${counterpart.role}, joins on ${listed(theirs)}. Write \`${option}: ${written(theirs)}\` in "${relation}", or correct \`${counterpart.option}\` in "${counterpart.relation}".`,
    {
      meta: {
        modelName: owner.modelName,
        relationName,
        counterpart: counterpart.relation,
        fields,
        counterpartFields: theirs,
        reason: 'join-fields-contradict',
      },
    },
  );
}

/** The fields one side of a relation joins on when its option states them, or its model is read from a view. `undefined` leaves a table to its primary key. */
function joinFieldsOf(side: JoinSide): readonly string[] | undefined {
  if (side.stated !== undefined) {
    const fields = normalizeRelationFieldNames(side.stated);
    assertStatedFieldsExist(side, fields);
    assertSameCount(side, fields);
    return fields;
  }
  return side.model.sourceKind === 'view' ? onlyKeyOf(side) : undefined;
}

function resolveSide(
  side: JoinSide,
  involvesView: boolean,
  primaryKeyOf: (model: RuntimeModelSpec) => readonly string[],
): readonly string[] | undefined {
  const fields = joinFieldsOf(side);
  if (involvesView && side.counterparts.flat().length > 0) {
    const joined = fields ?? primaryKeyOf(side.model);
    if (joined.length === side.joinedWith.length) assertAgreesWithCounterparts(side, joined);
  }
  return fields;
}

const pairs = (fields: string | readonly string[], joined: string | readonly string[]) => {
  const to = normalizeRelationFieldNames(joined);
  return new Map(
    normalizeRelationFieldNames(fields).flatMap((field, position): [string, string][] => {
      const other = to[position];
      return other === undefined ? [] : [[field, other]];
    }),
  );
};

/** The `belongsTo` relations of `holder` to `model` over exactly `fields`. */
function belongsToCounterparts(
  holder: RuntimeModelSpec,
  model: RuntimeModelSpec,
  fields: readonly string[],
  role: string,
): readonly Counterpart[] {
  return Object.entries(holder.relations).flatMap(([name, builder]): Counterpart[] => {
    const relation = builder.build();
    if (
      relation.kind !== 'belongsTo' ||
      relation.spaceId !== undefined ||
      resolveRelationModelName(relation.toModel) !== model.modelName ||
      !sameSet(normalizeRelationFieldNames(relation.from), fields)
    ) {
      return [];
    }
    return [
      {
        relation: `${holder.modelName}.${name}`,
        role,
        option: 'to',
        joined: pairs(relation.from, relation.to),
      },
    ];
  });
}

/** The many-to-many relations of `target` back to `owner` through the same junction, for the fields each states of `side`. */
function reverseCounterparts(
  relation: Extract<RelationState, { kind: 'manyToMany' }>,
  owner: RuntimeModelSpec,
  target: RuntimeModelSpec,
  side: JoinOption,
): readonly Counterpart[] {
  const from = normalizeRelationFieldNames(relation.from);
  const to = normalizeRelationFieldNames(relation.to);
  const through = resolveRelationModelName(relation.through);
  return Object.entries(target.relations).flatMap(([name, builder]): Counterpart[] => {
    const reverse = builder.build();
    if (
      reverse.kind !== 'manyToMany' ||
      resolveRelationModelName(reverse.toModel) !== owner.modelName ||
      resolveRelationModelName(reverse.through) !== through ||
      !sameSet(normalizeRelationFieldNames(reverse.from), to) ||
      !sameSet(normalizeRelationFieldNames(reverse.to), from)
    ) {
      return [];
    }
    const option = side === 'localFields' ? 'targetFields' : 'localFields';
    const stated = reverse[option];
    if (stated === undefined) return [];
    return [
      {
        relation: `${target.modelName}.${name}`,
        role: 'the other side of the relation',
        option,
        joined: pairs(side === 'localFields' ? reverse.to : reverse.from, stated),
      },
    ];
  });
}

/**
 * The fields of its own model that a `hasMany` or `hasOne` relation joins on, or `undefined` when its model's primary key decides.
 */
export function reverseRelationLocalFields(
  owner: RuntimeModelSpec,
  relationName: string,
  relation: Extract<RelationState, { kind: 'hasMany' | 'hasOne' }>,
  target: RuntimeModelSpec,
  primaryKeyOf: (model: RuntimeModelSpec) => readonly string[],
): readonly string[] | undefined {
  const by = normalizeRelationFieldNames(relation.by);
  return resolveSide(
    {
      owner,
      relationName,
      option: 'localFields',
      model: owner,
      stated: relation.localFields,
      joinedWith: by,
      joinedWithOption: 'by',
      counterparts: [belongsToCounterparts(target, owner, by, 'the other side of the relation')],
    },
    owner.sourceKind === 'view' || target.sourceKind === 'view',
    primaryKeyOf,
  );
}

/** The fields of both models that a many-to-many relation joins on. A side is `undefined` when the model's primary key decides. */
export function manyToManyJoinFields(
  owner: RuntimeModelSpec,
  relationName: string,
  relation: Extract<RelationState, { kind: 'manyToMany' }>,
  target: RuntimeModelSpec,
  through: RuntimeModelSpec,
  primaryKeyOf: (model: RuntimeModelSpec) => readonly string[],
): Readonly<Record<JoinOption, readonly string[] | undefined>> {
  const involvesView = owner.sourceKind === 'view' || target.sourceKind === 'view';
  const side = (option: JoinOption) => {
    const local = option === 'localFields';
    const model = local ? owner : target;
    const joinedWith = normalizeRelationFieldNames(local ? relation.from : relation.to);
    return resolveSide(
      {
        owner,
        relationName,
        option,
        model,
        stated: relation[option],
        joinedWith,
        joinedWithOption: local ? 'from' : 'to',
        counterparts: [
          belongsToCounterparts(through, model, joinedWith, 'the relation of the junction'),
          reverseCounterparts(relation, owner, target, option),
        ],
      },
      involvesView,
      primaryKeyOf,
    );
  };
  return { localFields: side('localFields'), targetFields: side('targetFields') };
}
