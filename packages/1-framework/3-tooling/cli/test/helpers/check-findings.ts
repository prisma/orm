import type { Envelope } from '@prisma/cli-engine';
import type { NextAction } from '@prisma/cli-engine/protocol';

export interface CheckFinding {
  readonly space: unknown;
  readonly code: string;
  readonly where: string | undefined;
  readonly why: string;
  readonly nextActions: readonly NextAction[];
}

/**
 * What a `migration check --json` run reported: its `outcome`, and each failure as the envelope's `error`
 * diagnostics carry it, read back into the fields the failure names: its space, code, path and cause.
 */
export function checkReportOf(run: { readonly envelope: Envelope | undefined }): {
  readonly outcome: unknown;
  readonly failures: readonly CheckFinding[];
} {
  const envelope = run.envelope;
  if (envelope === undefined || !envelope.ok) {
    throw new Error('migration check did not settle as a successful envelope');
  }
  return {
    outcome: Reflect.get(Object(envelope.result), 'outcome'),
    failures: envelope.diagnostics
      .filter((diagnostic) => diagnostic.severity === 'error')
      .map((diagnostic) => ({
        space: diagnostic.meta?.['spaceId'],
        code: diagnostic.code,
        where: diagnostic.where?.path,
        why: diagnostic.summary.slice(`${diagnostic.where?.path ?? ''}: `.length),
        nextActions: diagnostic.nextActions,
      })),
  };
}
