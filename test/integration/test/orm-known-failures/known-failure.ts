import { expect } from 'vitest';

export type Outcome = { readonly value: unknown } | { readonly error: string };

export async function outcomeOf(run: () => PromiseLike<unknown>): Promise<Outcome> {
  try {
    return { value: await run() };
  } catch (error) {
    return { error: errorCode(error) };
  }
}

function errorCode(error: unknown): string {
  if (error instanceof Error) {
    return 'code' in error && typeof error.code === 'string' ? error.code : error.message;
  }
  return String(error);
}

function matches(outcome: Outcome, today: Outcome): boolean {
  try {
    expect(outcome).toEqual(today);
    return true;
  } catch {
    return false;
  }
}

type Known = { readonly today: Outcome; readonly expected: Outcome };

/**
 * For an `it.fails` body: throws only while `outcome` is the recorded wrong outcome `today`,
 * so the test turns red as soon as it is anything else.
 */
export function expectKnownOutcome(outcome: Outcome, known: Known): void {
  if (!matches(outcome, known.today)) {
    return;
  }
  expect(outcome).toEqual(known.expected);
}

export async function expectKnownFailure(
  run: () => PromiseLike<unknown>,
  known: Known,
): Promise<void> {
  expectKnownOutcome(await outcomeOf(run), known);
}
