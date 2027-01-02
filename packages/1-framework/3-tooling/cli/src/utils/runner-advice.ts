import type { NextAction } from '@prisma/cli-engine/protocol';

/**
 * The ways out of a failed apply, one next action each: alternatives, or steps to carry out in order. A label says the whole way out, with what
 * the CLI knows of where things stand, and names a command only when the action does not carry it.
 */
export type RunnerAdvice = readonly NextAction[];

/** Steps to carry out in order, as prose: each label as a sentence. */
export function stepsText(steps: RunnerAdvice): string {
  return steps.map(({ label }) => `${label}.`).join(' ');
}

/** The ways out as prose: each label as a sentence, every one after the first after "Or:". */
export function adviceText(advice: RunnerAdvice): string {
  return advice.map(({ label }, index) => (index === 0 ? `${label}.` : `Or: ${label}.`)).join(' ');
}
