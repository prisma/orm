import type { TaggedLiteralCanonicalization } from '@internal/framework-components/authoring';
import type { PslDiagnosticCode } from '@internal/framework-components/psl-ast';
import { InvariantError } from '@internal/utils/invariant-error';
import type { FutureCase } from '@internal/utils/types';

/** The diagnostic code for why a tagged literal's text cannot be canonicalized. */
export function taggedLiteralFailureCode(
  reason: Extract<TaggedLiteralCanonicalization, { readonly ok: false }>['reason'],
): PslDiagnosticCode {
  switch (reason) {
    case 'nul':
      return 'PSL_TAGGED_LITERAL_NUL';
    case 'too-large':
      return 'PSL_TAGGED_LITERAL_TOO_LARGE';
    default: {
      const later: FutureCase = reason;
      throw new InvariantError(
        `A tagged literal failed to canonicalize for the reason "${later}".`,
      );
    }
  }
}
