import type { ContractSourceDiagnostic } from '@internal/config/config-types';
import type { PslSpan } from '@internal/psl-parser';
import { type Prisma6MongoDiagnosticCode, prisma6Diagnostic } from './diagnostics';

/** The one warning that lists every place in the schema something is true of, reported at the first; undefined when there is none. */
export function listingWarning(input: {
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
