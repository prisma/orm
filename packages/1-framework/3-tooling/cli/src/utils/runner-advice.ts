import type { NextAction } from '@prisma/cli-engine/protocol';

/**
 * The ways out of a failed apply, one next action each. A label says the whole way out, with what
 * the CLI knows of where things stand, and names a command only when the action does not carry it.
 */
export type RunnerAdvice = readonly NextAction[];

/** Marks `advice` as alternatives, of which the user takes one: every label after the first begins with "Or:", because a reader takes the actions of a list as steps in order. A warning that applies to all of them stands at the start of the first label, since on its own it would look like an alternative. */
export function asAlternatives(advice: RunnerAdvice): RunnerAdvice {
  return advice.map((action, index) =>
    index === 0 ? action : { ...action, label: `Or: ${action.label}` },
  );
}
