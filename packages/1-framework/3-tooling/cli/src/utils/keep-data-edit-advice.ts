import type { KeepDataEdit } from '@internal/framework-components/control';
import type { MigrationPlanArguments } from '../control-api/operations/plan-arguments';
import type { KeepDataAdvice, KeepDataEditAdvice } from '../control-api/statements/plan-questions';
import { statementFlag } from '../control-api/statements/statement-flag';
import {
  type CliInvocation,
  dbUpdateApplyCommand,
  printedWayToTarget,
  quotedPlan,
} from './printed-command';
import { runWrittenFile } from './runner-failure-advice';

function editsText(edits: readonly KeepDataEdit[]): string {
  return edits
    .map(({ remove, replaceWith }) => `replace ${remove} with ${replaceWith}`)
    .join(', and ');
}

/** How `migration plan` says to keep the data of a subject: answer with a delete, then make the edits in the file it writes. */
export function migrationPlanKeepDataEditAdvice(invocation: CliInvocation): KeepDataEditAdvice {
  return ({ text, edits }) => ({
    lead: undefined,
    ways:
      edits.length === 0
        ? []
        : [
            `To keep that data, answer with ${statementFlag({ verb: 'delete', text })}; then, in the migration.ts this command writes, ${editsText(edits)}; then ${runWrittenFile(invocation, 'that migration.ts')}.`,
          ],
  });
}

/** The run's statements, without the deletes that answer `subjects`. */
function otherStatements(
  invocation: CliInvocation,
  subjects: readonly string[],
): readonly string[] {
  const answers = subjects.map((text) => statementFlag({ verb: 'delete', text }));
  return (invocation.statementArgs ?? []).filter((flag) => !answers.includes(flag));
}

/**
 * How `db update` says to keep the data of a subject: it cannot in one run. It plans the change with the `migration plan` `migrationPlan` gives, answering with `--delete` each kept subject whose edits the target gives.
 */
export function dbUpdateKeepDataEditAdvice(
  invocation: CliInvocation,
  migrationPlan: MigrationPlanArguments,
): KeepDataEditAdvice {
  const origin = migrationPlan.from;
  return (subject, kept): KeepDataAdvice => {
    const deleteFlag = statementFlag({ verb: 'delete', text: subject.text });
    const lead = `db update cannot keep that data in one run, and ${deleteFlag} removes it.`;
    const edited = kept.filter(({ edits }) => edits.length > 0);
    if (origin.kind === 'none' && edited.length > 0) {
      return {
        lead,
        ways: [`No migration can be planned to keep it. ${origin.reason}.`],
      };
    }
    if (subject.edits.length === 0) {
      return { lead, ways: [] };
    }
    const deletes = edited.map(({ text }) => statementFlag({ verb: 'delete', text }));
    const plan = printedWayToTarget(invocation, migrationPlan, [
      ...otherStatements(invocation, [subject.text]).filter((flag) => !deletes.includes(flag)),
      ...deletes,
    ]);
    if (plan.kind === 'on-disk') {
      return {
        lead,
        ways: [
          `${plan.reason}. To keep it, in the migration.ts of the one that removes it ${editsText(edited.flatMap(({ edits }) => edits))}, run that migration.ts with \`node\`, and apply them with \`${plan.apply}\`.`,
        ],
      };
    }
    if (plan.kind === 'none' || plan.kind === 'at-target') {
      return {
        lead,
        ways: [`No migration can be planned to keep it. ${plan.reason}.`],
      };
    }
    return {
      lead,
      ways: [
        `To keep it, plan the change with ${quotedPlan(plan)}; then, in the migration.ts that plan writes, ${editsText(edited.flatMap(({ edits }) => edits))}; then ${plan.afterPlan}.`,
      ],
    };
  };
}

/**
 * What `db update` says of a drop of what no model of the origin contract stores: what it can hold,
 * and how to change the database without the drop. A migration goes from contract to contract, so it
 * leaves what the origin contract does not declare. That contract can declare storage no model
 * maps, which a migration drops, too, so the advice names the condition. The engine does not put the
 * CLI's name in a question's text, so the commands name `prisma`.
 */
export function dbUpdateStorageDropAdvice(
  invocation: CliInvocation,
  migrationPlan: MigrationPlanArguments,
): readonly string[] {
  return [
    'What no model of the origin contract stores can belong to another program, or hold the data of a model or field whose stored name has changed. Look at what is in it, and copy what you need before you use --delete.',
    migrationThatLeavesIt(invocation, migrationPlan).replaceAll('{bin}', 'prisma'),
  ];
}

function migrationThatLeavesIt(
  invocation: CliInvocation,
  migrationPlan: MigrationPlanArguments,
): string {
  const leaves =
    'If the contract that the database is signed with does not declare it, a migration leaves it where it is';
  const renames = (invocation.statementArgs ?? []).filter((flag) => flag.startsWith('--rename'));
  const way = printedWayToTarget(invocation, migrationPlan, renames);
  switch (way.kind) {
    case 'at-target':
      return 'To keep it where it is, do not run db update now: the database is already signed with the contract this run goes to.';
    case 'on-disk':
      return `${leaves}: instead of db update, run \`${way.apply}\`, which applies the migrations on disk that lead to the contract.`;
    case 'none':
      return `${leaves}, but none can start from this database yet: ${way.reason}. The error reference says how to get there, under CLI.CONSENT_REQUIRED.`;
    default:
      return `${leaves}: instead of db update, run ${quotedPlan(way)}, and then \`${dbUpdateApplyCommand(invocation, migrationPlan.to)}\`.`;
  }
}
