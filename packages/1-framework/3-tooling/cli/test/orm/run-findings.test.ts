import { asNamespaceId } from '@internal/contract/types';
import { CliStructuredError } from '@prisma/cli-engine/protocol';
import { describe, expect, it } from 'vitest';
import { plannerWarningDiagnostic, runFindingsCollector } from '../../src/orm/db/run-findings';

const app = asNamespaceId('app');

describe('plannerWarningDiagnostic', () => {
  it('writes the refused statement and the statements to leave out as appliedStatements writes them', () => {
    const diagnostic = plannerWarningDiagnostic({
      kind: 'statementRefused',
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
      kind: 'statementRefused',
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

describe('runFindingsCollector', () => {
  const refused = () =>
    new CliStructuredError('MIGRATION.CHANGE_POLICY_FORBIDS', 'Refused', {
      meta: { change: ['migrate'] },
    });

  it('marks a failure after the Prisma contract space was brought up to date, keeping the meta it had', () => {
    const findings = runFindingsCollector();
    findings.onPrismaContractSpaceApplied();

    expect(findings.failure(refused()).meta).toEqual({
      change: ['migrate'],
      prismaContractSpaceApplied: true,
    });
  });

  it('leaves a failure as it is when nothing was found and Prisma changed none of its own records', () => {
    const error = refused();

    expect(runFindingsCollector().failure(error)).toBe(error);
  });
});
