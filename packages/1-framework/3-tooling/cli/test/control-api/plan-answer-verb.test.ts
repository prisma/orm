import { describe, expect, it } from 'vitest';
import { answerVerbOf } from '../../src/control-api/statements/plan-questions';

describe('answerVerbOf', () => {
  it('reads a rename or convert as planning again, and a delete or allow as consent', () => {
    expect((['rename', 'convert', 'delete', 'allow'] as const).map(answerVerbOf)).toEqual([
      { plans: 'rename' },
      { plans: 'convert' },
      { consents: 'delete' },
      { consents: 'allow' },
    ]);
  });

  it.each(['backfill', 'constructor', 'toString'])(
    'treats the verb %s, which no question of this release asks with, as a bug',
    (verb) => {
      expect(() => answerVerbOf(verb)).toThrow(`answerQuestions answered with the verb "${verb}".`);
    },
  );
});
