import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import type { PslSpan } from '@internal/psl-parser';
import { prisma6Diagnostic } from './diagnostics';

/** The actions Prisma 6 accepts on MongoDB, in the order the warning lists them. */
const REFERENTIAL_ACTIONS = ['Cascade', 'SetNull', 'Restrict', 'NoAction'] as const;

export type Prisma6ReferentialAction = (typeof REFERENTIAL_ACTIONS)[number];

export function referentialActionNamed(
  name: string | undefined,
): Prisma6ReferentialAction | undefined {
  return REFERENTIAL_ACTIONS.find((action) => action === name);
}

type ReferentialEvent = 'onDelete' | 'onUpdate';

interface ActionInEffect {
  readonly event: ReferentialEvent;
  readonly action: Prisma6ReferentialAction;
  readonly isWrittenInSchema: boolean;
}

/** A relation field that has `fields` and `references`, and what the Prisma 6 client does for it. */
export interface RelationWithActions {
  readonly declaringModel: string;
  readonly fieldName: string;
  readonly targetModel: string;
  /** The fields in `references` whose value can change: all but the one stored as `_id`. */
  readonly changeableReferences: readonly string[];
  readonly actions: readonly ActionInEffect[];
  readonly sourceId: string;
  readonly span: PslSpan;
}

/**
 * The actions the Prisma 6 client applies to a relation. Where the schema names none, the defaults are `onUpdate: Cascade`, and for `onDelete`, `SetNull` if every key field is optional and `Restrict` otherwise. There is no `onUpdate` for a relation that refers only to `_id`, because MongoDB never changes an `_id`.
 */
export function actionsInEffect(relation: {
  readonly onDelete: Prisma6ReferentialAction | undefined;
  readonly onUpdate: Prisma6ReferentialAction | undefined;
  readonly isEveryKeyFieldOptional: boolean;
  readonly changeableReferences: readonly string[];
}): readonly ActionInEffect[] {
  const { onDelete, onUpdate, isEveryKeyFieldOptional, changeableReferences } = relation;
  const deletion: ActionInEffect = {
    event: 'onDelete',
    action: onDelete ?? (isEveryKeyFieldOptional ? 'SetNull' : 'Restrict'),
    isWrittenInSchema: onDelete !== undefined,
  };
  if (changeableReferences.length === 0) return [deletion];
  return [
    deletion,
    {
      event: 'onUpdate',
      action: onUpdate ?? 'Cascade',
      isWrittenInSchema: onUpdate !== undefined,
    },
  ];
}

function groupBy<T>(items: readonly T[], keyOf: (item: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(keyOf(item));
    if (group === undefined) groups.set(keyOf(item), [item]);
    else group.push(item);
  }
  return [...groups.values()];
}

/** One line for each action that `event` sets off in the relations, those the schema writes first. */
function actionLines(relations: readonly RelationWithActions[], event: ReferentialEvent): string[] {
  return [true, false].flatMap((isWritten) =>
    REFERENTIAL_ACTIONS.flatMap((action) => {
      const fields = relations
        .filter(({ actions }) =>
          actions.some(
            (inEffect) =>
              inEffect.event === event &&
              inEffect.action === action &&
              inEffect.isWrittenInSchema === isWritten,
          ),
        )
        .map(({ declaringModel, fieldName }) => `${declaringModel}.${fieldName}`);
      if (fields.length === 0) return [];
      return [`    ${action}${isWritten ? '' : ' by default'}: ${fields.join(', ')}`];
    }),
  );
}

/** What the Prisma 6 client does when a document of one model is deleted, or a value in it changes that others refer to. */
function targetModelLines(
  targetModel: string,
  relations: readonly RelationWithActions[],
): string[] {
  const changeable = relations.filter(
    ({ changeableReferences }) => changeableReferences.length > 0,
  );
  const byReferences = groupBy(changeable, ({ changeableReferences }) =>
    changeableReferences.join(),
  );
  return [
    `  When a document of ${targetModel} is deleted:`,
    ...actionLines(relations, 'onDelete'),
    ...byReferences.flatMap((group) => {
      const names = group[0]?.changeableReferences.map((name) => `${targetModel}.${name}`) ?? [];
      return [`  When ${names.join(' or ')} changes:`, ...actionLines(group, 'onUpdate')];
    }),
  ];
}

/** The warning that lists what only the Prisma 6 client does for these relations, or `undefined` when there are none. Models for which the schema writes an action come first. */
export function referentialActionsWarning(
  relations: readonly RelationWithActions[],
): ContractSourceDiagnostic | undefined {
  const hasWrittenAction = (group: readonly RelationWithActions[]) =>
    group.some(({ actions }) => actions.some(({ isWrittenInSchema }) => isWrittenInSchema));
  const byTarget = groupBy(relations, ({ targetModel }) => targetModel);
  const ordered = [
    ...byTarget.filter((group) => hasWrittenAction(group)),
    ...byTarget.filter((group) => !hasWrittenAction(group)),
  ];
  const first = ordered[0]?.[0];
  if (first === undefined) return undefined;
  return {
    ...prisma6Diagnostic(
      'PSL.PRISMA6_MONGO_REFERENTIAL_ACTIONS_NOT_APPLIED',
      [
        'MongoDB has no foreign keys, so the Prisma 6 client carries out onDelete and onUpdate itself, also where the schema writes neither. Prisma 8 does not: when you delete a document, or change a value that other documents refer to, nothing refuses it, and the other documents stay as they are. They can then refer to a document that is gone. Where your code does this through Prisma 8, it has to do what Prisma 6 did.',
        'What Prisma 6 does. Cascade deletes the documents that refer to the deleted one, or writes the changed value into them. SetNull sets their key to null. Restrict and NoAction refuse the delete or the change while there are such documents.',
        ...ordered.flatMap((group) => targetModelLines(group[0]?.targetModel ?? '', group)),
      ].join('\n'),
      first.sourceId,
      first.span,
    ),
    severity: 'warning',
  };
}
