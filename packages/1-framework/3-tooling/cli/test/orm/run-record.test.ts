import { asNamespaceId } from '@internal/contract/types';
import { CliStructuredError } from '@prisma/cli-engine/protocol';
import { describe, expect, it } from 'vitest';
import { createRunRecord, plannerWarningDiagnostic } from '../../src/orm/db/run-record';

const app = asNamespaceId('app');

describe('plannerWarningDiagnostic', () => {
  it('writes the refused statement and the statements to leave out as appliedStatements writes them', () => {
    const diagnostic = plannerWarningDiagnostic('postgres', {
      kind: 'MIGRATION.STATEMENT_REFUSED',
      summary: 'Cannot rename column "user"."name"',
      refusedOperationClass: 'destructive',
      refusedStatement: {
        kind: 'rename',
        entity: 'field',
        from: { namespaceId: app, model: 'User', field: 'name' },
        to: { namespaceId: app, model: 'User', field: 'fullName' },
      },
      leaveOut: [
        {
          kind: 'backfill',
          entity: 'field',
          field: { namespaceId: app, model: 'User', field: 'email' },
        },
      ],
    });

    expect(diagnostic.meta).toEqual({
      refusedOperationClass: 'destructive',
      refusedStatement: {
        kind: 'rename',
        entity: 'field',
        fromCoordinate: { namespaceId: 'app', model: 'User', field: 'name' },
        toCoordinate: { namespaceId: 'app', model: 'User', field: 'fullName' },
      },
      leaveOut: [
        {
          kind: 'backfill',
          entity: 'field',
          coordinate: { namespaceId: 'app', model: 'User', field: 'email' },
        },
      ],
    });
  });
});

describe('plannerWarningDiagnostic codes', () => {
  it.each([
    'MIGRATION.CHANGE_SKIPPED_BY_CONTROL_POLICY',
    'MIGRATION.REQUIRED_FIELD_NOT_FILLED',
    'MIGRATION.DOCUMENTS_NOT_REWRITTEN',
  ])('gives the warning %s as its code, and leaves it out of meta', (kind) => {
    const diagnostic = plannerWarningDiagnostic('mongo', {
      kind,
      summary: 'something the planner flagged',
    });

    expect({ code: diagnostic.code, meta: diagnostic.meta }).toEqual({ code: kind, meta: {} });
  });

  it.each([
    'typeMismatch',
    'migration.thing',
    'MIGRATION.',
    'MIGRATION.type_mismatch',
    'MIGRATION',
  ])('refuses a warning whose kind, %s, is not a code, as a bug in the target it names', (kind) => {
    expect(() => plannerWarningDiagnostic('postgres', { kind, summary: 'suppressed' })).toThrow(
      expect.objectContaining({
        name: 'InvariantError',
        message: expect.stringMatching(
          new RegExp(`"postgres" target.*${JSON.stringify(kind).replaceAll('.', '\\.')}`),
        ),
      }),
    );
  });
});

describe('createRunRecord', () => {
  const refused = () =>
    new CliStructuredError('MIGRATION.CHANGE_POLICY_FORBIDS', 'Refused', {
      meta: { change: ['migrate'] },
    });

  it('marks a failure after the Prisma contract space was brought up to date, keeping the meta it had', () => {
    const findings = createRunRecord();
    findings.onPrismaContractSpaceApplied();

    expect(findings.failure(refused()).meta).toEqual({
      change: ['migrate'],
      prismaContractSpaceApplied: true,
    });
  });

  it('leaves a failure as it is when nothing was found and Prisma changed none of its own records', () => {
    const error = refused();

    expect(createRunRecord().failure(error)).toBe(error);
  });
});
