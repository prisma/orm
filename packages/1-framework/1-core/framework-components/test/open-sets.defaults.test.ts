import type { FutureCase } from '@internal/utils/types';
import { describe, expect, it } from 'vitest';
import { databaseCapabilitiesNotProvidedText } from '../src/control/database-capabilities-not-provided';
import {
  describeMigrationStatement,
  migrationStatementJson,
} from '../src/control/migration-statements';
import { describeDiscriminatorRefusal } from '../src/shared/discriminator-rule';
import { enumMemberProblemDiagnostic } from '../src/shared/enum-block-members';
import { type DataTypeSupport, describeRefusal } from '../src/shared/written-value';

const LATER = 'later' as unknown as FutureCase;

const SPAN = {
  start: { offset: 0, line: 1, column: 1 },
  end: { offset: 0, line: 1, column: 1 },
};

const LATER_ONE = { kind: LATER } as const;

const CONTRACT = { domain: { namespaces: {} }, storage: { namespaces: {} } };

describe('defaults over sets a later release may add to', () => {
  it('treats a cast-rule refusal its own release cannot produce as a bug', () => {
    expect(() =>
      describeRefusal(LATER_ONE, {} as DataTypeSupport, { forms: [], rewrite: undefined }),
    ).toThrow('A cast-rule refusal of kind "later" has no wording.');
  });

  it('treats a database finding its own release cannot produce as a bug', () => {
    expect(() =>
      databaseCapabilitiesNotProvidedText({ database: 'PostgreSQL', findings: [LATER_ONE] }),
    ).toThrow('A database finding of kind "later" has no wording.');
  });

  it('treats a discriminator refusal its own release cannot produce as a bug', () => {
    expect(() =>
      describeDiscriminatorRefusal(LATER_ONE, {
        modelName: 'Pet',
        fieldName: 'type',
        typeName: 'String',
        enumName: undefined,
        variantName: () => 'Dog',
      }),
    ).toThrow('A discriminator refusal of kind "later" has no wording.');
  });

  it('treats an enum member problem its own release cannot produce as a bug', () => {
    expect(() =>
      enumMemberProblemDiagnostic(LATER_ONE, {
        enumName: 'Role',
        codecId: 'pg/text@1',
        sourceId: 'schema.prisma',
        span: SPAN,
        memberSpans: {},
      }),
    ).toThrow('An enum member problem of kind "later" has no wording.');
  });

  it('treats a migration statement of a kind its own release cannot produce as a bug', () => {
    const statement = { kind: LATER, entity: 'field' } as const;
    expect(() => migrationStatementJson(statement)).toThrow(
      'A migration statement has the kind "later" and the entity "field".',
    );
    expect(() => describeMigrationStatement(statement, CONTRACT, CONTRACT)).toThrow(
      'A migration statement has the kind "later" and the entity "field".',
    );
  });

  it('treats a convert statement about an entity its own release cannot produce as a bug', () => {
    const statement = { kind: 'convert', entity: LATER } as const;
    expect(() => migrationStatementJson(statement)).toThrow(
      'A migration statement has the kind "convert" and the entity "later".',
    );
    expect(() => describeMigrationStatement(statement, CONTRACT, CONTRACT)).toThrow(
      'A migration statement has the kind "convert" and the entity "later".',
    );
  });
});
