import { ifDefined } from '@internal/utils/defined';
import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase } from '@internal/utils/types';
import type { EngineEvent } from '@prisma/cli-engine';
import type { ControlProgressEvent, OnControlProgress } from '../control-api/types';

type StepOutcome = Extract<EngineEvent, { kind: 'step-finished' }>['outcome'];

function stepOutcome(
  outcome: Extract<ControlProgressEvent, { kind: 'spanEnd' }>['outcome'],
): StepOutcome {
  switch (outcome) {
    case 'ok':
      return 'ok';
    case 'skipped':
      return 'skipped';
    case 'error':
      return 'failed';
    default:
      throw new InvariantError(`The control API reported a span that ended with "${outcome}".`);
  }
}

/**
 * The control API's spans as engine events. A span's label is remembered when
 * it starts so the finishing event names the step with the same words.
 */
export function controlProgressReporter(report: (event: EngineEvent) => void): OnControlProgress {
  const labels = new Map<string, string>();
  return (event) => {
    if (event.kind === 'spanStart') {
      labels.set(event.spanId, event.label);
      report({
        kind: 'step-started',
        step: event.label,
        id: event.spanId,
        ...ifDefined('parentId', event.parentSpanId),
      });
      return;
    }
    if (event.kind !== 'spanEnd') {
      const later: FutureCase = event.kind;
      throw new InvariantError(`The control API reported a progress event of kind "${later}".`);
    }
    const step = labels.get(event.spanId) ?? event.spanId;
    labels.delete(event.spanId);
    report({
      kind: 'step-finished',
      step,
      id: event.spanId,
      outcome: stepOutcome(event.outcome),
    });
  };
}
