import { describeTaggedLiteralFailure } from '@internal/framework-components/control';
import { InvariantError } from '@internal/utils/invariant-error';

/** The diagnostic code and message for why a tagged literal has no written value. */
export function taggedLiteralFailure(reason: string): {
  readonly code: 'PSL_TAGGED_LITERAL_NUL' | 'PSL_TAGGED_LITERAL_TOO_LARGE';
  readonly message: string;
} {
  switch (reason) {
    case 'nul':
      return { code: 'PSL_TAGGED_LITERAL_NUL', message: describeTaggedLiteralFailure(reason) };
    case 'too-large':
      return {
        code: 'PSL_TAGGED_LITERAL_TOO_LARGE',
        message: describeTaggedLiteralFailure(reason),
      };
    default:
      throw new InvariantError(
        `A tagged literal failed to canonicalize for the reason "${reason}".`,
      );
  }
}
