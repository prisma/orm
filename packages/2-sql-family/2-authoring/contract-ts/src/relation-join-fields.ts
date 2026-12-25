import {
  normalizeRelationFieldNames,
  type RelationState,
  resolveRelationModelName,
} from './contract-dsl';
import { contractError } from './contract-errors';
import { junctionKeyOf } from './junction-key';
import type { RuntimeModelSpec } from './runtime-model-spec';

type JoinOption = 'localFields' | 'targetFields';
type ManyToMany = Extract<RelationState, { kind: 'manyToMany' }>;

/** Fields and the fields of another model they refer to, as a relation or a foreign key states them. */
interface StatedJoin {
  /** Who states it, as a message begins with it. */
  readonly subject: string;
  readonly relationName: string | undefined;
  readonly fields: readonly string[];
  readonly fieldsOption: string;
  readonly refersTo: readonly string[];
  readonly refersToOption: string;
}

/** Another statement about the same join as the relation in hand. */
interface Counterpart extends StatedJoin {
  /** How a message names it as the reason, as in `"Post.author", the other side of the relation,`. */
  readonly named: string;
  /** How a message says what to correct there. */
  readonly correction: string;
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
  /** What the model that holds the reference states, and what a relation back states. Within a group one that agrees is enough, because a model may have several relations over the same fields. */
  readonly counterparts: readonly (readonly Counterpart[])[];
}

const listed = (fields: readonly string[]) => fields.map((field) => `"${field}"`).join(', ');

function written(fields: readonly string[]): string {
  const names = fields.map((field) => `'${field}'`);
  return names.length === 1 ? names.join() : `[${names.join(', ')}]`;
}

/** Whether two lists hold the same names, as often, in whatever order. */
function sameSet(left: readonly string[], right: readonly string[]): boolean {
  const sorted = [...right].sort();
  return left.length === right.length && [...left].sort().every((name, at) => name === sorted[at]);
}

const pairs = (fields: readonly string[], refersTo: readonly string[]) =>
  fields.map((field, position) => JSON.stringify([field, refersTo[position]]));

const relationSubject = (model: RuntimeModelSpec, relationName: string) =>
  `Relation "${model.modelName}.${relationName}"`;

/** The fields a counterpart refers to, in the order this relation needs them. A field may refer to several. */
function fieldsOf(counterpart: Counterpart, joinedWith: readonly string[]): readonly string[] {
  return joinedWith.flatMap((field, position) => {
    const earlier = joinedWith.slice(0, position).filter((other) => other === field).length;
    return counterpart.refersTo.filter((_, at) => counterpart.fields[at] === field)[earlier] ?? [];
  });
}

/** Refuses a join that names a field `model` doesn't have, no field, or another number of fields than it joins them with. */
function assertJoinIsSound(join: StatedJoin, model: RuntimeModelSpec): void {
  const { subject, relationName, fields, fieldsOption, refersTo, refersToOption } = join;
  const names = Object.keys(model.fieldBuilders);
  const unknown = refersTo.find((field) => !names.includes(field));
  const meta = {
    modelName: model.modelName,
    ...(relationName === undefined ? {} : { relationName }),
  };
  if (unknown !== undefined) {
    const last = names.at(-1);
    const existing =
      last === undefined
        ? 'It has no fields.'
        : names.length === 1
          ? `Its only field is "${last}".`
          : `Its fields are ${listed(names.slice(0, -1))} and "${last}".`;
    throw contractError(
      'CONTRACT.FIELD_UNKNOWN',
      `${subject} names the field "${unknown}" in \`${refersToOption}\`, which model "${model.modelName}" does not have. ${existing}`,
      { meta: { ...meta, fieldName: unknown } },
    );
  }
  if (refersTo.length === 0) {
    throw contractError(
      'CONTRACT.RELATION_INVALID',
      `${subject} names no field in \`${refersToOption}\`. Name a field of model "${model.modelName}" for each field in \`${fieldsOption}\`, in the same order.`,
      { meta: { ...meta, reason: 'join-fields-empty' } },
    );
  }
  if (refersTo.length !== fields.length) {
    throw contractError(
      'CONTRACT.RELATION_INVALID',
      `${subject} maps ${refersTo.length} \`${refersToOption}\` field(s) to ${fields.length} \`${fieldsOption}\` field(s). Name them in the same order, one for each.`,
      { meta: { ...meta, reason: 'field-count-mismatch' } },
    );
  }
}

/** The unique keys of a model as sets of fields, in the order of the contract: a key stated twice, in whatever order, is one. */
function uniqueKeysOf(model: RuntimeModelSpec): readonly (readonly string[])[] {
  const stated = [
    ...Object.entries(model.fieldBuilders)
      .filter(([, builder]) => builder.build().unique !== undefined)
      .map(([fieldName]) => [fieldName]),
    ...(model.attributesSpec?.uniques ?? []).map(({ fields }) => fields),
  ];
  return stated.filter(
    (key, position) => stated.findIndex((other) => sameSet(other, key)) === position,
  );
}

/** The fields that the contract stores for a relation which names none: a view's unique key when it has exactly one, on one field; a table's primary key; for a table without one, the field "id", and as the target of a many-to-many relation the first unique key, provided there is a field "id". */
function defaultFieldsOf(
  model: RuntimeModelSpec,
  option: JoinOption,
): readonly string[] | undefined {
  if (model.sourceKind === 'view') {
    const [key, ...others] = uniqueKeysOf(model);
    return key?.length === 1 && others.length === 0 ? key : undefined;
  }
  const { idConstraint } = model;
  if (idConstraint !== undefined && idConstraint.fields.length > 0) return idConstraint.fields;
  if (!('id' in model.fieldToColumn)) return undefined;
  return option === 'localFields' ? ['id'] : junctionKeyOf(undefined, uniqueKeysOf(model));
}

/** What to write when the default fields don't do: the fields a counterpart names, when there is one. */
function wayOut(side: JoinSide): string {
  const { model, option, joinedWith, joinedWithOption, counterparts } = side;
  const [counterpart] = counterparts.flat();
  if (counterpart === undefined) {
    return `Name a field of model "${model.modelName}" in \`${option}\` for each field in \`${joinedWithOption}\`, in the same order.`;
  }
  assertJoinIsSound(counterpart, model);
  return `Write \`${option}: ${written(fieldsOf(counterpart, joinedWith))}\`, as ${counterpart.named} does.`;
}

function refuseUnstatedFields(side: JoinSide, defaults: readonly string[] | undefined): never {
  const { owner, relationName, model, joinedWith, joinedWithOption } = side;
  const relation = relationSubject(owner, relationName);
  const meta = { modelName: owner.modelName, relationName };
  const fix = wayOut(side);
  if (model.sourceKind === 'view') {
    const keys = uniqueKeysOf(model);
    const why =
      keys.length === 0
        ? 'states no unique key'
        : keys.length > 1
          ? 'states several unique keys'
          : defaults === undefined
            ? 'states a unique key of several fields'
            : `states a unique key of one field, while \`${joinedWithOption}\` names ${joinedWith.length}`;
    throw contractError(
      'CONTRACT.RELATION_INVALID',
      `${relation} does not say which fields of model "${model.modelName}" it joins on. The model is read from the view "${model.sourceName}", which has no primary key and ${why}. ${fix}`,
      { meta: { ...meta, reason: 'join-fields-not-stated' } },
    );
  }
  if (defaults === undefined && 'id' in model.fieldToColumn) {
    throw contractError(
      'CONTRACT.IDENTITY_INVALID',
      `${relation} does not say which fields of model "${model.modelName}" it joins on, and the model has no primary key and no unique key. ${fix}`,
      { meta: { modelName: model.modelName, reason: 'no-key-for-junction-target-columns' } },
    );
  }
  if (defaults === undefined) {
    throw contractError(
      'CONTRACT.IDENTITY_INVALID',
      `Model "${model.modelName}" needs an explicit id or an "id" field to anchor non-owning relations that do not name the fields they join on, such as "${owner.modelName}.${relationName}". ${fix}`,
      { meta: { modelName: model.modelName, reason: 'missing-anchor-id' } },
    );
  }
  const key =
    model.idConstraint !== undefined
      ? 'primary key'
      : side.option === 'localFields'
        ? 'field "id"'
        : 'first unique key';
  throw contractError(
    'CONTRACT.RELATION_INVALID',
    `${relation} joins on the ${key} of model "${model.modelName}", which has ${defaults.length} field(s), while \`${joinedWithOption}\` names ${joinedWith.length}. ${fix}`,
    {
      meta: {
        ...meta,
        reason:
          joinedWithOption === 'by' ? 'field-count-mismatch' : 'many-to-many-field-count-mismatch',
      },
    },
  );
}

/** Refuses fields that a group of counterparts doesn't join on: the two would give different rows for the same relation. */
function assertAgreesWithCounterparts(side: JoinSide, fields: readonly string[]): void {
  const { owner, relationName, model, option, joinedWith, counterparts } = side;
  for (const group of counterparts) {
    for (const counterpart of group) assertJoinIsSound(counterpart, model);
    const agrees = (counterpart: Counterpart) =>
      sameSet(pairs(counterpart.fields, counterpart.refersTo), pairs(joinedWith, fields));
    const [counterpart] = group;
    if (counterpart === undefined || group.some(agrees)) continue;
    const relation = `${owner.modelName}.${relationName}`;
    const theirs = fieldsOf(counterpart, joinedWith);
    throw contractError(
      'CONTRACT.RELATION_INVALID',
      `Relation "${relation}" joins on ${listed(fields)} of model "${model.modelName}", but ${counterpart.named} joins on ${listed(theirs)}. Write \`${option}: ${written(theirs)}\` in "${relation}", or correct ${counterpart.correction}.`,
      {
        meta: {
          modelName: owner.modelName,
          relationName,
          counterpart: counterpart.subject,
          fields,
          counterpartFields: theirs,
          reason: 'join-fields-contradict',
        },
      },
    );
  }
}

function resolveSide(side: JoinSide, mustAgree: boolean): readonly string[] {
  const { owner, relationName, option, model, stated, joinedWith, joinedWithOption } = side;
  const defaults = stated === undefined ? defaultFieldsOf(model, option) : undefined;
  if (stated === undefined && defaults?.length !== joinedWith.length) {
    refuseUnstatedFields(side, defaults);
  }
  const fields = defaults ?? normalizeRelationFieldNames(stated ?? []);
  assertJoinIsSound(
    {
      subject: relationSubject(owner, relationName),
      relationName,
      fields: joinedWith,
      fieldsOption: joinedWithOption,
      refersTo: fields,
      refersToOption: option,
    },
    model,
  );
  if (mustAgree) assertAgreesWithCounterparts(side, fields);
  return fields;
}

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
      resolveRelationModelName(relation.toModel) !== model.modelName
    ) {
      return [];
    }
    const from = normalizeRelationFieldNames(relation.from);
    if (!sameSet(from, fields)) return [];
    const quoted = `"${holder.modelName}.${name}"`;
    return [
      {
        subject: relationSubject(holder, name),
        relationName: name,
        named: `${quoted}, ${role},`,
        correction: `\`to\` in ${quoted}. If they are two different relations, write a second \`belongsTo\` in "${holder.modelName}"`,
        fields: from,
        fieldsOption: 'from',
        refersTo: normalizeRelationFieldNames(relation.to),
        refersToOption: 'to',
      },
    ];
  });
}

/** The foreign keys that `holder` states in `.sql()`, to `model` over exactly `fields`. */
function foreignKeyCounterparts(
  holder: RuntimeModelSpec,
  model: RuntimeModelSpec,
  fields: readonly string[],
): readonly Counterpart[] {
  const named = `the foreign key of model "${holder.modelName}" on ${listed(fields)}`;
  return (holder.sqlSpec?.foreignKeys ?? [])
    .filter(
      (foreignKey) =>
        foreignKey.targetSpaceId === undefined &&
        foreignKey.targetModel === model.modelName &&
        sameSet(foreignKey.fields, fields),
    )
    .map((foreignKey) => ({
      subject: `Foreign key on "${holder.modelName}"`,
      relationName: undefined,
      named,
      correction: named,
      fields: foreignKey.fields,
      fieldsOption: 'cols',
      refersTo: foreignKey.targetFields,
      refersToOption: 'refs',
    }));
}

/** The many-to-many relations of `target` back to `owner` through the same junction, with the fields each joins on `side`. */
function reverseRelations(
  relation: ManyToMany,
  owner: RuntimeModelSpec,
  target: RuntimeModelSpec,
): readonly { readonly name: string; readonly reverse: ManyToMany }[] {
  const from = normalizeRelationFieldNames(relation.from);
  const to = normalizeRelationFieldNames(relation.to);
  const through = resolveRelationModelName(relation.through);
  return Object.entries(target.relations).flatMap(([name, builder]) => {
    const reverse = builder.build();
    return reverse.kind === 'manyToMany' &&
      reverse !== relation &&
      resolveRelationModelName(reverse.toModel) === owner.modelName &&
      resolveRelationModelName(reverse.through) === through &&
      sameSet(normalizeRelationFieldNames(reverse.from), to) &&
      sameSet(normalizeRelationFieldNames(reverse.to), from)
      ? [{ name, reverse }]
      : [];
  });
}

function reverseCounterparts(
  relations: ReturnType<typeof reverseRelations>,
  target: RuntimeModelSpec,
  model: RuntimeModelSpec,
  side: JoinOption,
): readonly Counterpart[] {
  const option = side === 'localFields' ? 'targetFields' : 'localFields';
  return relations.flatMap(({ name, reverse }): Counterpart[] => {
    const fields = normalizeRelationFieldNames(side === 'localFields' ? reverse.to : reverse.from);
    const stated = reverse[option];
    const refersTo =
      stated === undefined ? defaultFieldsOf(model, option) : normalizeRelationFieldNames(stated);
    // The relation back is refused itself when its default fields don't do.
    if (refersTo === undefined || (stated === undefined && refersTo.length !== fields.length)) {
      return [];
    }
    const quoted = `"${target.modelName}.${name}"`;
    return [
      {
        subject: relationSubject(target, name),
        relationName: name,
        named: `${quoted}, the other side of the relation,`,
        correction: `\`${option}\` in ${quoted}`,
        fields,
        fieldsOption: side === 'localFields' ? 'to' : 'from',
        refersTo,
        refersToOption: option,
      },
    ];
  });
}

const statesJoinFields = (relation: {
  readonly localFields?: unknown;
  readonly targetFields?: unknown;
}) => relation.localFields !== undefined || relation.targetFields !== undefined;

/** The fields of its own model that a `hasMany` or `hasOne` relation joins on. */
export function reverseRelationLocalFields(
  owner: RuntimeModelSpec,
  relationName: string,
  relation: Extract<RelationState, { kind: 'hasMany' | 'hasOne' }>,
  target: RuntimeModelSpec,
): readonly string[] {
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
      counterparts: [
        [
          ...belongsToCounterparts(target, owner, by, 'the other side of the relation'),
          ...foreignKeyCounterparts(target, owner, by),
        ],
      ],
    },
    // Release 8.0 accepts two tables whose sides contradict each other, so a relation between tables without the option stays accepted.
    owner.sourceKind === 'view' || target.sourceKind === 'view' || statesJoinFields(relation),
  );
}

/** The fields of both models that a many-to-many relation joins on. */
export function manyToManyJoinFields(
  owner: RuntimeModelSpec,
  relationName: string,
  relation: ManyToMany,
  target: RuntimeModelSpec,
  through: RuntimeModelSpec,
): Readonly<Record<JoinOption, readonly string[]>> {
  const back = reverseRelations(relation, owner, target);
  const mustAgree =
    owner.sourceKind === 'view' ||
    target.sourceKind === 'view' ||
    statesJoinFields(relation) ||
    back.some(({ reverse }) => statesJoinFields(reverse));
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
          [
            ...belongsToCounterparts(through, model, joinedWith, 'the relation of the junction'),
            ...foreignKeyCounterparts(through, model, joinedWith),
          ],
          reverseCounterparts(back, target, model, option),
        ],
      },
      mustAgree,
    );
  };
  return { localFields: side('localFields'), targetFields: side('targetFields') };
}
