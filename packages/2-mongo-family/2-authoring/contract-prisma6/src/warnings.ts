import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import type { PslSpan } from '@internal/psl-parser';
import { type Prisma6MongoDiagnosticCode, prisma6Diagnostic } from './diagnostics';

/** Builds one warning that lists all affected relations, instead of one warning for each. It points at the first of them. Undefined when there are none. */
export function relationsWarning(input: {
  readonly code: Prisma6MongoDiagnosticCode;
  readonly intro: string;
  readonly lines: readonly string[];
  readonly first: { readonly sourceId: string; readonly span: PslSpan } | undefined;
}): ContractSourceDiagnostic | undefined {
  if (input.first === undefined) return undefined;
  return {
    ...prisma6Diagnostic(
      input.code,
      [`${input.intro} Relations:`, ...input.lines.map((line) => `  ${line}`)].join('\n'),
      input.first.sourceId,
      input.first.span,
    ),
    severity: 'warning',
  };
}
