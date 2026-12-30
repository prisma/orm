import { expectTypeOf, test } from 'vitest';
import type { PlanQuestionVerb } from '../../src/control-api/statements/plan-questions';

test('a plan question verb is open, and still names the verbs this release asks with', () => {
  expectTypeOf<PlanQuestionVerb>().toEqualTypeOf<
    'rename' | 'convert' | 'delete' | 'allow' | (string & {})
  >();
});
