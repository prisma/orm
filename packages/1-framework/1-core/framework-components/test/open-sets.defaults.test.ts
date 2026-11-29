import { describe, expect, it } from 'vitest';
import { databaseCapabilitiesNotProvidedText } from '../src/control/database-capabilities-not-provided';
import { failedPostcheckWhy, failedPrecheckWhy } from '../src/control/runner-failure-why';
import { describeDiscriminatorRefusal } from '../src/shared/discriminator-rule';
import { enumMemberProblemDiagnostic } from '../src/shared/enum-block-members';
import { type DataTypeSupport, describeRefusal } from '../src/shared/written-value';

const SPAN = {
  start: { offset: 0, line: 1, column: 1 },
  end: { offset: 0, line: 1, column: 1 },
};

const LATER = { kind: '%future added value' } as const;

describe('defaults over sets a later release may add to', () => {
  it('treats a cast-rule refusal its own release cannot produce as a bug', () => {
    expect(() =>
      describeRefusal(LATER, {} as DataTypeSupport, { forms: [], rewrite: undefined }),
    ).toThrow('A cast-rule refusal of kind "%future added value" has no wording.');
  });

  it('treats a database finding its own release cannot produce as a bug', () => {
    expect(() =>
      databaseCapabilitiesNotProvidedText({ database: 'PostgreSQL', findings: [LATER] }),
    ).toThrow('A database finding of kind "%future added value" has no wording.');
  });

  it('treats a discriminator refusal its own release cannot produce as a bug', () => {
    expect(() =>
      describeDiscriminatorRefusal(LATER, {
        modelName: 'Pet',
        fieldName: 'type',
        typeName: 'String',
        enumName: undefined,
        variantName: () => 'Dog',
      }),
    ).toThrow('A discriminator refusal of kind "%future added value" has no wording.');
  });

  it('treats an enum member problem its own release cannot produce as a bug', () => {
    expect(() =>
      enumMemberProblemDiagnostic(LATER, {
        enumName: 'Role',
        codecId: 'pg/text@1',
        sourceId: 'schema.prisma',
        span: SPAN,
        memberSpans: {},
      }),
    ).toThrow('An enum member problem of kind "%future added value" has no wording.');
  });

  it('words a check whose expectation a later release adds without saying what the database has', () => {
    const check = {
      operationId: 'op.1',
      phase: 'precheck',
      description: 'the table is empty',
      expectation: { expects: 'empty', object: 'table "user"' },
    } as const;
    expect([failedPrecheckWhy(check), failedPostcheckWhy(check)]).toEqual([
      'Before operation op.1 runs, it checks: the table is empty. That check failed on this database.',
      'After operation op.1 ran, it checks: the table is empty. That check failed on this database.',
    ]);
  });
});
