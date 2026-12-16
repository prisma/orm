import { asNamespaceId } from '@internal/contract/types';
import { describe, expect, it } from 'vitest';
import { plannerWarningDiagnostic } from '../../src/orm/db/run-findings';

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
