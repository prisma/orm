import { expect } from 'vitest';
import {
  type EngineCommandResult,
  engineError,
  type JourneyContext,
  runDbUpdate,
  runOnEngine,
} from './journey-test-helpers';

export function expectPassed(result: EngineCommandResult, label: string): EngineCommandResult {
  expect(result.exitCode, `${label}: ${result.stdout}\n${result.stderr}`).toBe(0);
  return result;
}

/** Runs `db update` with `args`, expects it to stop because it would drop exactly `names`, and returns the two steps that come before each `--delete`: what to look at, and how to keep the data. */
export async function refusedDropAdvice(
  ctx: JourneyContext,
  names: readonly string[],
  args: readonly string[] = [],
): Promise<{ readonly look: string; readonly keep: string }> {
  const run = await runDbUpdate(ctx, [...args, '--no-interactive', '--json']);
  const error = engineError(run);
  expect(error?.code, run.stdout).toBe('CLI.CONSENT_REQUIRED');
  const labels = (error?.nextActions ?? []).map(({ label }) => label);
  const [look = '', keep = '', ...rest] = labels;
  expect(look).toContain('can belong to another program, or to a model or field whose stored name');
  expect(rest).toEqual(names.map((name) => expect.stringContaining(`--delete ${name}`)));
  return { look, keep };
}

/** The arguments of each `prisma` command a text prints, in order. */
export const printedCommands = (text: string): readonly (readonly string[])[] =>
  [...text.matchAll(/`prisma ([^`]+)`/g)].map((match) => (match[1] ?? '').split(/\s+/));

/** Runs the `prisma` commands a text prints, in order, as printed, and `afterFirstCommand` once the first has run. */
export async function runPrinted(
  ctx: JourneyContext,
  text: string,
  afterFirstCommand: () => Promise<void> = async () => {},
): Promise<readonly string[]> {
  const commands = printedCommands(text);
  for (const [index, argv] of commands.entries()) {
    expectPassed(await runOnEngine(ctx, argv), argv.join(' '));
    if (index === 0) await afterFirstCommand();
  }
  return commands.map((argv) => argv.slice(0, 2).join(' '));
}
