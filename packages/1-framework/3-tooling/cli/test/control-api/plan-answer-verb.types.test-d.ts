import { expectTypeOf, test } from 'vitest';
import type { PlanAnswer } from '../../src/control-api/statements/plan-questions';

test("an answer's verb is spelled as one of the named verbs", () => {
  expectTypeOf<'rename'>().toExtend<PlanAnswer['verb']>();
  expectTypeOf<'renme'>().not.toExtend<PlanAnswer['verb']>();
});
