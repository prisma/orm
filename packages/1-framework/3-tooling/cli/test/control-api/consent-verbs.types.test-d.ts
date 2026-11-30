import { expectTypeOf, test } from 'vitest';
import type { ConsentVerb } from '../../src/control-api/statements/parse-consent';
import type {
  AnsweredWithoutAsking,
  PlanQuestionVerb,
} from '../../src/control-api/statements/plan-questions';
import type {
  AppliedStatementReport,
  ConsentStatementJson,
} from '../../src/control-api/statements/report-applied-statements';

type NamedValues<T> = T extends string ? (string extends T ? never : T) : never;

test('each published place that writes out the consent verbs names the verbs our code consents with', () => {
  expectTypeOf<NamedValues<AnsweredWithoutAsking['verb']>>().toEqualTypeOf<ConsentVerb>();
  expectTypeOf<NamedValues<ConsentStatementJson['kind']>>().toEqualTypeOf<ConsentVerb>();
  expectTypeOf<NamedValues<PlanQuestionVerb>>().toEqualTypeOf<ConsentVerb | 'rename' | 'convert'>();
  expectTypeOf<
    Extract<AppliedStatementReport, { readonly statement: ConsentStatementJson }>['verb']
  >().toEqualTypeOf<ConsentVerb>();
});

test('the consent verbs users receive are open', () => {
  expectTypeOf<'confirm'>().toExtend<AnsweredWithoutAsking['verb']>();
  expectTypeOf<'confirm'>().toExtend<ConsentStatementJson['kind']>();
  expectTypeOf<'confirm'>().toExtend<PlanQuestionVerb>();
});

test('a report of a verb a later release adds carries no statement', () => {
  const statementOf = (report: AppliedStatementReport) => {
    switch (report.verb) {
      case 'rename':
      case 'convert':
      case 'backfill':
      case 'delete':
      case 'allow':
        return report.statement;
      default:
        expectTypeOf(report).not.toHaveProperty('statement');
        return undefined;
    }
  };
  expectTypeOf(statementOf).toBeFunction();
});
