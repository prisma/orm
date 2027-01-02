import type { KeepDataEdit } from '@internal/framework-components/control';
import { DOCS_BASE } from '@internal/utils/structured-error';
import type { MigrationPlanArguments } from '../control-api/operations/plan-arguments';
import type { KeepDataAdvice, KeepDataEditAdvice } from '../control-api/statements/plan-questions';
import { shellQuoted, statementFlag } from '../control-api/statements/statement-flag';
import {
  type CliInvocation,
  cliCommand,
  dbUpdateApplyCommand,
  printedWayToTarget,
  quotedPlan,
  statementsWithout,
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
 * What `db update` says of a drop of what no model of the origin contract stores: what it can be,
 * and how to change the database without the drop. A migration goes from contract to contract, so it
 * leaves what neither declares. The origin contract can declare storage no model maps, which a
 * migration drops, too, so the advice says to check for such a drop. For the migration to plan, the
 * output of `migration plan` shows it. For `unappliedNames`, which are on disk and run first,
 * `migration show` does; `db migrate --dry-run` lists no operations. The engine does not put the
 * CLI's name in a question's text, so the commands name `prisma`.
 */
export function dbUpdateStorageDropAdvice(
  invocation: CliInvocation,
  migrationPlan: MigrationPlanArguments,
  unappliedNames: readonly string[],
): readonly string[] {
  return [
    'No model of the origin contract stores this data. It can belong to another program, or to a model or field whose stored name has changed. Look at what is in it, and copy what you need before you delete it.',
    migrationInsteadOfUpdate(invocation, migrationPlan, unappliedNames).replaceAll(
      '{bin}',
      'prisma',
    ),
  ];
}

/** Where the ORM's error reference says how a database gets to a start for a migration. The engine has an entry of its own for `CLI.CONSENT_REQUIRED`, which does not. */
const KEEP_UNDECLARED_URL = `${DOCS_BASE}#keep-what-no-contract-declares`;

function migrationInsteadOfUpdate(
  invocation: CliInvocation,
  migrationPlan: MigrationPlanArguments,
  unappliedNames: readonly string[],
): string {
  const statements = statementsWithout(invocation, ['delete', 'allow']);
  const way = printedWayToTarget(invocation, migrationPlan, statements);
  const instead = 'To keep it where it is, use a migration instead of db update';
  const lookFirst = lookAtUnappliedText(invocation, unappliedNames);
  switch (way.kind) {
    case 'at-target':
      return "To keep it where it is, don't run db update: the database is already signed with the contract that this run goes to.";
    case 'on-disk':
      return `${instead}: the migrations on disk already lead to the contract. ${lookFirst}Then run \`${way.apply}\`.`;
    case 'none':
      if (migrationPlan.to.kind === 'none') {
        return `No migration can be planned to keep it. ${way.reason}.`;
      }
      return migrationPlan.from.kind === 'none'
        ? `${instead}. None can start from this database yet: ${way.reason}. What to do first: ${KEEP_UNDECLARED_URL}`
        : `${instead}. ${lookFirst}${way.reason}.`;
    default: {
      const lead = lookFirst === '' ? `${instead}: run` : `${instead}. ${lookFirst}Then run`;
      const planned = `${lead} ${quotedPlan(way)}, check that the migration does not delete it`;
      return planMustProvideInvariants(migrationPlan)
        ? `${planned}; then ${way.afterPlan}.`
        : `${planned}, and then run \`${dbUpdateApplyCommand(invocation, migrationPlan.to)}\`.`;
    }
  }
}

const STOP = 'do not go on while anything uses it there, because db migrate drops it, too';

/** How to see what `unappliedNames` do before they run, as sentences that end with a space, or nothing when there are none. */
function lookAtUnappliedText(invocation: CliInvocation, unappliedNames: readonly string[]): string {
  if (unappliedNames.length === 0) return '';
  const commands = unappliedNames.map(
    (name) => `\`${cliCommand(invocation, 'migration show', [shellQuoted(name)])}\``,
  );
  const last = commands.pop();
  return commands.length === 0
    ? `First look at the migration on disk that the database has not applied: run ${last}. If it drops what you want to keep, ${STOP}. `
    : `First look at the migrations on disk that the database has not applied: run ${commands.join(', ')} and ${last}. If one of them drops what you want to keep, ${STOP}. That holds even if an earlier one creates something of that name. `;
}

/** Whether the target requires data changes that no migration on the way provides yet, without which `db migrate` refuses. */
function planMustProvideInvariants({ migrationsToTarget }: MigrationPlanArguments): boolean {
  return (
    migrationsToTarget?.kind === 'plan-needed' && migrationsToTarget.missingInvariants.length > 0
  );
}
