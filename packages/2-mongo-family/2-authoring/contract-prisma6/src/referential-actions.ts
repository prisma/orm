import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import type { PslSpan } from '@internal/psl-parser';
import { prisma6Diagnostic } from './diagnostics';

/** The actions Prisma 6 accepts on MongoDB, in the order the warning lists them. */
const REFERENTIAL_ACTIONS = ['Cascade', 'SetNull', 'Restrict', 'NoAction'] as const;

export type ReferentialAction = (typeof REFERENTIAL_ACTIONS)[number];

export function referentialActionNamed(name: string | undefined): ReferentialAction | undefined {
  return REFERENTIAL_ACTIONS.find((action) => action === name);
}

interface ActionInEffect {
  readonly event: 'onDelete' | 'onUpdate';
  readonly action: ReferentialAction;
  readonly written: boolean;
}

/** A relation field that holds a key, and what the Prisma 6 client does for it. */
export interface RelationActions {
  readonly relationField: string;
  readonly target: string;
  readonly references: readonly string[];
  readonly actions: readonly ActionInEffect[];
  readonly sourceId: string;
  readonly span: PslSpan;
}

/**
 * What the Prisma 6 client does for a relation. It applies `onDelete: Restrict` when nothing is written and any key field is required, `SetNull` when all are optional, and `onUpdate: Cascade`. On MongoDB it refuses under `NoAction` as it does under `Restrict`. A relation has no `onUpdate` when it refers only to the `_id`, which MongoDB never changes.
 */
export function actionsInEffect(relation: {
  readonly onDelete: ReferentialAction | undefined;
  readonly onUpdate: ReferentialAction | undefined;
  readonly keyIsOptional: boolean;
  readonly referencedValueCanChange: boolean;
}): readonly ActionInEffect[] {
  const { onDelete, onUpdate, keyIsOptional, referencedValueCanChange } = relation;
  const deletion: ActionInEffect = {
    event: 'onDelete',
    action: onDelete ?? (keyIsOptional ? 'SetNull' : 'Restrict'),
    written: onDelete !== undefined,
  };
  if (!referencedValueCanChange) return [deletion];
  return [
    deletion,
    { event: 'onUpdate', action: onUpdate ?? 'Cascade', written: onUpdate !== undefined },
  ];
}

/** The relation field, and what the action answers to: the model whose document is deleted, or the fields whose value changes. */
function describeRelation(
  { relationField, target, references }: RelationActions,
  event: ActionInEffect['event'],
): string {
  const cause =
    event === 'onDelete' ? target : references.map((name) => `${target}.${name}`).join(', ');
  return `${relationField} (${cause})`;
}

/** The warning that lists the referential actions only the Prisma 6 client performs, or `undefined` when there are none. */
export function referentialActionsNotApplied(
  relations: readonly RelationActions[],
): ContractSourceDiagnostic | undefined {
  const lines: string[] = [];
  let first: RelationActions | undefined;
  for (const written of [true, false]) {
    for (const event of ['onDelete', 'onUpdate'] as const) {
      for (const action of REFERENTIAL_ACTIONS) {
        const listed = relations.filter(({ actions }) =>
          actions.some(
            (inEffect) =>
              inEffect.event === event &&
              inEffect.action === action &&
              inEffect.written === written,
          ),
        );
        if (listed.length === 0) continue;
        first ??= listed[0];
        lines.push(
          `  ${event}: ${action}${written ? '' : ' (the Prisma 6 default)'}: ${listed.map((relation) => describeRelation(relation, event)).join(', ')}`,
        );
      }
    }
  }
  if (first === undefined) return undefined;
  return {
    ...prisma6Diagnostic(
      'PSL.PRISMA6_MONGO_REFERENTIAL_ACTIONS_NOT_APPLIED',
      [
        'MongoDB has no foreign keys, so the Prisma 6 client carries out onDelete and onUpdate itself. Prisma 8 does not. A delete or key change that Prisma 6 would refuse (Restrict, and on MongoDB also NoAction) succeeds, and Cascade and SetNull change no related documents, so documents can be left pointing at a document that is gone. Before you delete a document or change its key through Prisma 8, check or change the related documents in your own code. That still misses a document another client adds at the same time. Relations:',
        ...lines,
      ].join('\n'),
      first.sourceId,
      first.span,
    ),
    severity: 'warning',
  };
}
