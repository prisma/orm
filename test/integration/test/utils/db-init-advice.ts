import { expect } from 'vitest';
import {
  type EngineCommandResult,
  engineError,
  type JourneyContext,
  runOnEngine,
} from './journey-test-helpers';

/** Each next action of a failed command: its command, or the kind of an action that has none. */
export const commandsOf = (run: EngineCommandResult): readonly string[] =>
  (engineError(run)?.nextActions ?? []).map((action) =>
    action.kind === 'run-command'
      ? (action.command ?? '').replace(/^prisma-test /, '')
      : action.kind,
  );

export const labelsOf = (run: EngineCommandResult): readonly string[] =>
  (engineError(run)?.nextActions ?? []).map(({ label }) => label);

/** The two steps after a failure that is no conflict of the schema. */
export function expectReadAndRunAgain(run: EngineCommandResult, contractMayGiveWay: boolean): void {
  expect(commandsOf(run), run.stdout).toEqual(['user-choice', 'db init']);
  const [read = ''] = labelsOf(run);
  expect(read).toMatch(/^Read what stopped the run in the message above/);
  expect(read.includes('contract source')).toBe(contractMayGiveWay);
}

/** The one piece of advice on a database that is signed with another contract. */
export function expectAnotherContractAdvice(run: EngineCommandResult): void {
  expect(commandsOf(run), run.stdout).toEqual(['user-choice']);
  expect(labelsOf(run)[0]).toMatch(
    /^This database is signed with another contract, .*use `prisma-test db update`.*Copy that data first/,
  );
  expect(JSON.stringify(engineError(run))).not.toMatch(/contract source|run `db init` again/i);
}

/** The rule of the design page "Changing a database", on the texts of a real refusal: those of the runner and the planner, too. */
export function expectNoAdviceToChangeTheDatabase(run: EngineCommandResult): void {
  const error = engineError(run);
  const texts = [error?.why, error?.nextActions, error?.meta?.['conflicts']];
  expect(JSON.stringify(texts)).not.toMatch(
    /db update|db migrate|migration (new|plan)|drop it|delete|remove the duplicates/i,
  );
}

/** Runs a printed command as it is printed, with `url` for its placeholder. */
export function runStep(
  ctx: JourneyContext,
  command: string,
  url = '',
): Promise<EngineCommandResult> {
  return runOnEngine(ctx, command.replace('<url>', url).split(' '));
}
