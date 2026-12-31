import type { FutureCase } from '@internal/utils/types';
import { expectTypeOf, test } from 'vitest';
import type { DatabaseCapabilitiesNotProvided } from '../src/control/database-capabilities-not-provided';
import type { MismatchExplanation } from '../src/control/schema-diff';

test('narrowing an explanation on its cause reaches the payload of that cause', () => {
  const explain = (explanation: MismatchExplanation) => {
    if (explanation.cause === 'database-capabilities-not-provided') {
      expectTypeOf(explanation.notProvided).toEqualTypeOf<DatabaseCapabilitiesNotProvided>();
    }
  };
  void explain;
  expectTypeOf<MismatchExplanation['cause']>().toEqualTypeOf<
    | 'differs'
    | 'possibly-equivalent'
    | 'in-progress'
    | 'database-capabilities-not-provided'
    | FutureCase
  >();
});
