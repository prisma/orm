import type { NextAction } from '@prisma/cli-engine/protocol';

/**
 * The ways out of a failed apply, one next action each. A label says the whole way out, with what
 * the CLI knows of where things stand, and names a command only when the action does not carry it.
 */
export type RunnerAdvice = readonly NextAction[];

/** Ways out of which the user takes one: every label after the first begins with "Or:", because a reader takes the actions of a list as steps in order. A warning that holds for each of them is no way out, so it belongs into the first label. */
export function asAlternatives(advice: RunnerAdvice): RunnerAdvice {
  return advice.map((action, index) =>
    index === 0 ? action : { ...action, label: `Or: ${action.label}` },
  );
}
