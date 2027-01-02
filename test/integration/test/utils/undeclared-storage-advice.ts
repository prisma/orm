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

/** The next actions of a `db update` that stops because it would drop `names`, and nothing else: how to keep them comes before each `--delete`. */
export async function refusedDropAdvice(
  ctx: JourneyContext,
  names: readonly string[],
): Promise<{ readonly look: string; readonly keep: string }> {
  const run = await runDbUpdate(ctx, ['--no-interactive', '--json']);
  const error = engineError(run);
  expect(error?.code, run.stdout).toBe('CLI.CONSENT_REQUIRED');
  const labels = (error?.nextActions ?? []).map(({ label }) => label);
  const [look = '', keep = '', ...rest] = labels;
  expect(look).toContain('can belong to another program, or to a model or field whose stored name');
  expect(rest).toEqual(names.map((name) => expect.stringContaining(`--delete ${name}`)));
  return { look, keep };
}

/** Runs the commands a text prints, in order, as printed. */
export async function runPrinted(ctx: JourneyContext, text: string): Promise<readonly string[]> {
  const commands = [...text.matchAll(/`prisma ([^`]+)`/g)].map((match) =>
    (match[1] ?? '').split(/\s+/),
  );
  for (const argv of commands) expectPassed(await runOnEngine(ctx, argv), argv.join(' '));
  return commands.map((argv) => argv.slice(0, 2).join(' '));
}
